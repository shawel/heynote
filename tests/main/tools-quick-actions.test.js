import { describe, expect, test } from 'vitest'
import { contextualFormatTool, getQuickTool, quickTools } from '../../src/tools/quick-actions.js'
import { defaultOptions, toolMap } from '../../src/tools/registry.js'

async function run(id, input) {
    const tool = getQuickTool(id)
    const result = await tool.run(input, defaultOptions(tool))
    return typeof result === 'string' ? result : result.text
}

describe('quick action catalog', () => {
    test('only reviewed replacements are available', () => {
        expect(new Set(quickTools.map(tool => tool.id)).size).toBe(quickTools.length)
        for (const tool of quickTools) {
            expect(tool.run).toBe(toolMap.get(tool.id).run)
            expect(tool.kind).not.toBe('inspect')
            expect(tool.kind).not.toBe('preview')
        }
        for (const id of [
            'json-validate', 'jsonpath', 'regex-test', 'regex-replace', 'text-diff', 'string-inspect',
            'count-characters', 'count-words', 'count-lines', 'count-bytes', 'string-statistics', 'compare-lines',
            'url-parse', 'unix-time', 'color-convert', 'number-base', 'uuid-inspect', 'ulid-inspect',
            'nanoid-inspect', 'objectid-inspect', 'jwt-decode', 'jwt-sign', 'jwt-verify', 'cron-explain', 'x509-inspect',
            'markdown-preview', 'html-preview', 'qr-generate', 'image-base64',
        ]) expect(getQuickTool(id), id).toBeUndefined()
    })

    test('common encoders, converters, hashes and text actions run with defaults', async () => {
        expect(await run('base64-encode', 'hello')).toBe('aGVsbG8=')
        expect(await run('base64-decode', 'aGVsbG8=')).toBe('hello')
        expect(await run('url-encode', 'hello world&')).toBe('hello%20world%26')
        expect(await run('join-lines', 'one\ntwo')).toBe('one, two')
        expect(await run('hash-sha256', 'hello')).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
        expect(await run('yaml-to-json', 'enabled: true')).toBe('{\n  "enabled": true\n}')
        expect(await run('query-to-json', 'q=hello+world')).toBe('{\n  "q": "hello world"\n}')
    })

    test('shows default choices without changing the full tool descriptions', () => {
        expect(getQuickTool('join-lines').description).toContain('comma and space')
        expect(getQuickTool('uuid-generate').description).toContain('UUID v4')
        expect(getQuickTool('csv-to-json').description).toContain('Defaults:')
        expect(getQuickTool('sql-format').description).toContain('Use Developer Tools for options.')
        expect(toolMap.get('join-lines').description).not.toContain('Defaults:')
    })
})

describe('contextual formatting', () => {
    test.each([
        ['json', 'json-format'], ['jsx', 'javascript-format'], ['javascript', 'javascript-format'],
        ['tsx', 'typescript-format'], ['typescript', 'typescript-format'], ['yaml', 'yaml-format'],
        ['markdown', 'markdown-format'], ['html', 'html-format'], ['xml', 'xml-format'],
        ['sql', 'sql-format'], ['css', 'css-format'], ['scss', 'scss-format'], ['less', 'less-format'],
    ])('chooses %s from the block language', (language, id) => {
        expect(contextualFormatTool('selected text', language)).toBe(id)
        expect(getQuickTool(id)).toBeDefined()
    })

    test('infers pasted JSON and explicit document formats in plain text', () => {
        expect(contextualFormatTool('  {"ok":true}', 'text')).toBe('json-format')
        expect(contextualFormatTool('\n[1,2]', undefined)).toBe('json-format')
        expect(contextualFormatTool('<?xml version="1.0"?><root/>', 'text')).toBe('xml-format')
        expect(contextualFormatTool('<!DOCTYPE html><p>Hello</p>', 'text')).toBe('html-format')
        expect(() => contextualFormatTool('hello world', 'text')).toThrow('Choose a specific Format action')
    })

    test('formats selected JSON without rounding numeric literals', async () => {
        const selection = '{"n":90071992547409931234,"d":0.123456789012345678901}'
        const output = await run(contextualFormatTool(selection, 'text'), selection)
        expect(output).toBe('{\n  "n": 90071992547409931234,\n  "d": 0.123456789012345678901\n}')
        await expect(run('json-format', '{bad json}')).rejects.toThrow()
    })

    test('formats JavaScript and JSX without evaluating them', async () => {
        expect(await run('javascript-format', 'const value={enabled:true};')).toBe('const value = { enabled: true };\n')
        expect(await run('javascript-format', 'const view=<div className="a">Hello</div>')).toBe('const view = <div className="a">Hello</div>;\n')
    })

    test('formats TypeScript and TSX', async () => {
        expect(await run('typescript-format', 'const value:number=1')).toBe('const value: number = 1;\n')
        expect(await run('typescript-format', 'const view:JSX.Element=<div>Hello</div>')).toBe('const view: JSX.Element = <div>Hello</div>;\n')
    })

    test('formats Markdown and YAML', async () => {
        expect(await run('markdown-format', '#   Heading\n\n* one\n* two')).toBe('# Heading\n\n- one\n- two\n')
        expect(await run('yaml-format', 'values: [one,two]\nn: 90071992547409931234')).toBe('values: [one, two]\nn: 90071992547409931234\n')
    })
})
