import { X509Certificate } from "node:crypto"
import { rootCertificates } from "node:tls"
import { describe, expect, it } from "vitest"
import { inspectTools } from "../../src/tools/inspect-tools.js"

const run = async (id, input, options = {}) => inspectTools.find((tool) => tool.id === id).run(input, options)
const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url")
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII="

describe("JWT inspection", () => {
    it("decodes Unicode claims and NumericDate values without implying verification", async () => {
        const token = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ sub: "ሰላም 👋", exp: 0, iat: "not-a-date" })}.c2lnbmF0dXJl`
        const result = JSON.parse((await run("jwt-decode", token)).text)
        expect(result.payload.sub).toBe("ሰላም 👋")
        expect(result.claimTimes.exp.utc).toBe("1970-01-01T00:00:00.000Z")
        expect(result.claimTimes.iat.utc).toBeNull()
        expect(result.verification).toContain("UNVERIFIED")
        expect(result.header.alg).toBe("HS256")
    })

    it("rejects malformed, encrypted, and non-object JWTs", async () => {
        await expect(run("jwt-decode", "one.two.three.four.five")).rejects.toThrow("three dot-separated")
        await expect(run("jwt-decode", `${base64url([])}.${base64url({})}.`)).rejects.toThrow("JSON object")
        await expect(run("jwt-decode", "@@.@@.@@")).rejects.toThrow("JSON object")
        await expect(run("jwt-decode", `${base64url({})}.${base64url({})}.$`)).rejects.toThrow("Base64")
    })
})

describe("JavaScript regex tools", () => {
    it("returns named and positional groups and escapes matched HTML", async () => {
        const result = await run("regex-test", "<img> 123 abc", { pattern: "(?<tag><[^>]+>)|(\\d+)", flags: "g" })
        const report = JSON.parse(result.text)
        expect(report.count).toBe(2)
        expect(report.matches[0].namedGroups.tag).toBe("<img>")
        expect(report.matches[1].groups).toEqual([null, "123"])
        expect(result.html).toContain("<mark>&lt;img&gt;</mark>")
        expect(result.html).not.toContain("<img>")
    })

    it("advances empty matches by code point and obeys non-global mode", async () => {
        const unicode = JSON.parse((await run("regex-test", "😀a", { pattern: "(?:)", flags: "gu" })).text)
        expect(unicode.matches.map((match) => match.index)).toEqual([0, 2, 3])
        const single = JSON.parse((await run("regex-test", "one two", { pattern: "\\w+", flags: "u" })).text)
        expect(single.count).toBe(1)
    })

    it("supports replacement captures and reports invalid patterns", async () => {
        expect(await run("regex-replace", "Ada Lovelace", { pattern: "(\\w+) (\\w+)", flags: "g", replacement: "$2, $1" })).toBe("Lovelace, Ada")
        await expect(run("regex-test", "text", { pattern: "(", flags: "g" })).rejects.toThrow("Invalid JavaScript")
        await expect(run("regex-test", "text", { pattern: ".", flags: "gg" })).rejects.toThrow("Invalid JavaScript")
    })
})

describe("text comparison and Unicode inspection", () => {
    it.each(["lines", "words", "characters"])("compares text in %s mode", async (mode) => {
        const result = await run("text-diff", "same\nold\n", { other: "same\nnew\n", mode })
        expect(result.text).toContain("[-")
        expect(result.text).toContain("{+")
        expect(result.html).toContain("<del ")
        expect(result.html).toContain("<ins ")
        const unchanged = await run("text-diff", "same", { other: "same", mode })
        expect(unchanged.text).toBe("same")
    })

    it("escapes HTML in comparisons", async () => {
        const result = await run("text-diff", "", { other: '<script>alert("x")</script>', mode: "lines" })
        expect(result.html).not.toContain("<script>")
        expect(result.html).toContain("&lt;script&gt;")
    })

    it("distinguishes graphemes, Unicode code points, UTF-16 units, and UTF-8 bytes", async () => {
        const result = JSON.parse((await run("string-inspect", "A😀e\u0301")).text)
        expect(result.utf16CodeUnits).toBe(5)
        expect(result.unicodeCodePoints).toBe(4)
        expect(result.graphemes).toBe(3)
        expect(result.utf8Bytes).toBe(8)
        expect(result.codePoints[1].codePoint).toBe("U+1F600")
        const words = JSON.parse((await run("string-inspect", "Hello hello\r\nworld")).text)
        expect(words.lines).toBe(2)
        expect(words.wordFrequencies[0]).toEqual({ word: "hello", count: 2 })
    })
})

describe("static previews", () => {
    it("renders Markdown tables and code while removing active raw HTML", async () => {
        const result = await run("markdown-preview", "# Hello\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[link](javascript:alert(1))")
        expect(result.html).toContain("<h1>Hello</h1>")
        expect(result.html).toContain("<table>")
        expect(result.html).not.toContain("<script>")
        expect(result.html).not.toContain("href=")
        expect(result.text).toBe(result.html)
        expect(result.language).toBe("html")
    })

    it("preserves CSS and inert content but removes script, navigation, embedding and remote image attributes", async () => {
        const input = `<style>p{color:red}</style><meta http-equiv="refresh" content="0;url=https://example.com"><base href="https://example.com"><p onclick="alert(1)">Hello</p><a href="https://example.com" ping="https://example.com">link</a><img src="https://example.com/a" onerror="alert(1)"><iframe srcdoc="<script>bad</script>"></iframe><svg onload="alert(1)"><foreignObject>bad</foreignObject></svg><script>bad</script>`
        const result = await run("html-preview", input)
        expect(result.html).toContain("<style>p{color:red}</style>")
        expect(result.html).toContain("<p>Hello</p>")
        expect(result.html).toContain("default-src 'none'")
        for (const forbidden of ["onclick", "onerror", "href=", "ping=", "https://example.com", "<iframe", "<svg", "<script", "<base", "refresh"]) {
            expect(result.html).not.toContain(forbidden)
        }
    })

    it("does not allow active content hidden by malformed foreign markup", async () => {
        const result = await run("html-preview", '<math><mtext><table><mglyph><style><!--</style><img title="--><img src=x onerror=alert(1)>">')
        expect(result.html).not.toContain("onerror")
        expect(result.html).not.toContain("<math")
    })
})

describe("Unix cron explanation", () => {
    it("explains five fields and aliases with explicit dialect and timezone scope", async () => {
        const result = JSON.parse((await run("cron-explain", "*/15 9-17 * * MON-FRI")).text)
        expect(result.description).toContain("15 minutes")
        expect(result.description).toContain("Monday")
        expect(result.dialect).toContain("Unix cron")
        expect(result.dayRule).toContain("OR")
        expect(JSON.parse((await run("cron-explain", "@hourly")).text).expression).toBe("0 * * * *")
    })

    it.each(["0 0 0 * * *", "61 * * * *", "0 0 L * ?", "*/0 * * * *", "0 0 * * FUNDAY", "0 0 * 13 *"])("rejects out-of-scope or invalid cron %s", async (input) => {
        await expect(run("cron-explain", input)).rejects.toThrow()
    })
})

describe("image and QR tools", () => {
    it("generates an SVG QR code without interpolating input into markup", async () => {
        const result = await run("qr-generate", "<script>alert(1)</script>", { correction: "H" })
        expect(result.text).toContain("<svg")
        expect(result.text).toContain("<path")
        expect(result.text).not.toContain("<script>")
        expect(result.image).toMatch(/^data:image\/svg\+xml;base64,/)
        expect(Buffer.from(result.image.split(",")[1], "base64").toString()).toBe(result.text)
    })

    it("round-trips a raster image through Base64, data URL, and CSS", async () => {
        const dataUrl = `data:image/png;base64,${png}`
        const encoded = await run("image-base64", dataUrl, { format: "base64" })
        expect(encoded.text).toBe(png)
        expect(encoded.image).toBe(dataUrl)
        expect((await run("image-base64", png)).text).toBe(dataUrl)
        expect((await run("image-base64", png, { format: "css" })).text).toBe(`background-image: url("${dataUrl}");`)
    })

    it("rejects mismatched types, invalid Base64, and active SVG/HTML inputs", async () => {
        await expect(run("image-base64", `data:image/jpeg;base64,${png}`)).rejects.toThrow("does not match")
        await expect(run("image-base64", "not!base64")).rejects.toThrow("Base64")
        await expect(run("image-base64", `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"></svg>').toString("base64")}`)).rejects.toThrow("not accepted")
        await expect(run("image-base64", "data:text/html,<script>alert(1)</script>")).rejects.toThrow("Base64 image data URL")
    })
})

describe("X.509 certificate inspection", () => {
    it("agrees with Node's independent certificate parser and does not claim trust", async () => {
        const pem = rootCertificates[0]
        const expected = new X509Certificate(pem)
        const result = JSON.parse((await run("x509-inspect", pem)).text)
        expect(result.serialNumber.toUpperCase()).toBe(expected.serialNumber.toUpperCase())
        expect(result.notBefore).toBe(new Date(expected.validFrom).toISOString())
        expect(result.notAfter).toBe(new Date(expected.validTo).toISOString())
        expect(result.sha256Fingerprint).toBe(expected.fingerprint256)
        expect(result.subject).toBeTruthy()
        expect(result.issuer).toBeTruthy()
        expect(result.verification).toContain("NOT VALIDATED")
    })

    it("rejects malformed certificates and multiple-certificate chains", async () => {
        await expect(run("x509-inspect", "not a certificate")).rejects.toThrow("Could not decode")
        await expect(run("x509-inspect", rootCertificates[0] + rootCertificates[0])).rejects.toThrow("one certificate")
    })
})
