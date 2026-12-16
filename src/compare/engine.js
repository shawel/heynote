import { diffChars, diffLines, createTwoFilesPatch } from 'diff'
import { parse, stringify, isLosslessNumber } from 'lossless-json'

export const MAX_INPUT_BYTES = 2 * 1024 * 1024
export const MAX_DISPLAY_BYTES = 4 * 1024 * 1024
export const MAX_JSON_DEPTH = 128
export const MAX_JSON_CHANGES = 5000
const MAX_JSON_NODES = 100000
const encoder = new TextEncoder()

function checkText(value, side, limit = MAX_INPUT_BYTES) {
    if (typeof value !== 'string') throw new Error(`${side} input must be text.`)
    if (encoder.encode(value).length > limit) throw new Error(`${side} input exceeds the ${limit / 1024 / 1024} MB limit.`)
}

// Keep positions in the original UTF-16 document, including CRLF and surrogate
// pairs. Ignoring spacing changes must never move an edit onto unrelated text.
function comparable(source, options) {
    if (!options.ignoreWhitespace && !options.ignoreLineEndings) return { text: source, source }
    const parts = [], starts = [], ends = []
    for (let i = 0; i < source.length; i++) {
        const char = source[i]
        if (options.ignoreWhitespace && (char === ' ' || char === '\t')) continue
        let end = i + 1, value = char
        if (options.ignoreLineEndings && char === '\r') {
            value = '\n'
            if (source[i + 1] === '\n') end++
        }
        parts.push(value)
        starts.push(i)
        ends.push(end)
        i = end - 1
    }
    return { text: parts.join(''), source, starts, ends }
}

function sourceRange(document, from, to) {
    if (!document.starts) return [from, to]
    const start = document.starts[from] ?? document.source.length
    return [start, to > from ? document.ends[to - 1] : start]
}

function sourceLineRange(document, from, to) {
    let [start, end] = sourceRange(document, from, to)
    start = start ? document.source.lastIndexOf('\n', start - 1) + 1 : 0
    if (from === to) return [start, start]
    if (end && document.source[end - 1] !== '\n') {
        const next = document.source.indexOf('\n', end)
        end = next < 0 ? document.source.length : next + 1
    }
    return [start, end]
}

function characterChanges(left, right, offsetA, offsetB, deadline) {
    const parts = diffChars(left, right, { timeout: Math.max(1, deadline - Date.now()), maxEditLength: 10000 })
    if (!parts) return null
    const changes = []
    let a = offsetA, b = offsetB, pending = null
    for (const part of parts) {
        if (!part.added && !part.removed) {
            if (pending) { changes.push(pending); pending = null }
            a += part.value.length; b += part.value.length
        } else {
            pending ??= { fromA: a, toA: a, fromB: b, toB: b }
            if (part.removed) a += part.value.length
            if (part.added) b += part.value.length
            pending.toA = a; pending.toB = b
        }
    }
    if (pending) changes.push(pending)
    return changes
}

export function compareText(left, right, options = {}) {
    const a = comparable(left, options), b = comparable(right, options)
    if (a.text === b.text) return { changes: [], hunks: [], summary: { changes: 0, addedLines: 0, removedLines: 0, identical: true }, warnings: [] }
    // Trim matching whole lines at both ends first. Apart from saving work,
    // this avoids matching a changed first line against a distant repeated line.
    let prefix = 0, suffix = 0
    while (prefix < Math.min(a.text.length, b.text.length) && a.text[prefix] === b.text[prefix]) prefix++
    prefix = prefix ? a.text.lastIndexOf('\n', prefix - 1) + 1 : 0
    while (suffix < Math.min(a.text.length, b.text.length) - prefix && a.text[a.text.length - 1 - suffix] === b.text[b.text.length - 1 - suffix]) suffix++
    let endA = a.text.length - suffix, endB = b.text.length - suffix
    if ((endA > 0 && a.text[endA - 1] !== '\n') || (endB > 0 && b.text[endB - 1] !== '\n')) {
        const nextLine = a.text.indexOf('\n', endA)
        const advance = nextLine < 0 ? suffix : nextLine + 1 - endA
        endA += advance; endB += advance
    }
    const deadline = Date.now() + 2000
    const parts = diffLines(a.text.slice(prefix, endA), b.text.slice(prefix, endB), { timeout: 1500, maxEditLength: 10000 })
    if (!parts) throw new Error('Too many differences to compare within the limit. Try smaller inputs.')
    let offsetA = prefix, offsetB = prefix, pending = null, addedLines = 0, removedLines = 0, coarse = false
    const normalizedChanges = [], hunks = []
    const flush = () => {
        if (!pending) return
        hunks.push(pending)
        const detail = Date.now() < deadline ? characterChanges(a.text.slice(pending.fromA, pending.toA), b.text.slice(pending.fromB, pending.toB), pending.fromA, pending.fromB, deadline) : null
        if (detail) normalizedChanges.push(...detail)
        else { normalizedChanges.push(pending); coarse = true }
        pending = null
    }
    for (const part of parts) {
        if (!part.added && !part.removed) {
            flush(); offsetA += part.value.length; offsetB += part.value.length
        } else {
            pending ??= { fromA: offsetA, toA: offsetA, fromB: offsetB, toB: offsetB }
            if (part.removed) { offsetA += part.value.length; removedLines += part.count }
            if (part.added) { offsetB += part.value.length; addedLines += part.count }
            pending.toA = offsetA; pending.toB = offsetB
        }
    }
    flush()
    const changes = normalizedChanges.map(change => {
        const [fromA, toA] = sourceRange(a, change.fromA, change.toA)
        const [fromB, toB] = sourceRange(b, change.fromB, change.toB)
        return { fromA, toA, fromB, toB }
    })
    const lineHunks = []
    for (const hunk of hunks) {
        const [fromA, toA] = sourceLineRange(a, hunk.fromA, hunk.toA)
        const [fromB, toB] = sourceLineRange(b, hunk.fromB, hunk.toB)
        const previous = lineHunks.at(-1)
        if (previous && (fromA < previous.toA || fromB < previous.toB)) {
            previous.toA = Math.max(previous.toA, toA); previous.toB = Math.max(previous.toB, toB)
        } else lineHunks.push({ fromA, toA, fromB, toB })
    }
    return { changes, hunks: lineHunks, summary: { changes: lineHunks.length, addedLines, removedLines, identical: false }, warnings: coarse ? ['Some large changes are highlighted as whole sections instead of individual characters.'] : [] }
}

// lossless-json normally permits duplicate keys with equal values. Reject all
// duplicates, including differently escaped spellings, before parsing either side.
const withoutJsonBom = source => source.startsWith('\uFEFF') ? source.slice(1) : source
function strictJson(source) {
    source = withoutJsonBom(source)
    const stack = []
    for (let i = 0; i < source.length; i++) {
        const char = source[i]
        if (char === '"') {
            const start = i++
            while (i < source.length && source[i] !== '"') { if (source[i] === '\\') i++; i++ }
            let next = i + 1
            while (/\s/.test(source[next] || '') && next < source.length) next++
            if (source[next] === ':' && stack.at(-1) instanceof Set) {
                const key = JSON.parse(source.slice(start, i + 1))
                if (stack.at(-1).has(key)) throw new Error(`Duplicate object key ${JSON.stringify(key)}.`)
                stack.at(-1).add(key)
            }
        } else if (char === '{' || char === '[') {
            stack.push(char === '{' ? new Set() : null)
            if (stack.length > MAX_JSON_DEPTH) throw new Error(`JSON nesting exceeds ${MAX_JSON_DEPTH} levels.`)
        } else if (char === '}' || char === ']') stack.pop()
    }
    const parsed = parse(source), pending = [parsed]
    let nodes = 0
    while (pending.length) {
        const value = pending.pop()
        if (++nodes > MAX_JSON_NODES) throw new Error('JSON input exceeds 100,000 values. Try a smaller input.')
        if (value !== null && typeof value === 'object' && !isLosslessNumber(value)) for (const child of Object.values(value)) pending.push(child)
    }
    return parsed
}

const missing = Symbol('missing')
const typeOf = value => value === missing ? 'missing' : value === null ? 'null' : isLosslessNumber(value) ? 'number' : Array.isArray(value) ? 'array' : typeof value
const jsonPath = (path, key) => /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`

function exactNumber(value) {
    const [mantissa, exponent = '0'] = value.value.toLowerCase().split('e')
    if (exponent.replace(/^[+-]/, '').length > 1000) throw new Error('JSON numeric exponents are limited to 1,000 digits.')
    const negative = mantissa.startsWith('-')
    const unsigned = negative ? mantissa.slice(1) : mantissa
    const [whole, fraction = ''] = unsigned.split('.')
    let digits = (whole + fraction).replace(/^0+/, '')
    if (!digits) return '0'
    let power = BigInt(exponent) - BigInt(fraction.length)
    const trailing = digits.match(/0+$/)?.[0].length || 0
    if (trailing) { digits = digits.slice(0, -trailing); power += BigInt(trailing) }
    return `${negative ? '-' : ''}${digits}e${power}`
}

export function compareJson(left, right) {
    let a, b
    try { a = strictJson(left) } catch (error) { throw new Error(`Left JSON: ${error.message}`) }
    try { b = strictJson(right) } catch (error) { throw new Error(`Right JSON: ${error.message}`) }
    const changes = []
    let visited = 0
    const visit = (before, after, path) => {
        if (++visited > MAX_JSON_NODES) throw new Error('JSON comparison exceeds 100,000 values. Try smaller inputs.')
        const beforeType = typeOf(before), afterType = typeOf(after)
        if (beforeType === afterType) {
            if (beforeType === 'object') {
                for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) visit(Object.hasOwn(before, key) ? before[key] : missing, Object.hasOwn(after, key) ? after[key] : missing, jsonPath(path, key))
                return
            }
            if (beforeType === 'array') {
                for (let index = 0; index < Math.max(before.length, after.length); index++) visit(index < before.length ? before[index] : missing, index < after.length ? after[index] : missing, `${path}[${index}]`)
                return
            }
            if (beforeType === 'number' ? exactNumber(before) === exactNumber(after) : before === after) return
        }
        if (changes.length >= MAX_JSON_CHANGES) throw new Error(`JSON comparison exceeds ${MAX_JSON_CHANGES.toLocaleString('en-US')} changes. Try smaller inputs.`)
        changes.push({
            path, kind: beforeType === 'missing' ? 'added' : afterType === 'missing' ? 'removed' : beforeType !== afterType ? 'type-changed' : 'changed',
            before: before === missing ? null : stringify(before, null, 2),
            after: after === missing ? null : stringify(after, null, 2), beforeType, afterType,
        })
    }
    visit(a, b, '$')
    return changes
}

async function formatText(text, language, side) {
    const aliases = { jsx: 'javascript', tsx: 'typescript', js: 'javascript', ts: 'typescript', md: 'markdown', yml: 'yaml' }
    const name = aliases[language] || language
    const { dataTools } = await import('../tools/data-tools.js')
    const formatter = dataTools.find(tool => tool.id === `${name}-format`)
    if (!formatter) throw new Error(`Formatting is not available for ${language || 'plain text'}. Choose a supported language.`)
    try {
        if (name === 'json') strictJson(text)
        const result = await formatter.run(name === 'json' ? withoutJsonBom(text) : text, { indent: 2 })
        const output = typeof result === 'string' ? result : result.text
        checkText(output, `${side} formatted`, MAX_DISPLAY_BYTES)
        return output
    } catch (error) { throw new Error(`${side} formatting: ${error.message}`) }
}

export async function compare(options) {
    checkText(options.left, 'Left'); checkText(options.right, 'Right')
    if (!['text', 'json'].includes(options.mode ?? 'text')) throw new Error('Choose Text / Code or Structural JSON comparison.')
    let left = options.left, right = options.right
    let jsonChanges = []
    if (options.mode === 'json') jsonChanges = compareJson(left, right)
    if (options.format) {
        left = await formatText(left, options.mode === 'json' ? 'json' : options.language, 'Left')
        right = await formatText(right, options.mode === 'json' ? 'json' : options.language, 'Right')
    }
    let result
    try { result = compareText(left, right, options) }
    catch (error) {
        if (options.mode !== 'json') throw error
        // A structural comparison may be equal even when thousands of keys
        // moved. Its valid result must survive the optional text diff's budget.
        result = {
            changes: [{ fromA: 0, toA: left.length, fromB: 0, toB: right.length }],
            hunks: [{ fromA: 0, toA: left.length, fromB: 0, toB: right.length }],
            summary: { changes: 1, addedLines: 0, removedLines: 0, identical: false },
            warnings: ['Text highlighting was simplified for this comparison; structural JSON results are complete.'],
        }
    }
    if (options.mode === 'json') result.summary = { ...result.summary, changes: jsonChanges.length, identical: jsonChanges.length === 0 }
    const response = { left, right, ...result, jsonChanges, normalized: !!(options.format || options.ignoreWhitespace || options.ignoreLineEndings || options.mode === 'json') }
    if (encoder.encode(JSON.stringify(response)).length > 16 * 1024 * 1024) throw new Error('Comparison output exceeds 16 MB. Try smaller inputs.')
    return response
}

export function exportPatch(left, right, leftName = 'left', rightName = 'right') {
    checkText(left, 'Left'); checkText(right, 'Right')
    const safeName = value => String(value || 'text').replace(/[\r\n\t\x00]/g, '_').slice(0, 255)
    const patch = createTwoFilesPatch(safeName(leftName), safeName(rightName), left, right, '', '', { context: 3, timeout: 2000, maxEditLength: 10000 })
    if (typeof patch !== 'string') throw new Error('Too many differences to export a patch. Try smaller inputs.')
    return patch
}
