import { afterEach, describe, expect, test, vi } from 'vitest'
import { applyPatch } from 'diff'
import { compare, compareText, compareJson, exportPatch, MAX_INPUT_BYTES, MAX_JSON_DEPTH, MAX_JSON_CHANGES } from '../../src/compare/engine.js'
import { CompareClient } from '../../src/compare/client.js'

function rebuild(left, right, changes) {
    let output = '', previousA = 0, previousB = 0
    for (const change of changes) {
        expect(change.fromA).toBeGreaterThanOrEqual(previousA)
        expect(change.fromB).toBeGreaterThanOrEqual(previousB)
        expect(change.toA).toBeGreaterThanOrEqual(change.fromA)
        expect(change.toB).toBeGreaterThanOrEqual(change.fromB)
        expect(left.slice(previousA, change.fromA)).toBe(right.slice(previousB, change.fromB))
        output += left.slice(previousA, change.fromA) + right.slice(change.fromB, change.toB)
        previousA = change.toA; previousB = change.toB
    }
    output += left.slice(previousA)
    return output
}

describe('text comparisons', () => {
    test.each([
        ['', ''], ['', 'new\n'], ['old\n', ''], ['same\nold\nend', 'same\nnew\nend'],
        ['α😀 word\r\nlast\n', 'α😃 words\nlast'],
        ['one\r\ntwo\rthree\n', 'one\ntwo\rthree\r\n'],
        ['first\nlast', 'first\ninsert\nlast\n'], ['line\n', 'line'],
    ])('positions reconstruct the exact right document: %j → %j', (left, right) => {
        const { changes, summary } = compareText(left, right)
        expect(rebuild(left, right, changes)).toBe(right)
        expect(summary.identical).toBe(left === right)
    })

    test('reports changed line groups and separate added/removed line counts', () => {
        expect(compareText('same\nold\nsame\n', 'same\nnew\nextra\nsame\n').summary).toEqual({ changes: 1, addedLines: 2, removedLines: 1, identical: false })
    })

    test('anchors a changed first line before a long repeated tail', () => {
        const left = 'value 1\n'.repeat(1000), right = left.replace('1', '2')
        const result = compareText(left, right)
        expect(result.summary.changes).toBe(1)
        expect(result.changes).toEqual([{ fromA: 6, toA: 7, fromB: 6, toB: 7 }])
    })

    test('one line hunk groups multiple character edits and copies the complete line', () => {
        const left = 'same\nconst old = 1;\nend\n', right = 'same\nconst new = 2;\nend\n'
        const result = compareText(left, right)
        expect(result.changes.length).toBeGreaterThan(1)
        expect(result.hunks).toEqual([{ fromA: 5, toA: 20, fromB: 5, toB: 20 }])
        expect(rebuild(left, right, result.hunks)).toBe(right)
        expect(result.summary.changes).toBe(result.hunks.length)
    })

    test('line hunks retain original indentation and empty insertion/deletion ranges', () => {
        expect(compareText('same\n\told  \r\nend', 'same\n new\nend', { ignoreWhitespace: true, ignoreLineEndings: true }).hunks).toEqual([{ fromA: 5, toA: 13, fromB: 5, toB: 10 }])
        expect(compareText('same\nend', 'same\nnew\nend').hunks).toEqual([{ fromA: 5, toA: 5, fromB: 5, toB: 9 }])
        expect(compareText('same\nnew\nend', 'same\nend').hunks).toEqual([{ fromA: 5, toA: 9, fromB: 5, toB: 5 }])
    })

    test('ignored horizontal spacing and EOL still highlight exact original UTF-16 positions', () => {
        const left = '😀 let\tvalue = 1;\r\n', right = '😀 let value=2;\n'
        const result = compareText(left, right, { ignoreWhitespace: true, ignoreLineEndings: true })
        expect(result.changes).toEqual([{ fromA: left.indexOf('1'), toA: left.indexOf('1') + 1, fromB: right.indexOf('2'), toB: right.indexOf('2') + 1 }])
    })

    test('ignore spacing retains newlines; ignore EOL retains horizontal spacing', () => {
        expect(compareText('a \tb', 'ab', { ignoreWhitespace: true }).summary.identical).toBe(true)
        expect(compareText('a\nb', 'ab', { ignoreWhitespace: true }).summary.identical).toBe(false)
        expect(compareText('a\r\nb\rc\n', 'a\nb\nc\n', { ignoreLineEndings: true }).summary.identical).toBe(true)
        expect(compareText('a b', 'ab', { ignoreLineEndings: true }).summary.identical).toBe(false)
    })

    test('ignored whitespace-only documents and boundary insertions are valid', () => {
        expect(compareText(' \t', '', { ignoreWhitespace: true }).changes).toEqual([])
        expect(compareText(' \t', ' x ', { ignoreWhitespace: true }).changes).toEqual([{ fromA: 2, toA: 2, fromB: 1, toB: 2 }])
        expect(compareText('x \t', ' ', { ignoreWhitespace: true }).changes).toEqual([{ fromA: 0, toA: 1, fromB: 1, toB: 1 }])
    })

    test('deterministic edits preserve unchanged ranges across mixed Unicode and line endings', () => {
        let seed = 1987
        const random = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n }
        const tokens = ['a', 'b', 'é', '😀', ' ', '\t', '\n', '\r\n']
        for (let trial = 0; trial < 80; trial++) {
            const source = Array.from({ length: 50 }, () => tokens[random(tokens.length)])
            const target = [...source]
            for (let edit = 0; edit < 8; edit++) target.splice(random(target.length + 1), random(3), tokens[random(tokens.length)])
            const left = source.join(''), right = target.join('')
            expect(rebuild(left, right, compareText(left, right).changes)).toBe(right)
            expect(rebuild(left, right, compareText(left, right).hunks)).toBe(right)
        }
    })

    test('copying every full-line hunk in reverse order reconstructs the exact right source', () => {
        const cases = [
            ['', 'new\n'], ['old\n', ''], ['line', 'line\n'], ['line\n', 'line'],
            ['one\nthree\n', 'one\ntwo\nthree\n'], ['one\ntwo\nthree\n', 'one\nthree\n'],
            ['same\r\nold\r\nlast', 'same\r\nnew\r\nlast'], ['a\r\nb\r\n', 'a\nb\n'],
            ['😀 café\n終わり', '😃 café\n新しい\n終わり\n'], ['\n\n', '\n'],
        ]
        let seed = 481516
        const random = size => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 16) % size }
        const tokens = ['alpha', 'β', '😀', 'é', '\t', ' ', '\n', '\r\n']
        for (let trial = 0; trial < 80; trial++) {
            const before = Array.from({ length: 40 }, () => tokens[random(tokens.length)])
            const after = [...before]
            for (let edit = 0; edit < 10; edit++) {
                const insert = random(2) ? [tokens[random(tokens.length)]] : []
                after.splice(random(after.length + 1), random(3), ...insert)
            }
            cases.push([before.join(''), after.join('')])
        }
        for (const [left, right] of cases) {
            const { hunks } = compareText(left, right)
            let copied = left
            for (const { fromA, toA, fromB, toB } of [...hunks].reverse()) {
                copied = copied.slice(0, fromA) + right.slice(fromB, toB) + copied.slice(toA)
            }
            expect(copied).toBe(right)
        }
    })

    test('patch export uses exact source text and applies independently', () => {
        for (const [left, right] of [['😀a\r\nb\r\n', '😀a\r\nc\r\n'], ['a\r\n', 'a\n'], ['', 'new'], ['old', ''], ['a\nb', 'a\nb\n']]) {
            const patch = exportPatch(left, right, 'before.js', 'after.js')
            expect(applyPatch(left, patch, { autoConvertLineEndings: false })).toBe(right)
        }
    })

    test('patch names cannot inject patch headers', () => {
        expect(exportPatch('a', 'b', 'before\n--- forged', 'after\tname')).toContain('--- before_--- forged')
    })
})

describe('structural JSON comparisons', () => {
    test('ignores object-key order at every level', () => {
        expect(compareJson('{"b":{"y":1,"x":2},"a":3}', '{"a":3,"b":{"x":2,"y":1}}')).toEqual([])
    })

    test('preserves exact numbers and recognizes numerically equivalent spellings', () => {
        expect(compareJson('[1, 10.00, -0, 1e1000000]', '[1.0, 1e1, 0, 10e999999]')).toEqual([])
        expect(compareJson('9007199254740992', '9007199254740993')).toEqual([{ path: '$', kind: 'changed', before: '9007199254740992', after: '9007199254740993', beforeType: 'number', afterType: 'number' }])
        expect(compareJson('1.00000000000000001', '1.00000000000000002')[0].after).toBe('1.00000000000000002')
    })

    test('accepts one file BOM at the start without stripping BOMs inside JSON values', () => {
        expect(compareJson('\uFEFF{"n":9007199254740993}', '{"n":9007199254740993}')).toEqual([])
        expect(compareJson('{"s":"\uFEFFvalue"}', '{"s":"value"}')[0].before).toBe('"\uFEFFvalue"')
        expect(() => compareJson('\uFEFF\uFEFF{}', '{}')).toThrow(/Left JSON:/)
        expect(() => compareJson(' \uFEFF{}', '{}')).toThrow(/Left JSON:/)
    })

    test('distinguishes missing, JSON null, and changed types', () => {
        expect(compareJson('{"old":null,"timeout":30}', '{"new":null,"timeout":"30"}')).toEqual([
            { path: '$.new', kind: 'added', before: null, after: 'null', beforeType: 'missing', afterType: 'null' },
            { path: '$.old', kind: 'removed', before: 'null', after: null, beforeType: 'null', afterType: 'missing' },
            { path: '$.timeout', kind: 'type-changed', before: '30', after: '"30"', beforeType: 'number', afterType: 'string' },
        ])
    })

    test('keeps array order meaningful and compares positions explicitly', () => {
        expect(compareJson('[{"id":1},{"id":2}]', '[{"id":2},{"id":1},{"id":3}]').map(change => [change.path, change.kind])).toEqual([
            ['$[0].id', 'changed'], ['$[1].id', 'changed'], ['$[2]', 'added'],
        ])
    })

    test('handles prototype-named and special-character properties as ordinary data', () => {
        const result = compareJson('{"__proto__":{"x":1},"constructor":0,"a.b":1}', '{"__proto__":{"x":2},"constructor":1,"a.b":2}')
        expect(result.map(change => change.path)).toEqual(['$.__proto__.x', '$["a.b"]', '$.constructor'])
        expect({}.x).toBeUndefined()
    })

    test.each(['{"x":1,"x":1}', '{"x":1,"x":2}', '{"x":1,"\\u0078":1}', '{"a":{"x":0,"x":0}}'])('rejects duplicate keys %s', input => {
        expect(() => compareJson(input, '{}')).toThrow(/Left JSON: Duplicate object key/)
    })

    test('reports invalid JSON on its specific side and rejects excessive depth', () => {
        expect(() => compareJson('{}', '{bad}')).toThrow(/Right JSON:/)
        expect(() => compareJson('NaN', '{}')).toThrow(/Left JSON:/)
        const nested = '['.repeat(MAX_JSON_DEPTH + 1) + '0' + ']'.repeat(MAX_JSON_DEPTH + 1)
        expect(() => compareJson(nested, '[]')).toThrow(/nesting exceeds 128/)
    })

    test('bounds structural change count and tree size', () => {
        expect(() => compareJson(JSON.stringify(Array(MAX_JSON_CHANGES + 1).fill(1)), JSON.stringify(Array(MAX_JSON_CHANGES + 1).fill(2)))).toThrow(/5,000 changes/)
        expect(() => compareJson('null', JSON.stringify(Array(100000).fill(0)))).toThrow(/100,000 values/)
    })
})

describe('comparison processing', () => {
    test('formatted code is a separate display result while raw inputs stay unchanged', async () => {
        const input = { left: 'const a=1', right: 'const a = 1;', language: 'javascript', format: true }
        const result = await compare(input)
        expect(result.left).toBe('const a = 1;\n')
        expect(result.summary.identical).toBe(true)
        expect(input.left).toBe('const a=1')
    })

    test('formatted JSON keeps precision and structural equality is independent of layout', async () => {
        const result = await compare({ left: '{"n":9007199254740993,"x":0}', right: '{"x":0,"n":9007199254740993}', mode: 'json', format: true })
        expect(result.summary.identical).toBe(true)
        expect(result.left).toContain('9007199254740993')
        expect(result.jsonChanges).toEqual([])
    })

    test('BOM JSON parses and formats while raw comparison inputs and patches retain exact bytes', async () => {
        const left = '\uFEFF{"n":9007199254740993}', right = '{"n":9007199254740993}'
        const input = { left, right, mode: 'json' }
        const raw = await compare(input)
        expect(raw.summary.identical).toBe(true)
        expect(raw.left).toBe(left)
        expect(raw.changes).toEqual([{ fromA: 0, toA: 1, fromB: 0, toB: 0 }])
        for (const mode of ['text', 'json']) {
            const formatted = await compare({ ...input, mode, language: 'json', format: true })
            expect(formatted.summary.identical).toBe(true)
            expect(formatted.left).toBe('{\n  "n": 9007199254740993\n}')
            expect(input.left).toBe(left)
        }
        const patch = exportPatch(left, right)
        expect(applyPatch(left, patch)).toBe(right)
    })

    test('structural equality survives the companion text diff limit on reordered objects', async () => {
        const entries = Array.from({ length: 6000 }, (_, index) => [`field${index}`, index])
        const left = JSON.stringify(Object.fromEntries(entries), null, 2)
        const right = JSON.stringify(Object.fromEntries([...entries].reverse()), null, 2)
        const result = await compare({ left, right, mode: 'json' })
        expect(result.summary.identical).toBe(true)
        expect(result.jsonChanges).toEqual([])
        expect(result.warnings).toContain('Text highlighting was simplified for this comparison; structural JSON results are complete.')
    })

    test('unsupported and malformed format inputs fail without returning partial results', async () => {
        await expect(compare({ left: 'a', right: 'b', language: 'text', format: true })).rejects.toThrow(/Formatting is not available/)
        await expect(compare({ left: 'const a = 1', right: 'const =', language: 'javascript', format: true })).rejects.toThrow(/Right formatting:/)
    })

    test('input limits count UTF-8 bytes on both comparison and patch export', async () => {
        const tooLarge = 'é'.repeat(MAX_INPUT_BYTES / 2 + 1)
        await expect(compare({ left: tooLarge, right: '' })).rejects.toThrow(/Left input exceeds the 2 MB limit/)
        expect(() => exportPatch('', tooLarge)).toThrow(/Right input exceeds the 2 MB limit/)
    })
})

describe('comparison worker lifecycle', () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
    function workers() {
        const instances = []
        class Worker {
            constructor() { instances.push(this) }
            terminate = vi.fn()
            postMessage = vi.fn()
        }
        vi.stubGlobal('Worker', Worker)
        return instances
    }

    test('a new comparison cancels and terminates an older job; late results cannot win', async () => {
        const instances = workers(), client = new CompareClient()
        const first = client.run({ left: 'old', right: '' }).catch(error => error)
        const second = client.run({ left: 'new', right: '' })
        expect((await first).name).toBe('AbortError')
        expect(instances[0].terminate).toHaveBeenCalledOnce()
        instances[0].onmessage({ data: { result: 'stale' } })
        instances[1].onmessage({ data: { result: 'current' } })
        await expect(second).resolves.toBe('current')
        expect(instances[1].terminate).toHaveBeenCalledOnce()
        client.dispose()
    })

    test('cancellation allows retry and disposal prevents further background work', async () => {
        const instances = workers(), client = new CompareClient()
        const cancelled = client.run({}).catch(error => error)
        client.cancel()
        expect((await cancelled).name).toBe('AbortError')
        const retry = client.run({}).catch(error => error)
        client.dispose()
        expect((await retry).name).toBe('AbortError')
        await expect(client.run({})).rejects.toMatchObject({ name: 'AbortError' })
        expect(instances).toHaveLength(2)
    })

    test('timeouts terminate the worker and return an actionable error', async () => {
        vi.useFakeTimers()
        const instances = workers(), client = new CompareClient()
        const result = client.run({}).catch(error => error)
        await vi.advanceTimersByTimeAsync(8000)
        expect((await result).message).toContain('exceeded 8 seconds')
        expect(instances[0].terminate).toHaveBeenCalledOnce()
    })

    test('worker startup, computation and serialization failures reject cleanly', async () => {
        vi.stubGlobal('Worker', class { constructor() { throw new Error('blocked') } })
        await expect(new CompareClient().run({})).rejects.toThrow('Comparison workers are unavailable: blocked')
        const instances = workers(), client = new CompareClient()
        const computed = client.run({})
        instances[0].onmessage({ data: { error: 'Left JSON: invalid' } })
        await expect(computed).rejects.toThrow('Left JSON: invalid')
        const serialized = client.exportPatch('a', 'b')
        instances[1].onmessageerror()
        await expect(serialized).rejects.toThrow('Unable to read the comparison result.')
        expect(instances[1].postMessage).toHaveBeenCalledWith(expect.objectContaining({ action: 'patch', left: 'a', right: 'b' }))
    })
})
