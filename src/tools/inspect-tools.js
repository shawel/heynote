// These tools run in the tool worker. Keep this module free of DOM and Node APIs.
const json = (value) => ({ text: JSON.stringify(value, null, 2), language: "json" })
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]))
const select = (key, label, defaultValue, values) => ({
    key, label, type: "select", default: defaultValue,
    choices: values.map(([value, choiceLabel]) => ({ value, label: choiceLabel })),
})

function decodeBase64(value, url = false) {
    let encoded = value.replace(/\s/g, "")
    const alphabet = url ? /^[A-Za-z0-9_-]*={0,2}$/ : /^[A-Za-z0-9+/]*={0,2}$/
    if (!alphabet.test(encoded) || encoded.length % 4 === 1) {
        throw new Error("Invalid Base64 data.")
    }
    if (url) encoded = encoded.replace(/-/g, "+").replace(/_/g, "/")
    try {
        return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
    } catch {
        throw new Error("Invalid Base64 data.")
    }
}

function encodeBase64(bytes) {
    const chunks = []
    for (let index = 0; index < bytes.length; index += 8192) {
        chunks.push(String.fromCharCode(...bytes.subarray(index, index + 8192)))
    }
    return btoa(chunks.join(""))
}

function decodeJwt(input) {
    const parts = input.trim().split(".")
    if (parts.length !== 3 || !parts[0] || !parts[1]) {
        throw new Error("Expected a JWT with three dot-separated parts. Encrypted JWTs are not supported.")
    }
    const parsePart = (part, label) => {
        try {
            const result = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decodeBase64(part, true)))
            if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error()
            return result
        } catch {
            throw new Error(`JWT ${label} must be a Base64URL-encoded JSON object.`)
        }
    }
    const header = parsePart(parts[0], "header")
    const payload = parsePart(parts[1], "payload")
    decodeBase64(parts[2], true)
    const times = {}
    for (const name of ["iat", "nbf", "exp"]) {
        if (!Object.hasOwn(payload, name)) continue
        const date = typeof payload[name] === "number" ? new Date(payload[name] * 1000) : new Date(NaN)
        times[name] = { value: payload[name], utc: Number.isNaN(date.getTime()) ? null : date.toISOString() }
    }
    return json({
        verification: "UNVERIFIED — decoded only. Signature, issuer, audience, and claims have not been validated.",
        header, payload, claimTimes: times, signature: parts[2],
    })
}

function createRegex(options = {}) {
    const flags = String(options.flags ?? "gu")
    if (!/^[dgimsuvy]*$/.test(flags)) throw new Error("Use JavaScript flags only: d, g, i, m, s, u, v, y.")
    try {
        return new RegExp(String(options.pattern ?? ""), flags)
    } catch (error) {
        throw new Error(`Invalid JavaScript regular expression: ${error.message}`)
    }
}

function regexInspect(input, options = {}) {
    const regex = createRegex(options)
    const matches = []
    const highlighted = []
    let previousEnd = 0
    let truncated = false
    let match
    while ((match = regex.exec(input)) !== null) {
        if (matches.length >= 10000) {
            truncated = true
            break
        }
        matches.push({
            index: match.index, text: match[0],
            groups: match.slice(1).map((value) => value ?? null),
            namedGroups: match.groups ?? {},
        })
        highlighted.push(escapeHtml(input.slice(previousEnd, match.index)), `<mark>${escapeHtml(match[0])}</mark>`)
        previousEnd = match.index + match[0].length
        if (!regex.global && !regex.sticky) break
        // RegExp.exec does not advance after an empty match. Advance by a full
        // code point in Unicode mode so a surrogate pair cannot be split.
        if (match[0].length === 0) {
            const codePoint = input.codePointAt(regex.lastIndex)
            regex.lastIndex += (regex.unicode || regex.unicodeSets) && codePoint > 0xffff ? 2 : 1
        }
    }
    highlighted.push(escapeHtml(input.slice(previousEnd)))
    return {
        ...json({ engine: "JavaScript (ECMAScript)", count: matches.length, truncated, matches }),
        html: `<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${highlighted.join("")}</pre>`,
    }
}

async function compareText(input, options = {}) {
    const diff = await import("diff")
    const methods = { lines: diff.diffLines, words: diff.diffWordsWithSpace, characters: diff.diffChars }
    const method = methods[options.mode ?? "lines"]
    if (!method) throw new Error("Choose a line, word, or character comparison.")
    const changes = method(input, String(options.other ?? ""), { timeout: 1500, maxEditLength: 10000 })
    if (!changes) throw new Error("Comparison is too large or too different. Try smaller inputs or line mode.")
    const html = changes.map((change) => {
        const content = escapeHtml(change.value)
        return change.added ? `<ins style="background:#c8f5d4;text-decoration:none">${content}</ins>`
            : change.removed ? `<del style="background:#ffd3d3">${content}</del>` : content
    }).join("")
    return {
        text: changes.map((change) => change.added ? `{+${change.value}+}` : change.removed ? `[-${change.value}-]` : change.value).join(""),
        html: `<p>Removed: [-text-] · Added: {+text+}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${html}</pre>`,
    }
}

function inspectString(input, options = {}) {
    const codePoints = Array.from(input)
    const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(input)
    let graphemeCount = 0
    for (const _ of graphemes) graphemeCount++
    const words = new Intl.Segmenter(undefined, { granularity: "word" }).segment(input)
    const frequencies = new Map()
    let wordCount = 0
    for (const { segment, isWordLike } of words) {
        if (!isWordLike) continue
        wordCount++
        const word = options.caseSensitive ? segment : segment.toLocaleLowerCase()
        frequencies.set(word, (frequencies.get(word) ?? 0) + 1)
    }
    const encoder = new TextEncoder()
    return json({
        utf16CodeUnits: input.length, unicodeCodePoints: codePoints.length,
        graphemes: graphemeCount, utf8Bytes: encoder.encode(input).length,
        lines: input === "" ? 0 : input.split(/\r\n|\r|\n/).length,
        words: wordCount, uniqueWords: frequencies.size,
        wordFrequencies: Array.from(frequencies, ([word, count]) => ({ word, count }))
            .sort((first, second) => second.count - first.count || first.word.localeCompare(second.word)).slice(0, 1000),
        codePoints: codePoints.slice(0, 256).map((character) => ({
            character, codePoint: `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`,
            utf8Bytes: Array.from(encoder.encode(character)),
        })),
        limits: "Code-point details show the first 256 code points; word frequencies show the top 1,000 words.",
    })
}

const previewTags = new Set(("a abbr address article aside b bdi bdo blockquote br caption center cite code col colgroup " +
    "dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd " +
    "li main mark nav ol p pre q rp rt ruby s samp section small span strong style sub summary sup table tbody " +
    "td tfoot th thead time tr u ul var wbr").split(" "))
const dropTags = new Set(["script", "iframe", "object", "embed", "template", "noscript", "svg", "math", "textarea", "xmp", "plaintext"])
const previewAttributes = new Set(["class", "id", "title", "lang", "dir", "style", "colspan", "rowspan", "scope", "start", "reversed", "type", "open", "width", "height", "alt"])
const previewPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"

async function sanitizePreview(input) {
    const { parseFragment, serialize } = await import("parse5")
    const fragment = parseFragment(input)
    const sanitizeChildren = (parent) => {
        const children = []
        for (const node of parent.childNodes ?? []) {
            if (node.nodeName === "#text") {
                children.push(node)
                continue
            }
            if (!node.tagName || dropTags.has(node.tagName) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue
            sanitizeChildren(node)
            if (!previewTags.has(node.tagName)) {
                for (const child of node.childNodes ?? []) {
                    child.parentNode = parent
                    children.push(child)
                }
                continue
            }
            node.attrs = (node.attrs ?? []).filter(({ name, value, namespace }) => {
                if (namespace) return false
                if (previewAttributes.has(name)) return true
                // No navigation, remote images, event handlers, or form actions.
                return node.tagName === "img" && name === "src" && /^data:image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon);base64,[a-z0-9+/=\s]+$/i.test(value)
            })
            children.push(node)
        }
        parent.childNodes = children
    }
    sanitizeChildren(fragment)
    return serialize(fragment)
}

function previewDocument(body) {
    // Keep the same restrictions in exported HTML as in the app's iframe.
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${previewPolicy}"><style>body{font:16px system-ui,sans-serif;margin:24px;overflow-wrap:anywhere}pre{white-space:pre-wrap}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #aaa;padding:6px}</style></head><body>${body}</body></html>`
}

async function previewHtml(input) {
    const html = previewDocument(await sanitizePreview(input))
    return { text: html, language: "html", html }
}

async function previewMarkdown(input) {
    const { marked } = await import("marked")
    return previewHtml(await marked.parse(input, { gfm: true, breaks: false }))
}

function validateUnixCron(input) {
    const aliases = { "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *", "@monthly": "0 0 1 * *", "@weekly": "0 0 * * 0", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@hourly": "0 * * * *" }
    const expression = aliases[input.trim().toLowerCase()] ?? input.trim().toUpperCase()
    const fields = expression.split(/\s+/)
    if (fields.length !== 5) throw new Error("Use five-field Unix cron: minute hour day-of-month month day-of-week. Seconds and Quartz extensions are not supported.")
    const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]
    const months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ")
    const weekdays = "SUN MON TUE WED THU FRI SAT".split(" ")
    fields.forEach((field, index) => {
        const [minimum, maximum] = ranges[index]
        const number = (value) => {
            let result
            if (/^\d+$/.test(value)) result = Number(value)
            else if (index === 3 && months.includes(value)) result = months.indexOf(value) + 1
            else if (index === 4 && weekdays.includes(value)) result = weekdays.indexOf(value)
            if (!Number.isInteger(result) || result < minimum || result > maximum) throw new Error(`Invalid value in cron field ${index + 1}: ${value}`)
            return result
        }
        for (const item of field.split(",")) {
            const match = /^(\*|[A-Z0-9]+(?:-[A-Z0-9]+)?)(?:\/(\d+))?$/.exec(item)
            if (!match) throw new Error(`Unsupported syntax in cron field ${index + 1}: ${item}`)
            if (match[2] && (!Number.isSafeInteger(Number(match[2])) || Number(match[2]) <= 0)) throw new Error("Cron steps must be positive integers.")
            if (match[1] === "*") continue
            const parts = match[1].split("-")
            const first = number(parts[0])
            if (parts.length === 2 && first > number(parts[1])) throw new Error("Cron ranges must be ascending.")
            if (match[2] && parts.length !== 2) throw new Error("Use */step or start-end/step in Unix cron.")
        }
    })
    return expression
}

async function explainCron(input) {
    const expression = validateUnixCron(input)
    const module = await import("cronstrue")
    const cronstrue = module.default ?? module
    let description
    try {
        description = cronstrue.toString(expression, { throwExceptionOnParseError: true, use24HourTimeFormat: true, logicalAndDayFields: false })
    } catch {
        throw new Error("Could not explain this five-field Unix cron expression.")
    }
    return json({
        dialect: "Unix cron: minute hour day-of-month month day-of-week; Sunday is 0 or 7.",
        expression, description,
        dayRule: "When both day-of-month and day-of-week are restricted, either may match (OR).",
        timezone: "Interpreted in the scheduler's timezone. This tool does not schedule jobs or calculate future runs.",
    })
}

async function generateQr(input, options = {}) {
    if (!input) throw new Error("Enter text to encode as a QR code.")
    const level = options.correction ?? "M"
    if (!["L", "M", "Q", "H"].includes(level)) throw new Error("Choose a QR correction level: L, M, Q, H.")
    const module = await import("qrcode")
    const qrcode = module.default ?? module
    const svg = await qrcode.toString(input, { type: "svg", errorCorrectionLevel: level, margin: 4 })
    return { text: svg, language: "xml", image: `data:image/svg+xml;base64,${encodeBase64(new TextEncoder().encode(svg))}` }
}

function detectImageMime(bytes) {
    const starts = (values) => values.every((value, index) => bytes[index] === value)
    const ascii = (start, end) => String.fromCharCode(...bytes.subarray(start, end))
    if (starts([137, 80, 78, 71, 13, 10, 26, 10])) return "image/png"
    if (starts([255, 216, 255])) return "image/jpeg"
    if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif"
    if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp"
    if (ascii(0, 2) === "BM") return "image/bmp"
    if (starts([0, 0, 1, 0])) return "image/x-icon"
    if (ascii(4, 8) === "ftyp" && /avif|avis/.test(ascii(8, 40))) return "image/avif"
    throw new Error("Expected a PNG, JPEG, GIF, WebP, AVIF, BMP, or ICO image. SVG and other active formats are not accepted here.")
}

function inspectImage(input, options = {}) {
    let base64 = input.trim()
    let declaredMime
    if (/^data:/i.test(base64)) {
        const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(base64)
        if (!match) throw new Error("Expected a Base64 image data URL (data:image/...;base64,...).")
        declaredMime = match[1].toLowerCase().replace("image/jpg", "image/jpeg").replace("image/vnd.microsoft.icon", "image/x-icon")
        base64 = match[2]
    }
    const bytes = decodeBase64(base64)
    const mime = detectImageMime(bytes)
    if (declaredMime && declaredMime !== mime) throw new Error("The data URL's image type does not match its contents.")
    const normalizedBase64 = encodeBase64(bytes)
    const image = `data:${mime};base64,${normalizedBase64}`
    const format = options.format ?? "data-url"
    if (!["data-url", "base64", "css"].includes(format)) throw new Error("Choose a supported image output format.")
    return { text: format === "base64" ? normalizedBase64 : format === "css" ? `background-image: url("${image}");` : image, image }
}

async function inspectCertificate(input) {
    await import("reflect-metadata")
    const { X509Certificate } = await import("@peculiar/x509")
    if ((input.match(/-----BEGIN CERTIFICATE-----/g) ?? []).length > 1) throw new Error("Inspect one certificate at a time; certificate chains are not validated.")
    let certificate
    try {
        certificate = new X509Certificate(input.trim())
    } catch {
        throw new Error("Could not decode an X.509 certificate. Paste one PEM certificate or its Base64 DER data.")
    }
    const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", certificate.rawData))
    return json({
        verification: "NOT VALIDATED — certificate inspection only. Signature, hostname, chain, revocation, and trust have not been checked.",
        subject: certificate.subject, issuer: certificate.issuer, serialNumber: certificate.serialNumber,
        notBefore: certificate.notBefore.toISOString(), notAfter: certificate.notAfter.toISOString(),
        signatureAlgorithm: certificate.signatureAlgorithm,
        publicKeyAlgorithm: certificate.publicKey.algorithm,
        sha256Fingerprint: Array.from(fingerprint, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(":"),
        extensions: certificate.extensions.map((extension) => ({
            oid: extension.type, critical: extension.critical,
            valueHex: Array.from(new Uint8Array(extension.value), (byte) => byte.toString(16).padStart(2, "0")).join(""),
        })),
    })
}

const regexOptions = [
    { key: "pattern", label: "JavaScript pattern (without / delimiters)", type: "textarea", default: "\\w+" },
    { key: "flags", label: "Flags", type: "text", default: "gu" },
]

export const inspectTools = [
    { id: "jwt-decode", name: "Decode JWT", category: "Inspect", kind: "inspect", description: "Inspect a JWT header, payload, and claim timestamps without validating them. Choose Verify JWT to check its signature and claims.", run: decodeJwt },
    { id: "regex-test", name: "Test regular expression", category: "Inspect", kind: "inspect", description: "JavaScript matches, capture groups, and highlighted text; up to 10,000 matches. ICU syntax is not supported.", options: regexOptions, run: regexInspect },
    { id: "regex-replace", name: "Replace with regular expression", category: "Text", description: "JavaScript replacement syntax including $1, $&, and named captures.", options: [...regexOptions, { key: "replacement", label: "Replacement", type: "textarea", default: "" }], run: (input, options = {}) => input.replace(createRegex(options), String(options.replacement ?? "")) },
    { id: "text-diff", name: "Compare text", category: "Inspect", kind: "inspect", description: "Compare input with a second text. Removed text uses [- -]; added text uses {+ +}.", options: [
        { key: "other", label: "Compare with", type: "textarea", default: "" },
        select("mode", "Compare by", "lines", [["lines", "Lines"], ["words", "Words"], ["characters", "Characters"]]),
    ], run: compareText },
    { id: "string-inspect", name: "Inspect string", category: "Inspect", kind: "inspect", description: "Count Unicode code points, graphemes, UTF-8 bytes, words, lines, and word frequencies.", options: [{ key: "caseSensitive", label: "Case-sensitive word counts", type: "checkbox", default: false }], run: inspectString },
    { id: "markdown-preview", name: "Preview Markdown / export HTML", category: "Preview", kind: "preview", description: "Render GitHub-flavored Markdown as static HTML. Scripts, navigation, and external resources are disabled.", run: previewMarkdown },
    { id: "html-preview", name: "Preview HTML and CSS", category: "Preview", kind: "preview", description: "Static HTML/CSS preview and export. Scripts, forms, SVG, navigation, and external resources are disabled.", run: previewHtml },
    { id: "cron-explain", name: "Explain cron expression", category: "Inspect", kind: "inspect", description: "Explain five-field Unix cron. No Quartz extensions, job execution, or next-run scheduling.", run: explainCron },
    { id: "qr-generate", name: "Generate QR code", category: "Generate", kind: "preview", description: "Encode text as a QR code with SVG output. Image reading is not included.", options: [select("correction", "Error correction", "M", [["L", "Low (7%)"], ["M", "Medium (15%)"], ["Q", "Quartile (25%)"], ["H", "High (30%)"]])], run: generateQr },
    { id: "image-base64", name: "Image ↔ Base64 / data URL", category: "Encode", kind: "inspect", acceptsFile: "image", description: "Load a raster image or paste Base64/data URL. Preview and export as Base64, a data URL, or CSS.", options: [select("format", "Output format", "data-url", [["data-url", "Data URL"], ["base64", "Base64"], ["css", "CSS background image"]])], run: inspectImage },
    { id: "x509-inspect", name: "Inspect X.509 certificate", category: "Inspect", kind: "inspect", description: "Read PEM/Base64 certificate fields, dates, SHA-256 fingerprint, and raw extensions. No trust validation.", run: inspectCertificate },
]
