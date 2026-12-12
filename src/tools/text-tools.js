// Text utilities run in the tools worker. Keep browser/Node globals and side effects
// out of module initialization so importing the catalogue stays inexpensive.
const select = (key, label, values, defaultValue = values[0]) => ({
    key, label, type: "select", default: defaultValue,
    choices: values.map(value => ({ value, label: value })),
})
const field = (key, label, defaultValue, type = "text") => ({ key, label, type, default: defaultValue })
const countOption = field("count", "Number to generate (1–1000)", 1, "number")

function tool(id, name, category, description, run, options = []) {
    return {
        id, name, category, description, options,
        run(input, supplied = {}) {
            const values = Object.fromEntries(options.map(option => [option.key, option.default]))
            return run(String(input ?? ""), { ...values, ...supplied })
        },
    }
}

function integer(value, name, min, max) {
    if (String(value).trim() === "" || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) {
        throw new Error(`${name} must be an integer from ${min} to ${max}.`)
    }
    return Number(value)
}

function assertUnicode(text) {
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = text.charCodeAt(++i)
            if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error("Input contains an unpaired Unicode surrogate.")
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            throw new Error("Input contains an unpaired Unicode surrogate.")
        }
    }
    return text
}

const graphemes = text => Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), item => item.segment)
const words = text => text
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
const capitalize = text => {
    const chars = Array.from(text)
    return (chars.shift() ?? "").toUpperCase() + chars.join("").toLowerCase()
}

// Keep the original final newline and line-ending style when rearranging lines.
function lineParts(text) {
    const ending = text.match(/\r\n|\r|\n/)?.[0] ?? "\n"
    const final = /(?:\r\n|\r|\n)$/.test(text)
    const lines = text.split(/\r\n|\r|\n/)
    if (final) lines.pop()
    return { lines, ending, final }
}

function mapLines(text, transform) {
    const { lines, ending, final } = lineParts(text)
    return transform(lines).join(ending) + (final ? ending : "")
}

function randomIndex(size) {
    if (size <= 0 || size > 0x100000000) throw new Error("Invalid random range.")
    const values = new Uint32Array(1)
    const limit = Math.floor(0x100000000 / size) * size
    do { globalThis.crypto.getRandomValues(values) } while (values[0] >= limit)
    return values[0] % size
}

function shuffle(values) {
    const result = [...values]
    for (let i = result.length - 1; i > 0; i--) {
        const j = randomIndex(i + 1)
        ;[result[i], result[j]] = [result[j], result[i]]
    }
    return result
}

function bytesBase64(bytes) {
    let binary = ""
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(binary)
}

function base64Encode(text, urlSafe = false) {
    const encoded = bytesBase64(new TextEncoder().encode(assertUnicode(text)))
    return urlSafe ? encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : encoded
}

function base64Decode(text, urlSafe = false) {
    let encoded = text.replace(/[\t\r\n ]/g, "")
    const valid = urlSafe ? /^[A-Za-z0-9_-]*={0,2}$/ : /^[A-Za-z0-9+/]*={0,2}$/
    if (!valid.test(encoded) || encoded.length % 4 === 1 || (encoded.includes("=") && encoded.length % 4 !== 0)) {
        throw new Error("Invalid Base64 input or padding.")
    }
    if (urlSafe) encoded = encoded.replace(/-/g, "+").replace(/_/g, "/")
    const unpadded = encoded.replace(/=+$/, "")
    let decoded
    try { decoded = atob(encoded) } catch { throw new Error("Invalid Base64 input or padding.") }
    const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0))
    if (bytesBase64(bytes).replace(/=+$/, "") !== unpadded) throw new Error("Invalid Base64 padding bits.")
    try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) } catch {
        throw new Error("Decoded bytes are not valid UTF-8 text. Use the image tool for image data.")
    }
}

function escapeSlashes(text) {
    return JSON.stringify(text).slice(1, -1).replace(/'/g, "\\'")
}

function unescapeText(text, unicodeOnly = false) {
    const short = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", "\\": "\\", "\"": "\"", "'": "'", "/": "/" }
    let output = ""
    for (let i = 0; i < text.length; i++) {
        if (text[i] !== "\\" || (unicodeOnly && text[i + 1] !== "u")) {
            output += text[i]
            continue
        }
        const marker = text[++i]
        if (marker === undefined) throw new Error("Trailing backslash has no escaped character.")
        if (marker === "u" && text[i + 1] === "{") {
            const close = text.indexOf("}", i + 2)
            const hex = text.slice(i + 2, close)
            if (close < 0 || !/^[\da-f]{1,6}$/i.test(hex) || parseInt(hex, 16) > 0x10ffff) throw new Error("Invalid Unicode code point escape.")
            output += String.fromCodePoint(parseInt(hex, 16))
            i = close
        } else if (marker === "u" || marker === "x") {
            const length = marker === "u" ? 4 : 2
            const hex = text.slice(i + 1, i + 1 + length)
            if (!new RegExp(`^[\\da-f]{${length}}$`, "i").test(hex)) throw new Error(`Invalid \\${marker} escape.`)
            output += String.fromCharCode(parseInt(hex, 16))
            i += length
        } else if (Object.hasOwn(short, marker)) {
            if (marker === "0" && /\d/.test(text[i + 1] ?? "")) throw new Error("Octal escapes are not supported.")
            output += short[marker]
        } else {
            throw new Error(`Unsupported escape: \\${marker}`)
        }
    }
    return assertUnicode(output)
}

function hexBytes(text) {
    const hex = text.replace(/\s/g, "").replace(/^0x/i, "")
    if (!/^(?:[\da-f]{2})*$/i.test(hex)) throw new Error("Enter complete hexadecimal byte pairs, optionally separated by spaces.")
    return Uint8Array.from(hex.match(/../g) ?? [], pair => parseInt(pair, 16))
}

const escapeHTML = text => text.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char])
const jsonResult = value => ({ text: JSON.stringify(value, null, 2), language: "json" })

function gcd(a, b) {
    a = a < 0n ? -a : a
    b = b < 0n ? -b : b
    while (b) [a, b] = [b, a % b]
    return a
}

function rational(text) {
    const parts = text.split("/")
    if (parts.length > 2) throw new Error(`Invalid number: ${text}`)
    if (parts.length === 2) {
        const [a, b] = parts.map(rational)
        if (b[0] === 0n) throw new Error("Cannot divide by zero.")
        const numerator = a[0] * b[1]
        const denominator = a[1] * b[0]
        return denominator < 0n ? [-numerator, -denominator] : [numerator, denominator]
    }
    const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(text)
    if (!match) throw new Error(`Invalid number: ${text}`)
    const fraction = match[3] ?? match[4] ?? ""
    const exponent = integer(match[5] ?? 0, "Exponent", -10000, 10000)
    const scale = fraction.length - exponent
    if (Math.abs(scale) > 10000) throw new Error("Numbers support at most 10,000 decimal places.")
    let numerator = BigInt((match[2] ?? "0") + fraction) * (match[1] === "-" ? -1n : 1n)
    if (scale < 0) numerator *= 10n ** BigInt(-scale)
    return [numerator, scale > 0 ? 10n ** BigInt(scale) : 1n]
}

function formatRational(numerator, denominator) {
    const divisor = gcd(numerator, denominator)
    numerator /= divisor
    denominator /= divisor
    let remaining = denominator
    let twos = 0, fives = 0
    while (remaining % 2n === 0n) { remaining /= 2n; twos++ }
    while (remaining % 5n === 0n) { remaining /= 5n; fives++ }
    if (remaining !== 1n) return `${numerator}/${denominator}`
    const scale = Math.max(twos, fives)
    if (!scale) return String(numerator)
    const negative = numerator < 0n
    const digits = String((negative ? -numerator : numerator) * (10n ** BigInt(scale) / denominator)).padStart(scale + 1, "0")
    return (negative ? "-" : "") + digits.slice(0, -scale) + "." + digits.slice(-scale)
}

function sumNumbers(text) {
    const tokens = text.replace(/\/\/[^\r\n]*/g, "").trim().split(/[\s,;]+/).filter(Boolean)
    if (!tokens.length) throw new Error("Enter numbers separated by spaces, commas, or newlines.")
    let numerator = 0n, denominator = 1n
    for (const token of tokens) {
        const [a, b] = rational(token)
        numerator = numerator * b + a * denominator
        denominator *= b
        const divisor = gcd(numerator, denominator)
        numerator /= divisor
        denominator /= divisor
    }
    return formatRational(numerator, denominator)
}

function inspectUUID(value, uuid) {
    const text = value.trim().toLowerCase()
    if (!uuid.validate(text)) throw new Error("Invalid UUID.")
    const version = uuid.version(text)
    const compact = text.replace(/-/g, "")
    const info = { uuid: text, version, variant: text === uuid.NIL || text === uuid.MAX ? "Special value" : "RFC 9562", bytes: Array.from(uuid.parse(text)) }
    if (version === 1 || version === 6) {
        const timestamp = version === 1
            ? BigInt("0x" + compact.slice(13, 16) + compact.slice(8, 12) + compact.slice(0, 8))
            : BigInt("0x" + compact.slice(0, 12) + compact.slice(13, 16))
        const unixTicks = timestamp - 122192928000000000n
        info.timestamp100ns = String(timestamp)
        info.unixMilliseconds = String(unixTicks / 10000n)
        info.dateUTC = new Date(Number(unixTicks / 10000n)).toISOString()
        info.node = compact.slice(20)
        info.clockSequence = parseInt(compact.slice(16, 20), 16) & 0x3fff
    } else if (version === 7) {
        const milliseconds = parseInt(compact.slice(0, 12), 16)
        info.unixMilliseconds = String(milliseconds)
        info.dateUTC = new Date(milliseconds).toISOString()
    }
    return jsonResult(info)
}

const LOREM = "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua Ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur Excepteur sint occaecat cupidatat non proident sunt in culpa qui officia deserunt mollit anim id est laborum".split(" ")

const caseTools = [
    ["uppercase", "Uppercase", text => text.toUpperCase()],
    ["lowercase", "Lowercase", text => text.toLowerCase()],
    ["camel-case", "Camel Case", text => words(text).map((word, index) => index ? capitalize(word) : word.toLowerCase()).join("")],
    ["pascal-case", "Pascal Case", text => words(text).map(capitalize).join("")],
    ["snake-case", "Snake Case", text => words(text).map(word => word.toLowerCase()).join("_")],
    ["constant-case", "CONSTANT_CASE", text => words(text).map(word => word.toUpperCase()).join("_")],
    ["kebab-case", "Kebab Case", text => words(text).map(word => word.toLowerCase()).join("-")],
    ["start-case", "Start Case", text => words(text).map(capitalize).join(" ")],
    ["title-case", "Title Case", text => text.toLowerCase().replace(/\p{L}[\p{L}\p{M}\p{N}'’]*/gu, word => word[0].toUpperCase() + word.slice(1))],
    ["sentence-case", "Sentence Case", text => text.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, prefix, letter) => prefix + letter.toUpperCase())],
    ["sponge-case", "Sponge Case", text => Array.from(text, char => randomIndex(2) ? char.toUpperCase() : char.toLowerCase()).join("")],
    ["toggle-camel-hyphen", "Toggle Camel / Hyphen Case", text => text.includes("-") ? words(text).map((word, i) => i ? capitalize(word) : word.toLowerCase()).join("") : words(text).map(word => word.toLowerCase()).join("-")],
].map(([id, name, run]) => tool(id, name, "Text", `Convert text to ${name.toLowerCase()}.`, run))

const hashTools = [
    ["md5", "MD5", "MD5"], ["sha1", "SHA-1", "SHA1"], ["sha256", "SHA-256", "SHA256"],
    ["sha384", "SHA-384", "SHA384"], ["sha512", "SHA-512", "SHA512"], ["keccak256", "Keccak-256", "SHA3"],
].map(([id, name, method]) => tool(`hash-${id}`, `${name} Hash`, "Hashes", `Hash UTF-8 text using ${name}.`, async (text, options) => {
    assertUnicode(text)
    const { default: crypto } = await import("crypto-js")
    const hash = method === "SHA3" ? crypto.SHA3(text, { outputLength: 256 }) : crypto[method](text)
    return hash.toString(options.encoding === "Base64" ? crypto.enc.Base64 : crypto.enc.Hex)
}, [select("encoding", "Output encoding", ["Hex", "Base64"])]))

export const textTools = [
    ...caseTools,
    tool("trim", "Trim Whitespace", "Text", "Remove whitespace at both ends.", text => text.trim()),
    tool("trim-start", "Trim Leading Whitespace", "Text", "Remove whitespace at the start.", text => text.trimStart()),
    tool("trim-end", "Trim Trailing Whitespace", "Text", "Remove whitespace at the end.", text => text.trimEnd()),
    tool("trim-lines", "Trim Each Line", "Text", "Remove leading and trailing spaces from each line.", text => mapLines(text, lines => lines.map(line => line.trim()))),
    tool("remove-empty-lines", "Remove Empty Lines", "Text", "Remove blank lines, including lines containing only spaces.", text => mapLines(text, lines => lines.filter(line => line.trim()))),
    tool("deburr", "Remove Accents", "Text", "Remove combining accents and normalize common Latin letters.", text => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[ÆæŒœØøŁłĐđÐðÞþß]/g, char => ({ Æ: "AE", æ: "ae", Œ: "OE", œ: "oe", Ø: "O", ø: "o", Ł: "L", ł: "l", Đ: "D", đ: "d", Ð: "D", ð: "d", Þ: "Th", þ: "th", ß: "ss" })[char])),
    tool("normalize-quotes", "Replace Smart Quotes", "Text", "Replace curly quotation marks with straight quotes.", text => text.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"')),
    tool("reverse-text", "Reverse Text", "Text", "Reverse visible characters while keeping emoji and combining marks together.", text => graphemes(text).reverse().join("")),
    tool("shuffle-characters", "Shuffle Characters", "Text", "Shuffle visible characters while preserving grapheme clusters.", text => shuffle(graphemes(text)).join("")),
    tool("sort-lines", "Sort Lines", "Text", "Sort lines alphabetically, preserving the final newline.", (text, options) => mapLines(text, lines => {
        const sorted = [...lines].sort((a, b) => options.caseSensitive ? (a < b ? -1 : a > b ? 1 : 0) : a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0)
        return options.descending ? sorted.reverse() : sorted
    }), [field("caseSensitive", "Case sensitive", true, "checkbox"), field("descending", "Descending", false, "checkbox")]),
    tool("natural-sort-lines", "Natural Sort Lines", "Text", "Sort numbered lines naturally, so item2 precedes item10.", (text, options) => mapLines(text, lines => {
        const result = [...lines].sort(new Intl.Collator("en", { numeric: true, sensitivity: options.caseSensitive ? "variant" : "base" }).compare)
        return options.descending ? result.reverse() : result
    }), [field("caseSensitive", "Case sensitive", true, "checkbox"), field("descending", "Descending", false, "checkbox")]),
    tool("deduplicate-lines", "Remove Duplicate Lines", "Text", "Keep the first occurrence of each line.", (text, options) => mapLines(text, lines => {
        const seen = new Set()
        return lines.filter(line => {
            const key = options.caseSensitive ? line : line.toLowerCase()
            if (seen.has(key)) return false
            seen.add(key)
            return true
        })
    }), [field("caseSensitive", "Case sensitive", true, "checkbox")]),
    tool("reverse-lines", "Reverse Lines", "Text", "Reverse line order.", text => mapLines(text, lines => lines.reverse())),
    tool("shuffle-lines", "Shuffle Lines", "Text", "Randomize line order.", text => mapLines(text, shuffle)),
    tool("join-lines", "Join Lines", "Text", "Join lines using a chosen separator.", (text, options) => lineParts(text).lines.join(options.separator), [field("separator", "Separator (empty, comma, space, …)", ", ")]),
    tool("collapse-lines", "Collapse Lines", "Text", "Remove all line breaks without adding a separator.", text => text.replace(/\r\n|\r|\n/g, "")),
    tool("markdown-quote", "Markdown Quote", "Text", "Prefix each line with a Markdown quote marker.", text => ({ text: mapLines(text, lines => lines.map(line => "> " + line)), language: "markdown" })),
    tool("list-to-html", "List to HTML List", "Text", "Convert newline- or comma-separated items into an escaped HTML list.", (text, options) => {
        const items = options.separator === "Lines" ? lineParts(text).lines : text.split(",").map(item => item.trim())
        const tag = options.ordered ? "ol" : "ul"
        return { text: `<${tag}>\n${items.map(item => `  <li>${escapeHTML(item)}</li>`).join("\n")}\n</${tag}>`, language: "html" }
    }, [select("separator", "Input separator", ["Lines", "Commas"]), field("ordered", "Numbered list", false, "checkbox")]),
    tool("count-characters", "Count Characters", "Text", "Count visible characters, combining marks and emoji as single graphemes.", text => String(graphemes(text).length)),
    tool("count-words", "Count Words", "Text", "Count words using Unicode word boundaries.", text => String(Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)).filter(item => item.isWordLike).length)),
    tool("count-lines", "Count Lines", "Text", "Count logical lines; a trailing newline does not add a line.", text => String(text === "" ? 0 : lineParts(text).lines.length)),
    tool("count-bytes", "Calculate UTF-8 Size", "Text", "Count the UTF-8 encoded bytes.", text => String(new TextEncoder().encode(assertUnicode(text)).length)),
    tool("string-statistics", "String Statistics", "Text", "Inspect grapheme, code point, code unit, word, line and UTF-8 byte counts.", text => jsonResult({
        characters: graphemes(text).length, codePoints: Array.from(text).length, utf16CodeUnits: text.length,
        utf8Bytes: new TextEncoder().encode(assertUnicode(text)).length,
        words: Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)).filter(item => item.isWordLike).length,
        lines: text === "" ? 0 : lineParts(text).lines.length,
    })),
    tool("base64-encode", "Base64 Encode", "Encoding", "Encode UTF-8 text as Base64.", text => base64Encode(text)),
    tool("base64-decode", "Base64 Decode", "Encoding", "Decode Base64 into UTF-8 text, checking malformed input.", text => base64Decode(text)),
    tool("base64url-encode", "Base64 URL-safe Encode", "Encoding", "Encode UTF-8 using the URL-safe alphabet without padding.", text => base64Encode(text, true)),
    tool("base64url-decode", "Base64 URL-safe Decode", "Encoding", "Decode padded or unpadded URL-safe Base64 into UTF-8.", text => base64Decode(text, true)),
    tool("url-encode", "URL Component Encode", "Encoding", "Percent-encode a URL component such as a query value.", text => encodeURIComponent(assertUnicode(text))),
    tool("url-decode", "URL Component Decode", "Encoding", "Decode percent escapes in a URL component.", (text, options) => {
        try { return decodeURIComponent(options.plusAsSpace ? text.replace(/\+/g, " ") : text) } catch { throw new Error("Invalid URL percent encoding or UTF-8.") }
    }, [field("plusAsSpace", "Treat + as a space (form/query encoding)", false, "checkbox")]),
    tool("url-encode-full", "URL Encode All Characters", "Encoding", "Percent-encode every UTF-8 byte, including ASCII letters.", text => Array.from(new TextEncoder().encode(assertUnicode(text)), value => "%" + value.toString(16).toUpperCase().padStart(2, "0")).join("")),
    tool("uri-encode", "Encode Complete URL", "Encoding", "Encode a URL while retaining separators such as : / ? and &.", text => encodeURI(assertUnicode(text))),
    tool("uri-decode", "Decode Complete URL", "Encoding", "Decode a URL while preserving escaped URL separators.", text => {
        try { return decodeURI(text) } catch { throw new Error("Invalid URL percent encoding or UTF-8.") }
    }),
    tool("html-encode", "HTML Entity Encode", "Encoding", "Escape characters for safe HTML text.", async text => {
        const module = await import("he")
        const he = module.default ?? module
        return he.encode(assertUnicode(text), { useNamedReferences: true })
    }),
    tool("html-encode-all", "HTML Encode All Characters", "Encoding", "Encode every Unicode code point as a numeric HTML entity.", text => Array.from(assertUnicode(text), char => `&#x${char.codePointAt(0).toString(16).toUpperCase()};`).join("")),
    tool("html-decode", "HTML Entity Decode", "Encoding", "Decode named and numeric HTML entities.", async text => {
        const module = await import("he")
        const he = module.default ?? module
        return he.decode(text)
    }),
    tool("backslash-escape", "Backslash Escape", "Encoding", "Escape quotes, backslashes and control characters, without surrounding quotes.", escapeSlashes),
    tool("backslash-unescape", "Backslash Unescape", "Encoding", "Decode JavaScript-style backslash escapes without executing code.", text => unescapeText(text)),
    tool("unicode-escape", "Unicode Escape", "Encoding", "Encode every UTF-16 code unit as a \\uXXXX escape.", text => {
        assertUnicode(text)
        return text.split("").map(char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0")).join("")
    }),
    tool("unicode-unescape", "Unicode Unescape", "Encoding", "Decode \\uXXXX and \\u{codepoint} sequences.", text => unescapeText(text, true)),
    tool("ascii-to-hex", "ASCII to Hex", "Encoding", "Convert ASCII text to hexadecimal bytes; reject non-ASCII input.", (text, options) => {
        if (/[^\x00-\x7f]/.test(text)) throw new Error("Input is not ASCII. Use UTF-8 to Hex for Unicode text.")
        return Array.from(text, char => char.charCodeAt(0).toString(16).padStart(2, "0")).join(options.separator)
    }, [field("separator", "Byte separator", " ")]),
    tool("hex-to-ascii", "Hex to ASCII", "Encoding", "Convert hexadecimal bytes to ASCII; reject bytes above 7F.", text => {
        const bytes = hexBytes(text)
        if (bytes.some(byte => byte > 0x7f)) throw new Error("Input contains non-ASCII bytes. Use Hex to UTF-8 for Unicode text.")
        return Array.from(bytes, byte => String.fromCharCode(byte)).join("")
    }),
    tool("utf8-to-hex", "UTF-8 to Hex", "Encoding", "Convert Unicode text to UTF-8 hexadecimal bytes.", (text, options) => Array.from(new TextEncoder().encode(assertUnicode(text)), byte => byte.toString(16).padStart(2, "0")).join(options.separator), [field("separator", "Byte separator", " ")]),
    tool("hex-to-utf8", "Hex to UTF-8", "Encoding", "Decode hexadecimal bytes as strict UTF-8.", text => {
        try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(hexBytes(text)) } catch (error) {
            if (error instanceof TypeError) throw new Error("Bytes are not valid UTF-8.")
            throw error
        }
    }),
    tool("decimal-to-ascii", "Decimal Bytes to ASCII", "Encoding", "Convert space- or comma-separated decimal ASCII codes.", text => {
        if (!text.trim()) return ""
        return text.trim().split(/[\s,]+/).map(value => {
            if (!/^\d+$/.test(value)) throw new Error("ASCII codes must be decimal integers.")
            return String.fromCharCode(integer(value, "ASCII code", 0, 127))
        }).join("")
    }),
    tool("rot13", "ROT13", "Encoding", "Rotate Latin letters by 13 positions.", text => text.replace(/[a-z]/gi, char => String.fromCharCode(char.charCodeAt(0) + (char.toLowerCase() <= "m" ? 13 : -13)))),
    tool("defang", "Defang URLs / Indicators", "Encoding", "Make URLs, domains, IPs and email addresses less clickable.", text => text.replace(/(?<!\[)\.(?!\])/g, "[.]").replace(/(?<!\[)@(?!\])/g, "[@]").replace(/\bhttps(?=:)/gi, "hxxps").replace(/\bhttp(?=:)/gi, "hxxp")),
    tool("refang", "Refang URLs / Indicators", "Encoding", "Restore defanged URLs, domains, IPs and email addresses.", text => text.replace(/\[\.\]/g, ".").replace(/\[@\]/g, "@").replace(/\b(hxxps)(?=:)/gi, "https").replace(/\b(hxxp)(?=:)/gi, "http")),
    ...hashTools,
    tool("lorem-ipsum", "Lorem Ipsum Generator", "Generators", "Generate placeholder words, sentences or paragraphs.", (_, options) => {
        const count = integer(options.count, "Count", 1, 10000)
        if (options.unit === "Words") return Array.from({ length: count }, (__, i) => LOREM[i % LOREM.length]).join(" ")
        const sentence = offset => capitalize(Array.from({ length: 12 }, (__, i) => LOREM[(offset + i) % LOREM.length]).join(" ")) + "."
        if (options.unit === "Sentences") return Array.from({ length: count }, (__, i) => sentence(i * 12)).join(" ")
        if (options.unit !== "Paragraphs") throw new Error("Choose words, sentences or paragraphs.")
        return Array.from({ length: count }, (__, i) => Array.from({ length: 5 }, (___, j) => sentence((i * 5 + j) * 12)).join(" ")).join("\n\n")
    }, [select("unit", "Generate", ["Paragraphs", "Sentences", "Words"]), field("count", "Count (1–10000)", 3, "number")]),
    tool("uuid-generate", "UUID Generator", "Generators", "Generate UUID v1, v3, v4, v5, v6 or v7; v3/v5 use the input as the name.", async (text, options) => {
        const count = integer(options.count, "Count", 1, 1000)
        const uuid = await import("uuid")
        const version = String(options.version)
        if (!["1", "3", "4", "5", "6", "7"].includes(version)) throw new Error("Unsupported UUID version.")
        let namespace = options.namespace
        if (namespace === "DNS") namespace = uuid.v5.DNS
        if (namespace === "URL") namespace = uuid.v5.URL
        if ((version === "3" || version === "5") && !uuid.validate(namespace)) throw new Error("Namespace must be DNS, URL, or a valid UUID.")
        return Array.from({ length: count }, () => version === "3" || version === "5" ? uuid[`v${version}`](text, namespace) : uuid[`v${version}`]()).join("\n")
    }, [select("version", "UUID version", ["4", "7", "1", "6", "3", "5"]), field("namespace", "Namespace for v3/v5 (DNS, URL or UUID)", "DNS"), countOption]),
    tool("uuid-inspect", "UUID Inspector", "Generators", "Validate a UUID and show its version, bytes and embedded timestamp when available.", async text => inspectUUID(text, await import("uuid"))),
    tool("ulid-generate", "ULID Generator", "Generators", "Generate sortable, timestamped ULIDs using secure randomness.", async (_, options) => {
        const count = integer(options.count, "Count", 1, 1000)
        const { monotonicFactory } = await import("ulid")
        const generate = monotonicFactory()
        return Array.from({ length: count }, () => generate()).join("\n")
    }, [countOption]),
    tool("ulid-inspect", "ULID Inspector", "Generators", "Validate and decode a ULID timestamp.", async text => {
        const { decodeTime, isValid } = await import("ulid")
        const value = text.trim().toUpperCase()
        if (!isValid(value) || !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value)) throw new Error("Invalid ULID.")
        const milliseconds = decodeTime(value)
        return jsonResult({ ulid: value, unixMilliseconds: String(milliseconds), dateUTC: new Date(milliseconds).toISOString(), randomness: value.slice(10) })
    }),
    tool("nanoid-generate", "Nano ID Generator", "Generators", "Generate secure, URL-friendly Nano IDs.", async (_, options) => {
        const length = integer(options.length, "Length", 1, 10000)
        const count = integer(options.count, "Count", 1, 1000)
        const { nanoid } = await import("nanoid")
        return Array.from({ length: count }, () => nanoid(length)).join("\n")
    }, [field("length", "ID length (1–10000)", 21, "number"), countOption]),
    tool("nanoid-inspect", "Nano ID Inspector", "Generators", "Inspect an opaque Nano ID; Nano IDs do not contain timestamps.", text => {
        const value = text.trim()
        if (!/^[\w-]+$/.test(value)) throw new Error("Enter a Nano ID using the default URL-safe alphabet (A–Z, a–z, 0–9, _ and -).")
        return jsonResult({ nanoid: value, length: value.length, alphabet: "Default URL-safe alphabet", timestamp: null, note: "Nano IDs are random identifiers; their length and characters cannot prove how they were generated." })
    }),
    tool("objectid-generate", "MongoDB ObjectID Generator", "Generators", "Generate ObjectIDs with a timestamp, process random value and counter.", (_, options) => {
        const count = integer(options.count, "Count", 1, 1000)
        const bytes = new Uint8Array(8)
        globalThis.crypto.getRandomValues(bytes)
        const random = Array.from(bytes.subarray(0, 5), byte => byte.toString(16).padStart(2, "0")).join("")
        let counter = (bytes[5] << 16) | (bytes[6] << 8) | bytes[7]
        const seconds = Math.floor(Date.now() / 1000)
        if (seconds < 0 || seconds > 0xffffffff) throw new Error("Current date is outside the ObjectID timestamp range.")
        return Array.from({ length: count }, () => seconds.toString(16).padStart(8, "0") + random + ((counter++) & 0xffffff).toString(16).padStart(6, "0")).join("\n")
    }, [countOption]),
    tool("objectid-inspect", "MongoDB ObjectID Inspector", "Generators", "Decode the timestamp and byte fields of a 24-digit ObjectID.", text => {
        const value = text.trim().toLowerCase()
        if (!/^[\da-f]{24}$/.test(value)) throw new Error("An ObjectID must contain exactly 24 hexadecimal digits.")
        const seconds = parseInt(value.slice(0, 8), 16)
        return jsonResult({ objectId: value, unixSeconds: String(seconds), dateUTC: new Date(seconds * 1000).toISOString(), processRandom: value.slice(8, 18), counter: parseInt(value.slice(18), 16) })
    }),
    tool("random-string", "Secure Random String", "Generators", "Generate random text from a custom alphabet using unbiased secure randomness.", (_, options) => {
        const length = integer(options.length, "Length", 1, 10000)
        const count = integer(options.count, "Count", 1, 1000)
        const alphabet = Array.from(new Set(Array.from(assertUnicode(options.alphabet))))
        if (alphabet.length < 2 || alphabet.length > 256) throw new Error("Use an alphabet with 2–256 distinct characters.")
        return Array.from({ length: count }, () => Array.from({ length }, () => alphabet[randomIndex(alphabet.length)]).join("")).join("\n")
    }, [field("length", "Length (1–10000)", 32, "number"), field("alphabet", "Alphabet", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"), countOption]),
    tool("sum-numbers", "Sum Numbers", "Utilities", "Sum integers, decimals, scientific notation and fractions exactly; separate with whitespace, commas or semicolons.", sumNumbers),
    tool("duration-to-seconds", "Duration to Seconds", "Utilities", "Convert HH:MM:SS[.fraction] durations to exact seconds, one per line.", text => mapLines(text, lines => lines.map(line => {
        const match = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(line.trim())
        if (!match) throw new Error(`Invalid HH:MM:SS duration: ${line}`)
        return sumNumbers(`${BigInt(match[1]) * 3600n + BigInt(match[2]) * 60n} ${match[3]}`)
    }))),
    tool("seconds-to-duration", "Seconds to Duration", "Utilities", "Convert nonnegative decimal seconds to HH:MM:SS, preserving fractions.", text => mapLines(text, lines => lines.map(line => {
        const match = /^(\d+)(\.\d+)?$/.exec(line.trim())
        if (!match) throw new Error(`Invalid nonnegative seconds: ${line}`)
        const seconds = BigInt(match[1])
        return `${String(seconds / 3600n).padStart(2, "0")}:${String(seconds / 60n % 60n).padStart(2, "0")}:${String(seconds % 60n).padStart(2, "0")}${match[2] ?? ""}`
    }))),
    tool("generate-hashtag", "Generate Hashtag", "Text", "Turn words into a PascalCase hashtag.", text => {
        const value = words(text).map(capitalize).join("")
        if (!value) throw new Error("Enter at least one word or number.")
        return "#" + value
    }),
    tool("compare-lines", "Compare Line Equality", "Text", "Check whether all lines contain exactly the same text.", text => {
        const { lines } = lineParts(text)
        if (!text) throw new Error("Enter at least one line.")
        return jsonResult({ equal: lines.every(line => line === lines[0]), lineCount: lines.length, distinctLines: new Set(lines).size })
    }),
    tool("fish-path-escape", "Fish PATH Hex Escape", "Utilities", "Escape punctuation and spaces as hexadecimal sequences for fish variables.", text => Array.from(assertUnicode(text), char => /[A-Za-z0-9_/]/.test(char) ? char : Array.from(new TextEncoder().encode(char), byte => "\\x" + byte.toString(16).padStart(2, "0")).join("" )).join("")),
    tool("project-glossary", "Project Glossary Markdown", "Utilities", "Create a sorted glossary from one term: definition pair per line.", text => {
        if (!text.trim()) throw new Error("Enter one term: definition pair per line.")
        const entries = lineParts(text).lines.filter(line => line.trim()).map(line => {
            const colon = line.indexOf(":")
            if (colon < 1 || !line.slice(colon + 1).trim()) throw new Error(`Expected term: definition, received: ${line}`)
            return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()]
        }).sort(([a], [b]) => a.localeCompare(b))
        const escape = value => value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")
        return { text: "# Project Glossary\n\n| Term | Definition |\n| --- | --- |\n" + entries.map(([term, definition]) => `| ${escape(term)} | ${escape(definition)} |`).join("\n"), language: "markdown" }
    }),
    tool("wadsworth", "Wadsworth Constant", "Text", "Remove the first 30% of visible characters (a novelty transformation).", text => {
        const chars = graphemes(text)
        return chars.slice(Math.floor(chars.length * 0.3)).join("")
    }),
]
