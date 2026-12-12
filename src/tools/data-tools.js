// Data tools run in a worker. Keep this module free of browser DOM and Node APIs.
const textOption = (key, label, value = '') => ({ key, label, type: 'text', default: value })
const numberOption = (key, label, value) => ({ key, label, type: 'number', default: value })
const checkOption = (key, label, value = false) => ({ key, label, type: 'checkbox', default: value })
const selectOption = (key, label, value, choices) => ({ key, label, type: 'select', default: value, choices: choices.map(v => typeof v === 'string' ? { value: v, label: v } : v) })
const tool = (id, name, category, description, run, options = []) => ({ id, name, category, description, run, options })
const jsonResult = text => ({ text, language: 'json' })
const indentOption = numberOption('indent', 'Indent spaces', 2)
const jsonNumber = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const integer = (value, min, max, label) => {
    const result = Number(value)
    if (!Number.isInteger(result) || result < min || result > max) throw new Error(`${label} must be an integer from ${min} to ${max}.`)
    return result
}
const indentSize = options => integer(options?.indent ?? 2, 0, 8, 'Indent')
let losslessApi
const lossless = async () => losslessApi ??= await import('lossless-json')
const isLosslessValue = value => losslessApi?.isLosslessNumber(value) ?? false
const parseJson = async text => (await lossless()).parse(text)
const stringifyJson = async (value, indent = 2) => (await lossless()).stringify(value, null, indent)
const plainRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value) && !isLosslessValue(value)

async function jsonTransform(input, options, mode) {
    const value = await parseJson(input)
    if (mode === 'validate') return 'Valid JSON'
    if (mode === 'sort') {
        const { stringify } = await lossless()
        const width = indentSize(options), pad = depth => ' '.repeat(width * depth)
        // Serialize sorted entries directly so integer-looking object keys stay lexical.
        const encode = (item, depth = 0) => {
            if (!Array.isArray(item) && !plainRecord(item)) return stringify(item)
            const array = Array.isArray(item), entries = array ? item.map(v => encode(v, depth + 1)) : Object.keys(item).sort().map(key => `${JSON.stringify(key)}:${width ? ' ' : ''}${encode(item[key], depth + 1)}`)
            const [open, close] = array ? ['[', ']'] : ['{', '}']
            return entries.length ? width ? `${open}\n${entries.map(entry => pad(depth + 1) + entry).join(',\n')}\n${pad(depth)}${close}` : `${open}${entries.join(',')}${close}` : `${open}${close}`
        }
        return jsonResult(encode(value))
    }
    return jsonResult(await stringifyJson(value, mode === 'minify' ? 0 : indentSize(options)))
}

async function jsonPath(input, options) {
    const { JSONPath } = await import('jsonpath-plus')
    const path = options?.path || '$'
    // No filter expressions or executable callbacks: property/index/wildcard/slice paths only.
    if (/[?()]|@(?:parent|root|property)/.test(path)) throw new Error('JSONPath expressions and filters are disabled. Use properties, indexes, wildcards, or slices.')
    if (JSONPath.toPathArray(path).some(token => token === '^' || token === '~')) throw new Error('JSONPath parent and property-name operators are not supported. Select values with properties, indexes, wildcards, or slices.')
    const original = await parseJson(input)
    if (original === null || isLosslessValue(original) || typeof original !== 'object') return jsonResult(await stringifyJson(path.trim() === '$' ? [original] : [], indentSize(options)))
    const sourceObjects = new WeakMap()
    // JSONPath must see numbers as primitive leaves. Its recursive traversal would
    // otherwise expose LosslessNumber's implementation fields. Values never affect
    // the permitted selectors (expressions/type filters are disabled), so zero is
    // a safe stand-in; restore exact originals using the documented parent metadata.
    const makeQueryTree = value => {
        if (isLosslessValue(value)) return 0
        if (value === null || typeof value !== 'object') return value
        const copy = Array.isArray(value) ? [] : Object.create(null)
        sourceObjects.set(copy, value)
        for (const [key, child] of Object.entries(value)) copy[key] = makeQueryTree(child)
        return copy
    }
    const matches = JSONPath({ path, json: makeQueryTree(original), eval: false, wrap: true, resultType: 'all' })
    const result = matches.map(match => {
        if (match.parent && typeof match.parent === 'object' && sourceObjects.has(match.parent)) return sourceObjects.get(match.parent)[match.parentProperty]
        if (match.value && typeof match.value === 'object' && sourceObjects.has(match.value)) return sourceObjects.get(match.value)
        if (match.path === '$') return original
        return match.value
    })
    return jsonResult(await stringifyJson(result, indentSize(options)))
}

async function ndjson(input, options, reverse) {
    if (reverse) {
        const value = await parseJson(input)
        if (!Array.isArray(value)) throw new Error('Expected a JSON array.')
        return { text: (await Promise.all(value.map(v => stringifyJson(v, 0)))).join('\n'), language: 'text' }
    }
    const rows = input.split(/\r?\n/).filter(line => line.trim())
    const values = []
    for (let index = 0; index < rows.length; index++) {
        try { values.push(await parseJson(rows[index])) } catch (error) { throw new Error(`Line ${index + 1}: ${error.message}`) }
    }
    return jsonResult(await stringifyJson(values, indentSize(options)))
}

async function yamlConvert(input, options, toJson) {
    const YAML = await import('yaml')
    const { LosslessNumber, isLosslessNumber } = await lossless()
    if (!toJson) {
        const value = await parseJson(input)
        const losslessTag = {
            identify: isLosslessNumber,
            tag: 'tag:yaml.org,2002:float',
            default: true,
            stringify: item => item.value.value,
        }
        const customTags = tags => [losslessTag, ...tags]
        return { text: YAML.stringify(value, { indent: Math.max(1, indentSize(options)), customTags }), language: 'yaml' }
    }
    const document = YAML.parseDocument(input, { intAsBigInt: true, uniqueKeys: true })
    if (document.errors.length) throw new Error(document.errors.map(error => error.message).join('\n'))
    if (document.warnings.length) throw new Error(document.warnings.map(warning => warning.message).join('\n'))
    let aliases = 0
    const ancestors = new Set()
    const convert = node => {
        if (node == null) return null
        if (YAML.isAlias(node)) {
            if (++aliases > 100) throw new Error('Too many YAML aliases.')
            const target = node.resolve(document)
            if (!target || ancestors.has(target)) throw new Error('Cyclic or unresolved YAML alias.')
            return convert(target)
        }
        if (YAML.isScalar(node)) {
            if (typeof node.value === 'number' || typeof node.value === 'bigint') {
                const source = String(node.source ?? node.value).replaceAll('_', '')
                if (jsonNumber.test(source)) return new LosslessNumber(source)
                if (typeof node.value === 'bigint') return new LosslessNumber(node.value.toString())
                if (!Number.isFinite(node.value)) throw new Error('JSON cannot represent NaN or infinity.')
                const normalized = source.replace(/^\+/, '').replace(/^(-?)\./, (_match, sign) => `${sign}0.`).replace(/\.(?=[eE]|$)/, '.0').replace(/^(-?)0+(?=\d)/, '$1')
                if (jsonNumber.test(normalized)) return new LosslessNumber(normalized)
                return new LosslessNumber(String(node.value))
            }
            if (node.value !== null && !['string', 'boolean'].includes(typeof node.value)) throw new Error('This YAML scalar cannot be represented as JSON.')
            return node.value
        }
        ancestors.add(node)
        let result
        if (YAML.isSeq(node)) result = node.items.map(convert)
        else if (YAML.isMap(node)) {
            result = Object.create(null)
            for (const pair of node.items) {
                const key = convert(pair.key)
                if (typeof key !== 'string') throw new Error('JSON object keys must be strings.')
                if (Object.hasOwn(result, key)) throw new Error(`Duplicate mapping key: ${key}`)
                result[key] = convert(pair.value)
            }
        } else throw new Error('Unsupported YAML node.')
        ancestors.delete(node)
        return result
    }
    return jsonResult(await stringifyJson(convert(document.contents), indentSize(options)))
}

const csvOptions = [checkOption('header', 'First row contains column names', true), checkOption('skipEmpty', 'Skip empty rows', true)]
async function readDelimited(input, options, delimiter) {
    const Papa = (await import('papaparse')).default
    const result = Papa.parse(input, { delimiter, header: false, skipEmptyLines: options?.skipEmpty !== false, dynamicTyping: false })
    if (result.errors.length) throw new Error(result.errors.map(error => `Row ${(error.row ?? 0) + 1}: ${error.message}`).join('\n'))
    if (options?.header === false || !result.data.length) return result.data
    const [headers, ...rows] = result.data
    if (new Set(headers).size !== headers.length) throw new Error('Column names must be unique.')
    return rows.map((row, index) => {
        if (row.length !== headers.length) throw new Error(`Row ${index + 2} has ${row.length} fields; expected ${headers.length}.`)
        return Object.fromEntries(headers.map((header, column) => [header, row[column]]))
    })
}
async function delimitedConvert(input, options, delimiter, toJson) {
    if (toJson) return jsonResult(await stringifyJson(await readDelimited(input, options, delimiter), indentSize(options)))
    const Papa = (await import('papaparse')).default
    const value = await parseJson(input)
    if (!Array.isArray(value)) throw new Error('Expected an array of objects or arrays.')
    const { stringify } = await lossless()
    const cell = value => isLosslessValue(value) ? value.value : value !== null && typeof value === 'object' ? stringify(value) : value ?? ''
    let rows
    if (value.every(Array.isArray)) rows = value.map(row => row.map(cell))
    else if (value.every(plainRecord)) {
        const headers = [...new Set(value.flatMap(row => Object.keys(row)))]
        rows = value.map(row => headers.map(key => cell(row[key])))
        if (options?.header !== false) rows.unshift(headers)
    } else throw new Error('All rows must be objects, or all rows must be arrays.')
    return { text: Papa.unparse(rows, { delimiter, newline: options?.newline === 'crlf' ? '\r\n' : '\n', quotes: options?.quoteAll === true }), language: 'text' }
}
async function delimitedMarkdown(input, options, delimiter) {
    const rows = await readDelimited(input, { ...options, header: false }, delimiter)
    if (!rows.length) return { text: '', language: 'markdown' }
    const width = rows[0].length
    if (rows.some(row => row.length !== width)) throw new Error('All rows must have the same number of columns.')
    const escape = value => String(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\r?\n/g, '<br>')
    const render = row => `| ${row.map(escape).join(' | ')} |`
    const header = options?.header === false ? Array.from({ length: width }, (_v, i) => `Column ${i + 1}`) : rows.shift()
    return { text: [render(header), render(Array(width).fill('---')), ...rows.map(render)].join('\n'), language: 'markdown' }
}

function queryObject(params) {
    const result = Object.create(null)
    for (const [key, value] of params) {
        if (!Object.hasOwn(result, key)) result[key] = value
        else result[key] = Array.isArray(result[key]) ? [...result[key], value] : [result[key], value]
    }
    return result
}
async function urlParse(input) {
    const url = new URL(input.trim())
    return jsonResult(await stringifyJson({ protocol: url.protocol, username: url.username, password: url.password, hostname: url.hostname, port: url.port, pathname: url.pathname, query: queryObject(url.searchParams), hash: url.hash }, 2))
}
async function queryConvert(input, _options, toJson) {
    if (toJson) {
        const value = input.trim()
        const query = value.includes('://') ? new URL(value).searchParams : new URLSearchParams(value.replace(/^\?/, ''))
        return jsonResult(await stringifyJson(queryObject(query), 2))
    }
    const value = await parseJson(input)
    if (!plainRecord(value)) throw new Error('Expected a JSON object. Array values produce repeated query parameters.')
    const params = new URLSearchParams()
    for (const [key, values] of Object.entries(value)) {
        for (const item of Array.isArray(values) ? values : [values]) {
            if (item !== null && typeof item === 'object' && !isLosslessValue(item)) throw new Error('Query values must be scalars or arrays of scalars.')
            params.append(key, isLosslessValue(item) ? item.value : String(item ?? ''))
        }
    }
    return params.toString()
}

function convertBase(input, options) {
    const from = integer(options?.from ?? 10, 2, 36, 'Input base')
    const to = integer(options?.to ?? 16, 2, 36, 'Output base')
    let value = input.trim().toLowerCase(), negative = false
    if (/^[+-]/.test(value)) { negative = value[0] === '-'; value = value.slice(1) }
    if ((from === 16 && value.startsWith('0x')) || (from === 2 && value.startsWith('0b')) || (from === 8 && value.startsWith('0o'))) value = value.slice(2)
    if (!value) throw new Error('Enter an integer.')
    let number = 0n
    for (const digit of value) {
        const n = '0123456789abcdefghijklmnopqrstuvwxyz'.indexOf(digit)
        if (n < 0 || n >= from) throw new Error(`Invalid digit ${digit} for base ${from}.`)
        number = number * BigInt(from) + BigInt(n)
    }
    return (negative ? -number : number).toString(to)
}

function timeConvert(input, options) {
    const mode = options?.unit ?? 'seconds'
    const zone = options?.timezone || 'UTC'
    let date
    if (/^-?\d+(?:\.\d+)?$/.test(input.trim())) {
        const value = Number(input.trim())
        date = new Date(mode === 'milliseconds' ? value : value * 1000)
    } else {
        if (!/^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:?\d{2}))?$/.test(input.trim())) throw new Error('Use an ISO date (YYYY-MM-DD) or an ISO timestamp with Z or an explicit UTC offset.')
        date = new Date(input.trim())
        const calendar = input.trim().slice(0, 10), calendarDate = new Date(`${calendar}T00:00:00Z`)
        if (!Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== calendar) throw new Error('Invalid calendar date.')
    }
    if (!Number.isFinite(date.getTime())) throw new Error('Invalid date or timestamp outside the supported range.')
    let display
    try { display = new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'full', timeStyle: 'long' }).format(date) }
    catch { throw new Error('Enter a valid IANA time zone, such as UTC or Africa/Addis_Ababa.') }
    return jsonResult(JSON.stringify({ iso: date.toISOString(), unixSeconds: date.getTime() / 1000, unixMilliseconds: date.getTime(), timezone: zone, local: display }, null, 2))
}

async function colorConvert(input, options) {
    const Color = (await import('colorjs.io')).default
    let value = input.trim()
    // HSV is not CSS syntax, so accept the familiar hsv(h, s%, v%) explicitly.
    const hsv = value.match(/^hsv\(\s*([\d.+-]+)\s*,\s*([\d.+-]+)%\s*,\s*([\d.+-]+)%\s*\)$/i)
    const color = hsv ? new Color('hsv', hsv.slice(1).map(Number)) : new Color(value)
    if (color.coords.some(c => !Number.isFinite(c))) throw new Error('Color components must be finite numbers.')
    const format = options?.format || 'all'
    const rgb = color.to('srgb').toGamut({ method: 'clip' })
    const hsl = rgb.to('hsl'), convertedHsv = rgb.to('hsv')
    const round = n => Number((Number.isFinite(n) ? n : 0).toFixed(3))
    const values = {
        hex: rgb.toString({ format: 'hex' }),
        rgb: rgb.toString({ format: 'rgb', precision: 6 }),
        hsl: hsl.toString({ precision: 6 }),
        hsv: `hsv(${convertedHsv.coords.map(round)[0]}, ${round(convertedHsv.coords[1])}%, ${round(convertedHsv.coords[2])}%)`,
    }
    if (format !== 'all') return values[format]
    // Composite translucent foreground over white before computing contrast.
    const components = rgb.coords.map(c => c * rgb.alpha + 1 - rgb.alpha)
    const linear = components.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
    const blackRatio = (luminance + 0.05) / 0.05, whiteRatio = 1.05 / (luminance + 0.05)
    return jsonResult(JSON.stringify({ ...values, alpha: rgb.alpha, contrastingText: blackRatio >= whiteRatio ? '#000000' : '#ffffff', contrastRatio: round(Math.max(blackRatio, whiteRatio)), contrastBackground: 'white (for transparency)' }, null, 2))
}

async function sqlFormat(input, options) {
    const { format } = await import('sql-formatter')
    return { text: format(input, { language: options?.dialect || 'sql', tabWidth: indentSize(options), keywordCase: options?.keywordCase || 'preserve' }), language: 'sql' }
}
function sqlMinify(input, options) {
    // Only collapse whitespace and comments outside quoted strings/identifiers.
    let result = '', i = 0, space = false
    while (i < input.length) {
        if (/\s/.test(input[i])) { space = true; i++; continue }
        const mysql = ['mysql', 'mariadb'].includes(options?.dialect)
        if ((input.startsWith('--', i) && (!mysql || /\s/.test(input[i + 2] || ' '))) || (mysql && input[i] === '#')) { i = input.indexOf('\n', i); if (i < 0) break; space = true; continue }
        if (input.startsWith('/*', i)) {
            // Keep optimizer hints and executable MySQL comments.
            if (/^[!+]/.test(input[i + 2] || '')) {
                const end = input.indexOf('*/', i + 2)
                if (end < 0) throw new Error('Unclosed SQL comment.')
                if (space && result) result += ' '
                result += input.slice(i, end + 2); i = end + 2; space = true; continue
            }
            let depth = 1; i += 2
            while (i < input.length && depth) {
                if (input.startsWith('/*', i)) { depth++; i += 2 }
                else if (input.startsWith('*/', i)) { depth--; i += 2 }
                else i++
            }
            if (depth) throw new Error('Unclosed SQL comment.')
            space = true; continue
        }
        if (space && result) result += ' '
        space = false
        const dollar = input.slice(i).match(/^\$(?:[A-Za-z_][\w]*)?\$/)
        if (dollar) {
            const end = input.indexOf(dollar[0], i + dollar[0].length)
            if (end < 0) throw new Error('Unclosed dollar-quoted SQL string.')
            result += input.slice(i, end + dollar[0].length); i = end + dollar[0].length; continue
        }
        if (`'"\`[`.includes(input[i])) {
            const start = i, endQuote = input[i] === '[' ? ']' : input[i]
            i++; let closed = false
            while (i < input.length) {
                if (input[i] === '\\') { i += 2; continue }
                if (input[i] === endQuote) {
                    if (input[i + 1] === endQuote) { i += 2; continue }
                    i++; closed = true; break
                }
                i++
            }
            if (!closed) throw new Error('Unclosed SQL string or identifier.')
            result += input.slice(start, i); continue
        }
        result += input[i++]
    }
    return { text: result.trim(), language: 'sql' }
}

const xmlEscape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
async function parseXml(input) {
    if (/<!DOCTYPE|<!ENTITY/i.test(input)) throw new Error('DTD and entity declarations are not supported.')
    const { XMLValidator } = await import('fast-xml-parser')
    const validation = XMLValidator.validate(input)
    if (validation !== true) throw new Error(`Invalid XML: ${validation.err.msg}`)
    const { DOMParser, XMLSerializer } = await import('@xmldom/xmldom')
    const errors = []
    const document = new DOMParser({ onError: (level, message) => { if (level !== 'warning') errors.push(message) } }).parseFromString(input, 'application/xml')
    if (errors.length || !document.documentElement) throw new Error(errors.join('\n') || 'Invalid XML.')
    return { document, serialize: node => new XMLSerializer().serializeToString(node) }
}
async function xmlTransform(input, options, minify) {
    const { document, serialize } = await parseXml(input)
    const indent = ' '.repeat(indentSize(options))
    const children = node => Array.from(node.childNodes || [])
    const render = (node, depth, preserve = false) => {
        if (node.nodeType === 8 && minify && options?.removeComments !== false) return ''
        if (node.nodeType !== 1 && node.nodeType !== 9) return serialize(node)
        const keep = preserve || node.getAttribute?.('xml:space') === 'preserve'
        const nodes = children(node)
        const mixed = keep || nodes.some(child => child.nodeType === 3 && child.data.trim() !== '' || child.nodeType === 4)
        if (minify) {
            // Whitespace can be significant in XML; keep every text node by default.
            if (node.nodeType === 9) return nodes.map(child => render(child, depth, keep)).join('')
            if (options?.removeComments === false) return serialize(node)
            const copy = node.cloneNode(true)
            const strip = parent => { for (const child of children(parent)) { if (child.nodeType === 8) parent.removeChild(child); else strip(child) } }
            strip(copy)
            return serialize(copy)
        }
        if (mixed) return serialize(node)
        const elements = nodes.filter(child => child.nodeType !== 3 || child.data.trim())
        if (node.nodeType === 9) return elements.map(child => render(child, 0, keep)).join('\n')
        if (!elements.length) return serialize(node)
        const shell = node.cloneNode(false), shellText = serialize(shell)
        const opening = shellText.replace(/\s*\/?>$/, '>')
        return `${opening}\n${elements.map(child => indent.repeat(depth + 1) + render(child, depth + 1, keep)).join('\n')}\n${indent.repeat(depth)}</${node.tagName}>`
    }
    return { text: render(document, 0), language: 'xml' }
}

async function prettierFormat(input, parser) {
    const prettier = await import('prettier/standalone')
    let plugins, language
    if (parser === 'babel' || parser === 'typescript') {
        plugins = [parser === 'babel' ? await import('prettier/plugins/babel') : await import('prettier/plugins/typescript'), await import('prettier/plugins/estree')]
        language = parser === 'babel' ? 'javascript' : 'typescript'
    } else if (parser === 'markdown') {
        plugins = [await import('prettier/plugins/markdown')]
        language = 'markdown'
    } else if (parser === 'yaml') {
        plugins = [await import('prettier/plugins/yaml')]
        language = 'yaml'
    } else {
        plugins = [parser === 'html' ? await import('prettier/plugins/html') : await import('prettier/plugins/postcss')]
        language = parser === 'html' ? 'html' : 'css'
    }
    return { text: await prettier.format(input, { parser, plugins, tabWidth: 2 }), language }
}
async function cssMinify(input, _options, syntax = 'css') {
    const postcss = (await import('postcss')).default
    const parser = syntax === 'scss' ? (await import('postcss-scss')).default : syntax === 'less' ? (await import('postcss-less/lib/less-syntax')).default : undefined
    const root = parser ? parser.parse(input, { from: undefined }) : postcss.parse(input, { from: undefined })
    // Conservative whitespace compaction: retain selector/value spelling and calc spacing.
    root.walk(node => {
        if (node.type === 'comment') { if (!node.text.startsWith('!')) node.remove(); return }
        node.raws.before = ''
        node.raws.after = ''
        if (node.type === 'decl' && !node.prop.startsWith('--')) node.raws.between = ':'
        else if (node.type === 'rule') node.raws.between = ''
        else if (node.type === 'atrule') { node.raws.afterName = node.params ? ' ' : ''; node.raws.between = '' }
    })
    root.raws.after = ''
    return { text: root.toString(), language: 'css' }
}
async function jsMinify(input, options) {
    const { minify } = await import('terser')
    const result = await minify(input, { module: options?.module === true, compress: false, mangle: false, format: { comments: /^!/ } })
    return { text: result.code, language: 'javascript' }
}
async function htmlMinify(input, options) {
    const { parse, parseFragment, serialize } = await import('parse5')
    const document = /<!doctype|<html[\s>]/i.test(input) ? parse(input) : parseFragment(input)
    const walk = (node, preserve) => {
        const keep = preserve || ['pre', 'textarea', 'script', 'style'].includes(node.tagName)
        if (node.childNodes) {
            node.childNodes = node.childNodes.filter(child => options?.removeComments === false || child.nodeName !== '#comment')
            for (const child of node.childNodes) {
                // Collapse runs, never erase separating whitespace between inline elements.
                if (child.nodeName === '#text' && !keep) child.value = child.value.replace(/[\t\n\f\r ]+/g, ' ')
                walk(child, keep)
            }
        }
        if (node.content) walk(node.content, keep)
    }
    walk(document, false)
    return { text: serialize(document), language: 'html' }
}

const jsxAttributeNames = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly', colspan: 'colSpan', rowspan: 'rowSpan', maxlength: 'maxLength', cellpadding: 'cellPadding', cellspacing: 'cellSpacing', contenteditable: 'contentEditable', autofocus: 'autoFocus', autocomplete: 'autoComplete', srcset: 'srcSet', allowfullscreen: 'allowFullScreen', autoplay: 'autoPlay', formnovalidate: 'formNoValidate', ismap: 'isMap', itemscope: 'itemScope', nomodule: 'noModule', novalidate: 'noValidate', playsinline: 'playsInline', 'xlink:href': 'xlinkHref', 'xml:space': 'xmlSpace', 'xmlns:xlink': 'xmlnsXlink' }
const jsxBooleanAttributes = new Set(['allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls', 'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert', 'ismap', 'itemscope', 'loop', 'multiple', 'muted', 'nomodule', 'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed', 'selected'])
async function htmlToJsx(input, _options, svgOnly = false) {
    const { parseFragment } = await import('parse5')
    const document = parseFragment(input)
    const postcss = (await import('postcss')).default
    if (svgOnly && !document.childNodes.some(node => node.tagName === 'svg')) throw new Error('Expected an SVG element.')
    const render = node => {
        if (node.nodeName === '#text') return node.value.replace(/[<>{}&]/g, value => ({ '<': '&lt;', '>': '&gt;', '{': '&#123;', '}': '&#125;', '&': '&amp;' })[value])
        if (node.nodeName === '#comment') return `{/*${node.data.replaceAll('*/', '* /')}*/}`
        if (!node.tagName) return (node.childNodes || []).map(render).join('')
        if (node.tagName === 'script') throw new Error('Script elements are not converted to executable JSX.')
        const attrs = (node.attrs || []).map(attr => {
            const original = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name
            if (/^on/i.test(original)) throw new Error('Inline event handlers cannot be converted safely. Remove them first.')
            if (original === 'style') {
                const declarations = postcss.parse(`a{${attr.value}}`).first.nodes
                const style = Object.create(null)
                for (const declaration of declarations) {
                    if (declaration.type !== 'decl') continue
                    const key = declaration.prop.startsWith('--') ? declaration.prop : declaration.prop.replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_m, letter) => letter.toUpperCase())
                    if (declaration.important) throw new Error('React inline styles do not support !important. Move that declaration to a stylesheet.')
                    style[key] = declaration.value
                }
                return `style={${JSON.stringify(style)}}`
            }
            const name = jsxAttributeNames[original] || (original.startsWith('data-') || original.startsWith('aria-') ? original : original.replace(/-([a-z])/g, (_m, letter) => letter.toUpperCase()))
            return jsxBooleanAttributes.has(original) ? `${name}={true}` : `${name}="${xmlEscape(attr.value)}"`
        }).join(' ')
        const open = `<${node.tagName}${attrs ? ` ${attrs}` : ''}`
        const children = (node.content?.childNodes || node.childNodes || []).map(render).join('')
        return children ? `${open}>${children}</${node.tagName}>` : `${open} />`
    }
    const result = document.childNodes.map(render).join('')
    const roots = document.childNodes.filter(node => node.nodeName !== '#text' || node.value.trim())
    return { text: roots.length !== 1 || !roots[0].tagName ? `<>${result}</>` : result, language: 'jsx' }
}
async function svgToCss(input) {
    const { document, serialize } = await parseXml(input)
    if (document.documentElement.localName !== 'svg') throw new Error('Expected an SVG root element.')
    return { text: `background-image: url("data:image/svg+xml,${encodeURIComponent(serialize(document.documentElement)).replaceAll("'", '%27').replaceAll('(', '%28').replaceAll(')', '%29')}");`, language: 'css' }
}

async function jsLiteral(input) {
    const { parse } = await import('acorn')
    const source = input.trim().replace(/;\s*$/, '')
    const expression = parse(`(${source})`, { ecmaVersion: 'latest' }).body[0]?.expression
    const { LosslessNumber } = await lossless()
    const walk = node => {
        if (!node) throw new Error('Empty JavaScript literal.')
        if (node.type === 'Literal') {
            if (node.regex || node.bigint) throw new Error('RegExp and BigInt literals are not JSON values.')
            if (typeof node.value === 'number') {
                const raw = node.raw.replaceAll('_', '')
                if (/^0[xob]/i.test(raw)) return new LosslessNumber(BigInt(raw).toString())
                const normalized = raw.replace(/^\./, '0.').replace(/\.(?=[eE]|$)/, '.0')
                if (!jsonNumber.test(normalized)) throw new Error('Unsupported number literal.')
                return new LosslessNumber(normalized)
            }
            return node.value
        }
        if (node.type === 'UnaryExpression' && ['-', '+'].includes(node.operator)) {
            const value = walk(node.argument)
            if (!isLosslessValue(value)) throw new Error('Unary operators are only allowed on numbers.')
            return new LosslessNumber(node.operator === '-' ? (value.value.startsWith('-') ? value.value.slice(1) : `-${value.value}`) : value.value)
        }
        if (node.type === 'ArrayExpression') return node.elements.map(element => { if (!element) throw new Error('Sparse arrays are not JSON values.'); return walk(element) })
        if (node.type === 'ObjectExpression') {
            const result = Object.create(null)
            for (const property of node.properties) {
                if (property.type !== 'Property' || property.kind !== 'init' || property.method || property.computed || property.shorthand) throw new Error('Only literal object properties are supported; no code, methods, spreads, or computed keys.')
                const key = property.key.type === 'Identifier' ? property.key.name : String(property.key.value)
                if (Object.hasOwn(result, key)) throw new Error(`Duplicate key: ${key}`)
                result[key] = walk(property.value)
            }
            return result
        }
        throw new Error(`Executable or unsupported JavaScript syntax: ${node.type}`)
    }
    return walk(expression)
}
function phpLiteral(value, depth = 0) {
    if (value === null) return 'null'
    if (isLosslessValue(value)) return value.value
    if (typeof value === 'boolean') return String(value)
    if (typeof value === 'string') return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
    const rows = Array.isArray(value) ? value.map(item => phpLiteral(item, depth + 1)) : Object.entries(value).map(([key, item]) => `${phpLiteral(key)} => ${phpLiteral(item, depth + 1)}`)
    return rows.length ? `[\n${rows.map(row => '  '.repeat(depth + 1) + row).join(',\n')}\n${'  '.repeat(depth)}]` : '[]'
}

function translatePlaceholder(input, from, to) {
    let result = '', i = 0
    while (i < input.length) {
        if (input.startsWith('%%', i)) { result += '%%'; i += 2; continue }
        if (input[i] === '%') {
            const match = input.slice(i).match(new RegExp(`^%(\\d+\\$)?${from}`))
            if (match) { result += `%${match[1] || ''}${to}`; i += match[0].length; continue }
        }
        result += input[i++]
    }
    return result
}
async function androidToIos(input) {
    const { document } = await parseXml(input)
    if (document.documentElement.tagName !== 'resources') throw new Error('Expected an Android <resources> root.')
    const rows = [], names = new Set()
    for (const node of Array.from(document.documentElement.childNodes)) {
        if (node.nodeType !== 1) continue
        if (node.tagName !== 'string') throw new Error('Only <string> resources are supported; arrays and plurals need separate platform handling.')
        if (Array.from(node.childNodes).some(child => child.nodeType === 1)) throw new Error('Styled Android strings are not supported.')
        if (!node.hasAttribute('name')) throw new Error('Each string needs a name attribute.')
        const name = node.getAttribute('name')
        if (names.has(name)) throw new Error(`Duplicate string name: ${name}`)
        names.add(name)
        const raw = node.textContent.startsWith('"') && node.textContent.endsWith('"') ? node.textContent.slice(1, -1) : node.textContent
        const decoded = raw.replace(/\\(?:u([\da-f]{4})|([nrt"'\\@?]))/gi, (_m, unicode, c) => unicode ? String.fromCharCode(parseInt(unicode, 16)) : ({ n: '\n', r: '\r', t: '\t' })[c] ?? c)
        const content = translatePlaceholder(decoded, 's', '@')
        rows.push(`${JSON.stringify(name)} = ${JSON.stringify(content)};`)
    }
    return rows.join('\n')
}
function iosToAndroid(input) {
    let i = 0
    const skip = () => {
        while (i < input.length) {
            if (/\s/.test(input[i])) { i++; continue }
            if (input.startsWith('//', i)) { const end = input.indexOf('\n', i); i = end < 0 ? input.length : end; continue }
            if (input.startsWith('/*', i)) { const end = input.indexOf('*/', i + 2); if (end < 0) throw new Error('Unclosed comment.'); i = end + 2; continue }
            break
        }
    }
    const quoted = () => {
        skip()
        if (input[i] !== '"') throw new Error(`Expected a quoted string at character ${i + 1}.`)
        i++; let result = ''
        while (i < input.length) {
            const c = input[i++]
            if (c === '"') return result
            if (c !== '\\') { result += c; continue }
            const escape = input[i++]
            if (escape === 'U' || escape === 'u') { const code = input.slice(i, i + 4); if (!/^[\da-f]{4}$/i.test(code)) throw new Error('Invalid Unicode escape.'); result += String.fromCharCode(parseInt(code, 16)); i += 4 }
            else if (Object.hasOwn({ n: 1, r: 1, t: 1, '"': 1, '\\': 1 }, escape)) result += ({ n: '\n', r: '\r', t: '\t' })[escape] ?? escape
            else throw new Error(`Unsupported escape: \\${escape}`)
        }
        throw new Error('Unclosed string.')
    }
    const rows = [], names = new Set()
    while (true) {
        skip(); if (i === input.length) break
        const name = quoted(); skip()
        if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Invalid Android resource name: ${name}`)
        if (names.has(name)) throw new Error(`Duplicate string name: ${name}`)
        names.add(name)
        if (input[i++] !== '=') throw new Error('Expected = between key and value.')
        let value = quoted(); skip()
        if (input[i++] !== ';') throw new Error('Expected ; after each string.')
        value = translatePlaceholder(value, '@', 's').replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t').replaceAll("'", "\\'").replaceAll('"', '\\"').replace(/^([@?])/, '\\$1')
        rows.push(`  <string name="${name}">${xmlEscape(value)}</string>`)
    }
    return { text: `<resources>\n${rows.join('\n')}\n</resources>`, language: 'xml' }
}

// OGC WKB/WKT 2D geometry, including nested geometry collections. Reject extra dimensions
// and EWKB flags explicitly instead of silently discarding Z/M coordinates or SRIDs.
async function geometryConvert(input, _options, toWkt) {
    const wellknownModule = await import('wellknown')
    const wellknown = wellknownModule.default || wellknownModule
    const names = ['', 'Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', 'GeometryCollection']
    if (toWkt) {
        const hex = input.trim().replace(/^0x/i, '').replace(/\s/g, '')
        if (!hex || hex.length % 2 || !/^[\da-f]+$/i.test(hex)) throw new Error('Expected hexadecimal WKB bytes.')
        const bytes = Uint8Array.from(hex.match(/../g), byte => parseInt(byte, 16)), view = new DataView(bytes.buffer)
        let offset = 0, count = 0
        const need = length => { if (offset + length > view.byteLength) throw new Error('Truncated WKB geometry.') }
        const read = (depth = 0) => {
            if (depth > 100 || ++count > 100000) throw new Error('Geometry is too large or deeply nested.')
            need(5)
            const order = view.getUint8(offset++); if (order !== 0 && order !== 1) throw new Error('Invalid WKB byte order.')
            const little = order === 1
            const uint = () => { need(4); const v = view.getUint32(offset, little); offset += 4; if (v > 1000000) throw new Error('Geometry count exceeds limit.'); return v }
            const type = uint(); if (!names[type]) throw new Error('Only standard 2D OGC WKB is supported; EWKB/SRID/Z/M variants are not.')
            const point = () => { need(16); const p = [view.getFloat64(offset, little), view.getFloat64(offset + 8, little)]; offset += 16; if (p.some(v => !Number.isFinite(v))) throw new Error('Empty or non-finite points are not supported.'); return p }
            const points = () => { const length = uint(); if (!length) throw new Error('Empty geometries are not supported.'); return Array.from({ length }, point) }
            if (type === 1) return { type: names[type], coordinates: point() }
            if (type === 2) return { type: names[type], coordinates: points() }
            const length = uint()
            if (!length) throw new Error('Empty geometries are not supported.')
            if (type === 3) return { type: names[type], coordinates: Array.from({ length }, points) }
            const geometries = Array.from({ length }, () => read(depth + 1))
            if (type === 7) return { type: names[type], geometries }
            const expected = names[type - 3]
            if (geometries.some(geometry => geometry.type !== expected)) throw new Error('Invalid member type in WKB multi-geometry.')
            return { type: names[type], coordinates: geometries.map(geometry => geometry.coordinates) }
        }
        const geometry = read()
        if (offset !== view.byteLength) throw new Error('Unexpected bytes after WKB geometry.')
        return wellknown.stringify(geometry)
    }
    if (/\b(?:Z|M|ZM|SRID)\b/i.test(input) || /\bEMPTY\b/i.test(input)) throw new Error('Only nonempty 2D WKT without SRID is supported.')
    const geometry = wellknown.parse(input.trim())
    if (!geometry) throw new Error('Invalid WKT geometry.')
    const bytes = []
    const uint = value => { const view = new DataView(new ArrayBuffer(4)); view.setUint32(0, value, true); bytes.push(...new Uint8Array(view.buffer)) }
    const point = coordinates => {
        if (coordinates.length !== 2 || coordinates.some(v => !Number.isFinite(v))) throw new Error('Only finite 2D coordinates are supported.')
        const view = new DataView(new ArrayBuffer(16)); coordinates.forEach((v, i) => view.setFloat64(i * 8, v, true)); bytes.push(...new Uint8Array(view.buffer))
    }
    const points = coordinates => { uint(coordinates.length); coordinates.forEach(point) }
    const write = (geometry, depth = 0) => {
        if (depth > 100) throw new Error('Geometry nesting exceeds limit.')
        const type = names.indexOf(geometry.type); if (type < 1) throw new Error('Unsupported geometry type.')
        bytes.push(1); uint(type)
        if (type === 1) point(geometry.coordinates)
        else if (type === 2) points(geometry.coordinates)
        else if (type === 3) { uint(geometry.coordinates.length); geometry.coordinates.forEach(points) }
        else if (type === 7) { uint(geometry.geometries.length); geometry.geometries.forEach(child => write(child, depth + 1)) }
        else { uint(geometry.coordinates.length); geometry.coordinates.forEach(coordinates => write({ type: names[type - 3], coordinates }, depth + 1)) }
    }
    write(geometry)
    return bytes.map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase()
}

export const dataTools = [
    tool('json-format', 'Format JSON', 'JSON', 'Pretty-print JSON without rounding large numbers.', (s, o) => jsonTransform(s, o, 'format'), [indentOption]),
    tool('json-minify', 'Minify JSON', 'JSON', 'Remove insignificant JSON whitespace without rounding numbers.', (s, o) => jsonTransform(s, o, 'minify')),
    tool('json-validate', 'Validate JSON', 'JSON', 'Check strict JSON syntax.', (s, o) => jsonTransform(s, o, 'validate')),
    tool('json-sort-keys', 'Sort JSON keys', 'JSON', 'Recursively sort object keys; preserve array order and numeric precision.', (s, o) => jsonTransform(s, o, 'sort'), [indentOption]),
    tool('jsonpath', 'Query JSON with JSONPath', 'JSON', 'Extract properties, indexes, wildcards and slices. Executable filters are disabled.', jsonPath, [textOption('path', 'JSONPath', '$'), indentOption]),
    tool('ndjson-to-json', 'NDJSON to JSON array', 'JSON', 'Read one JSON value per nonblank line.', (s, o) => ndjson(s, o, false), [indentOption]),
    tool('json-to-ndjson', 'JSON array to NDJSON', 'JSON', 'Write each array item on a separate line.', (s, o) => ndjson(s, o, true)),
    tool('yaml-to-json', 'YAML to JSON', 'Convert', 'Convert YAML while retaining numeric precision; reject cycles and non-string map keys.', (s, o) => yamlConvert(s, o, true), [indentOption]),
    tool('json-to-yaml', 'JSON to YAML', 'Convert', 'Convert JSON values to YAML without rounding numbers.', (s, o) => yamlConvert(s, o, false), [indentOption]),
    ...[['csv', ','], ['tsv', '\t']].flatMap(([name, delimiter]) => [
        tool(`${name}-to-json`, `${name.toUpperCase()} to JSON`, 'Convert', 'Parse quoted fields; values remain strings.', (s, o) => delimitedConvert(s, o, delimiter, true), [...csvOptions, indentOption]),
        tool(`json-to-${name}`, `JSON to ${name.toUpperCase()}`, 'Convert', 'Convert an array of records or rows to delimited text.', (s, o) => delimitedConvert(s, o, delimiter, false), [checkOption('header', 'Include column names', true), checkOption('quoteAll', 'Quote every field'), selectOption('newline', 'Line endings', 'lf', ['lf', 'crlf'])]),
        tool(`${name}-to-markdown`, `${name.toUpperCase()} to Markdown table`, 'Convert', 'Create a Markdown table with escaped cells.', (s, o) => delimitedMarkdown(s, o, delimiter), csvOptions),
    ]),
    tool('url-parse', 'Parse URL', 'Inspect', 'Inspect URL components and repeated query parameters.', urlParse),
    tool('query-to-json', 'Query string to JSON', 'Convert', 'Repeated parameters become arrays; empty values are preserved.', (s, o) => queryConvert(s, o, true)),
    tool('json-to-query', 'JSON to query string', 'Convert', 'Array values produce repeated URL-encoded parameters.', (s, o) => queryConvert(s, o, false)),
    tool('number-base', 'Convert integer base', 'Convert', 'Convert integers exactly between bases 2 through 36.', convertBase, [numberOption('from', 'Input base', 10), numberOption('to', 'Output base', 16)]),
    tool('unix-time', 'Convert date / Unix timestamp', 'Date', 'Inspect an ISO date or timestamp in an explicit time zone.', timeConvert, [selectOption('unit', 'Numeric input unit', 'seconds', ['seconds', 'milliseconds']), textOption('timezone', 'Display time zone', 'UTC')]),
    tool('color-convert', 'Convert color / contrast', 'Convert', 'Convert hex, RGB, HSL and HSV; suggest black or white text by contrast.', colorConvert, [selectOption('format', 'Output format', 'all', ['all', 'hex', 'rgb', 'hsl', 'hsv'])]),
    tool('sql-format', 'Format SQL', 'Format', 'Format SQL using the selected dialect.', sqlFormat, [selectOption('dialect', 'Dialect', 'sql', ['sql', 'postgresql', 'mysql', 'mariadb', 'sqlite', 'bigquery', 'clickhouse', 'transactsql', 'snowflake', 'redshift', 'plsql', 'spark', 'trino']), selectOption('keywordCase', 'Keyword case', 'preserve', ['preserve', 'upper', 'lower']), indentOption]),
    tool('sql-minify', 'Minify SQL', 'Format', 'Collapse whitespace and ordinary comments while retaining strings and optimizer hints.', sqlMinify, [selectOption('dialect', 'Dialect', 'sql', ['sql', 'postgresql', 'mysql', 'mariadb', 'sqlite', 'bigquery', 'clickhouse', 'transactsql', 'snowflake'])]),
    tool('xml-format', 'Format XML', 'Format', 'Indent element-only XML; preserve mixed content and xml:space.', (s, o) => xmlTransform(s, o, false), [indentOption]),
    tool('xml-minify', 'Compact XML', 'Format', 'Serialize XML and optionally remove comments; retain all text whitespace.', (s, o) => xmlTransform(s, o, true), [checkOption('removeComments', 'Remove comments', true)]),
    tool('html-format', 'Format HTML', 'Format', 'Format HTML with Prettier.', s => prettierFormat(s, 'html')),
    tool('html-minify', 'Minify HTML', 'Format', 'Collapse ordinary whitespace; preserve preformatted text and script/style bodies.', htmlMinify, [checkOption('removeComments', 'Remove comments', true)]),
    tool('javascript-format', 'Format JavaScript / JSX', 'Format', 'Format JavaScript or JSX with Prettier using two-space indentation.', s => prettierFormat(s, 'babel')),
    tool('typescript-format', 'Format TypeScript / TSX', 'Format', 'Format TypeScript or TSX with Prettier using two-space indentation.', s => prettierFormat(s, 'typescript')),
    tool('markdown-format', 'Format Markdown', 'Format', 'Format Markdown with Prettier.', s => prettierFormat(s, 'markdown')),
    tool('yaml-format', 'Format YAML', 'Format', 'Format YAML with Prettier using two-space indentation.', s => prettierFormat(s, 'yaml')),
    ...['css', 'scss', 'less'].flatMap(syntax => [
        tool(`${syntax}-format`, `Format ${syntax.toUpperCase()}`, 'Format', 'Format stylesheets with Prettier.', s => prettierFormat(s, syntax)),
        tool(`${syntax}-minify`, `Minify ${syntax.toUpperCase()}`, 'Format', 'Compact stylesheet whitespace while preserving expressions and selector semantics.', (s, o) => cssMinify(s, o, syntax)),
    ]),
    tool('javascript-minify', 'Minify JavaScript', 'Format', 'Parse and compact JavaScript without renaming identifiers or executing it.', jsMinify, [checkOption('module', 'Input is an ES module')]),
    tool('html-to-jsx', 'HTML to JSX', 'Convert', 'Convert attributes, inline style objects, comments and JSX-sensitive text.', (s, o) => htmlToJsx(s, o)),
    tool('svg-to-jsx', 'SVG to JSX', 'Convert', 'Convert SVG attributes to JSX.', (s, o) => htmlToJsx(s, o, true)),
    tool('svg-to-css', 'SVG to CSS data URL', 'Convert', 'Encode an SVG as a CSS background image.', svgToCss),
    tool('js-literal-to-json', 'JavaScript literal to JSON', 'Convert', 'Parse object/array literals without evaluating code.', async s => jsonResult(await stringifyJson(await jsLiteral(s)))),
    tool('js-literal-to-php', 'JavaScript literal to PHP array', 'Convert', 'Convert literal data to PHP array syntax without executing JavaScript.', async s => ({ text: phpLiteral(await jsLiteral(s)), language: 'php' })),
    tool('json-to-php', 'JSON to PHP array', 'Convert', 'Render JSON as PHP array syntax; preserve numeric spelling.', async s => ({ text: phpLiteral(await parseJson(s)), language: 'php' })),
    tool('android-to-ios', 'Android strings to iOS strings', 'Convert', 'Convert simple string resources and string placeholders; reject plurals and styled strings.', androidToIos),
    tool('ios-to-android', 'iOS strings to Android strings', 'Convert', 'Convert quoted .strings entries to Android XML resources.', iosToAndroid),
    tool('wkb-to-wkt', 'WKB hex to WKT', 'Convert', 'Decode standard OGC 2D geometries. EWKB, SRID, Z and M are unsupported.', (s, o) => geometryConvert(s, o, true)),
    tool('wkt-to-wkb', 'WKT to WKB hex', 'Convert', 'Encode nonempty standard 2D geometries as little-endian WKB.', (s, o) => geometryConvert(s, o, false)),
]
