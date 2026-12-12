import { toolMap } from './registry.js'

// Review new actions before adding them here: quick actions replace the input
// immediately, so reports, previews and tools requiring parameters stay in the
// full Developer Tools panel. All options here use the registry's defaults.
const quickToolIds = [
    'json-format', 'json-minify', 'json-sort-keys',
    'javascript-format', 'typescript-format', 'markdown-format', 'yaml-format',
    'sql-format', 'sql-minify', 'xml-format', 'xml-minify', 'html-format', 'html-minify',
    'css-format', 'css-minify', 'scss-format', 'scss-minify', 'less-format', 'less-minify', 'javascript-minify',
    'base64-encode', 'base64-decode', 'base64url-encode', 'base64url-decode',
    'url-encode', 'url-decode', 'url-encode-full', 'uri-encode', 'uri-decode',
    'html-encode', 'html-encode-all', 'html-decode', 'backslash-escape', 'backslash-unescape',
    'unicode-escape', 'unicode-unescape', 'ascii-to-hex', 'hex-to-ascii', 'utf8-to-hex', 'hex-to-utf8',
    'decimal-to-ascii', 'rot13', 'defang', 'refang',
    'uppercase', 'lowercase', 'camel-case', 'pascal-case', 'snake-case', 'constant-case',
    'kebab-case', 'start-case', 'title-case', 'sentence-case', 'sponge-case', 'toggle-camel-hyphen',
    'trim', 'trim-start', 'trim-end', 'trim-lines', 'remove-empty-lines', 'deburr', 'normalize-quotes',
    'reverse-text', 'shuffle-characters', 'sort-lines', 'natural-sort-lines', 'deduplicate-lines',
    'reverse-lines', 'shuffle-lines', 'join-lines', 'collapse-lines', 'markdown-quote', 'list-to-html',
    'hash-md5', 'hash-sha1', 'hash-sha256', 'hash-sha384', 'hash-sha512', 'hash-keccak256',
    'ndjson-to-json', 'json-to-ndjson', 'yaml-to-json', 'json-to-yaml',
    'csv-to-json', 'json-to-csv', 'csv-to-markdown', 'tsv-to-json', 'json-to-tsv', 'tsv-to-markdown',
    'query-to-json', 'json-to-query', 'html-to-jsx', 'svg-to-jsx', 'svg-to-css',
    'js-literal-to-json', 'js-literal-to-php', 'json-to-php', 'android-to-ios', 'ios-to-android',
    'wkb-to-wkt', 'wkt-to-wkb', 'duration-to-seconds', 'seconds-to-duration', 'sum-numbers',
    'generate-hashtag', 'fish-path-escape', 'project-glossary', 'wadsworth',
    'lorem-ipsum', 'uuid-generate', 'ulid-generate', 'nanoid-generate', 'objectid-generate', 'random-string',
]

const defaultHints = {
    'sort-lines': 'Ascending, case-sensitive.',
    'natural-sort-lines': 'Ascending, case-sensitive.',
    'deduplicate-lines': 'Case-sensitive.',
    'join-lines': 'Join with a comma and space.',
    'list-to-html': 'One item per line, unordered list.',
    'url-decode': 'Keep plus signs as plus signs.',
    'ascii-to-hex': 'Separate bytes with spaces.',
    'utf8-to-hex': 'Separate bytes with spaces.',
    'lorem-ipsum': 'Generate three paragraphs.',
    'uuid-generate': 'Generate one random UUID v4.',
    'ulid-generate': 'Generate one ULID.',
    'nanoid-generate': 'Generate one 21-character Nano ID.',
    'objectid-generate': 'Generate one ObjectID.',
    'random-string': 'Generate 32 alphanumeric characters.',
}

function defaultDescription(tool) {
    if (!tool.options?.length) return tool.description
    const defaults = tool.options.map(option => {
        const value = option.type === 'checkbox' ? option.default ? 'yes' : 'no'
            : option.choices?.find(choice => choice.value === option.default)?.label ?? option.default
        return `${option.label}: ${value}`
    }).join('; ')
    const hint = defaultHints[tool.id] || `${defaults}.`
    return `${tool.description} Defaults: ${hint} Use Developer Tools for options.`
}

export const quickTools = quickToolIds.map(id => {
    const tool = toolMap.get(id)
    if (!tool) throw new Error(`Unknown quick action: ${id}`)
    return { ...tool, description: defaultDescription(tool) }
})
const quickToolMap = new Map(quickTools.map(tool => [tool.id, tool]))

export function getQuickTool(id) {
    return quickToolMap.get(id)
}

const languageFormatters = new Map([
    ['json', 'json-format'],
    ['javascript', 'javascript-format'], ['js', 'javascript-format'], ['jsx', 'javascript-format'],
    ['typescript', 'typescript-format'], ['ts', 'typescript-format'], ['tsx', 'typescript-format'],
    ['markdown', 'markdown-format'], ['md', 'markdown-format'],
    ['yaml', 'yaml-format'], ['yml', 'yaml-format'],
    ['html', 'html-format'], ['xml', 'xml-format'], ['sql', 'sql-format'],
    ['css', 'css-format'], ['scss', 'scss-format'], ['less', 'less-format'],
])

export function contextualFormatTool(input, language) {
    const formatter = languageFormatters.get(String(language || '').toLowerCase())
    if (formatter) return formatter
    const text = String(input ?? '').trimStart()
    // Conservative hints help pasted data in plain-text blocks. The worker does
    // syntax validation, including invalid JSON, before replacing any text.
    if (/^[\[{]/.test(text)) return 'json-format'
    if (/^<\?xml\b/i.test(text)) return 'xml-format'
    if (/^<!doctype\s+html\b|^<html(?:\s|>)/i.test(text)) return 'html-format'
    throw new Error('Could not determine the format. Choose a specific Format action or set the block language first.')
}
