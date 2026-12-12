import { describe, expect, it } from "vitest"
import { textTools } from "../../src/tools/text-tools.js"

const run = async (id, input = "", options) => {
    const tool = textTools.find(item => item.id === id)
    if (!tool) throw new Error(`Missing tool: ${id}`)
    const result = await tool.run(input, options)
    return typeof result === "string" ? result : result.text
}

describe("text transforms", () => {
    it.each([
        ["camel-case", "HTTP server_status", "httpServerStatus"],
        ["pascal-case", "hello WORLD", "HelloWorld"],
        ["snake-case", "XMLHttpRequest2", "xml_http_request2"],
        ["kebab-case", "helloWorld", "hello-world"],
        ["constant-case", "someVariable", "SOME_VARIABLE"],
        ["start-case", "some_variable", "Some Variable"],
        ["title-case", "it's a test. HELLO!", "It's A Test. Hello!"],
        ["sentence-case", "hELLO WORLD. hOW ARE YOU?", "Hello world. How are you?"],
        ["toggle-camel-hyphen", "one-two", "oneTwo"],
        ["toggle-camel-hyphen", "oneTwo", "one-two"],
        ["deburr", "déjà vu Æsir Straße Łódź", "deja vu AEsir Strasse Lodz"],
        ["normalize-quotes", "‘one’ “two”", "'one' \"two\""],
        ["reverse-text", "A👨‍👩‍👧‍👦e\u0301B", "Be\u0301👨‍👩‍👧‍👦A"],
        ["trim-start", " \tword \n", "word \n"],
        ["trim-end", " \tword \n", " \tword"],
        ["generate-hashtag", "hello, world!", "#HelloWorld"],
        ["wadsworth", "0123456789", "3456789"],
    ])("%s handles its text contract", async (id, input, expected) => {
        expect(await run(id, input)).toBe(expected)
    })

    it("counts Unicode graphemes separately from code points, code units, and UTF-8 bytes", async () => {
        const stats = JSON.parse(await run("string-statistics", "A😀e\u0301"))
        expect(stats).toMatchObject({ characters: 3, codePoints: 4, utf16CodeUnits: 5, utf8Bytes: 8, lines: 1 })
        expect(await run("count-characters", "👨‍👩‍👧‍👦")).toBe("1")
        expect(await run("count-words", "Hello, world! 123")).toBe("3")
        expect(await run("count-lines", "")).toBe("0")
        expect(await run("count-lines", "a\r\nb\r\n")).toBe("2")
        expect(await run("count-bytes", "አ😀")).toBe("7")
    })

    it("keeps CRLF and a final newline when sorting and deduplicating", async () => {
        expect(await run("sort-lines", "b\r\na\r\n")).toBe("a\r\nb\r\n")
        expect(await run("deduplicate-lines", "A\na\nB\n", { caseSensitive: false })).toBe("A\nB\n")
        expect(await run("sort-lines", "b\na\nc", { descending: true })).toBe("c\nb\na")
        expect(await run("natural-sort-lines", "item10\nitem2\nitem1\n")).toBe("item1\nitem2\nitem10\n")
        expect(await run("reverse-lines", "a\nb\n")).toBe("b\na\n")
        expect(await run("join-lines", "a\nb\n", { separator: "," })).toBe("a,b")
        expect(await run("collapse-lines", "a\r\nb\nc")).toBe("abc")
        expect(await run("remove-empty-lines", "a\n \nb\n")).toBe("a\nb\n")
        expect(await run("trim-lines", " a \n b \n")).toBe("a\nb\n")
    })

    it("shuffles without losing or splitting graphemes or lines", async () => {
        expect((await run("shuffle-lines", "a\nb\nc\n")).split("\n").sort()).toEqual(["", "a", "b", "c"])
        const value = await run("shuffle-characters", "A👨‍👩‍👧‍👦e\u0301")
        expect(value).toContain("👨‍👩‍👧‍👦")
        expect(value).toContain("e\u0301")
        expect(await run("count-characters", value)).toBe("3")
    })

    it("escapes HTML list items and outputs Markdown quotes", async () => {
        expect(await run("list-to-html", "<script>\nA & B")).toBe("<ul>\n  <li>&lt;script&gt;</li>\n  <li>A &amp; B</li>\n</ul>")
        expect(await run("markdown-quote", "a\nb\n")).toBe("> a\n> b\n")
        expect(JSON.parse(await run("compare-lines", "same\nsame\n"))).toEqual({ equal: true, lineCount: 2, distinctLines: 1 })
        expect(JSON.parse(await run("compare-lines", "same\nother"))).toMatchObject({ equal: false })
    })
})

describe("encoders and decoders", () => {
    it("encodes UTF-8 Base64 and the URL-safe alphabet using independent byte fixtures", async () => {
        expect(await run("base64-encode", "Hello, 世界")).toBe("SGVsbG8sIOS4lueVjA==")
        expect(await run("base64-decode", "SGVsbG8sIOS4lueVjA==")).toBe("Hello, 世界")
        expect(await run("base64url-encode", "😀")).toBe("8J-YgA")
        expect(await run("base64url-decode", "8J-YgA")).toBe("😀")
        expect(await run("base64-decode", " aGVs\nbG8= ")).toBe("hello")
        expect(await run("base64-decode", "")).toBe("")
        expect(await run("base64-decode", "77u/QQ==")).toBe("\ufeffA")
    })

    it.each(["a", "a===", "aGVsbG8==", "aGVs!bG8=", "AB==", "Zm9v-_=="])("rejects invalid Base64 %s", async text => {
        await expect(run("base64-decode", text)).rejects.toThrow(/Base64/)
    })

    it("rejects binary/non-UTF-8 data and unpaired surrogate encoding", async () => {
        await expect(run("base64-decode", "/w==")).rejects.toThrow("UTF-8")
        await expect(run("base64-encode", "\ud800")).rejects.toThrow("surrogate")
        await expect(run("hex-to-utf8", "ff")).rejects.toThrow("UTF-8")
    })

    it("handles URL components, forms and complete URLs distinctly", async () => {
        expect(await run("url-encode", "a/b + 😀")).toBe("a%2Fb%20%2B%20%F0%9F%98%80")
        expect(await run("url-decode", "a%2Fb+c", { plusAsSpace: true })).toBe("a/b c")
        expect(await run("url-decode", "a+b")).toBe("a+b")
        expect(await run("url-encode-full", "Aé")).toBe("%41%C3%A9")
        expect(await run("uri-encode", "https://example.com/a b?q=x&v=1")).toBe("https://example.com/a%20b?q=x&v=1")
        expect(await run("uri-decode", "https://a.test/a%20b%2Fc")).toBe("https://a.test/a b%2Fc")
        await expect(run("url-decode", "%ff")).rejects.toThrow("Invalid URL")
    })

    it("supports named and numeric HTML entities without a DOM", async () => {
        expect(await run("html-decode", "&lt;a&gt; &copy; &#x1F600;")).toBe("<a> © 😀")
        expect(await run("html-encode-all", "A😀")).toBe("&#x41;&#x1F600;")
        expect(await run("html-encode", '<a title="x">&')).toBe("&lt;a title=&quot;x&quot;&gt;&amp;")
    })

    it("decodes JS escapes as data without evaluating input", async () => {
        expect(await run("backslash-escape", "a\n'b'\\")).toBe("a\\n\\'b\\'\\\\")
        expect(await run("backslash-unescape", "a\\n\\x41\\u03b1\\u{1F600}")).toBe("a\nAα😀")
        expect(await run("unicode-escape", "A😀")).toBe("\\u0041\\ud83d\\ude00")
        expect(await run("unicode-unescape", "\\u0041\\ud83d\\ude00\\n")).toBe("A😀\\n")
        await expect(run("backslash-unescape", "\\u12xx")).rejects.toThrow("Invalid")
        await expect(run("backslash-unescape", "\\u{110000}")).rejects.toThrow("Invalid")
        await expect(run("backslash-unescape", "\\ud800")).rejects.toThrow("surrogate")
        await expect(run("backslash-unescape", "\\q")).rejects.toThrow("Unsupported")
        await expect(run("backslash-unescape", "\\01")).rejects.toThrow("Octal")
    })

    it("distinguishes ASCII bytes and Unicode UTF-8", async () => {
        expect(await run("ascii-to-hex", "Hi!")).toBe("48 69 21")
        expect(await run("hex-to-ascii", "0x486921")).toBe("Hi!")
        expect(await run("utf8-to-hex", "é😀")).toBe("c3 a9 f0 9f 98 80")
        expect(await run("hex-to-utf8", "c3 a9 f0 9f 98 80")).toBe("é😀")
        expect(await run("hex-to-utf8", "ef bb bf 41")).toBe("\ufeffA")
        expect(await run("decimal-to-ascii", "72, 105, 33")).toBe("Hi!")
        await expect(run("ascii-to-hex", "é")).rejects.toThrow("not ASCII")
        await expect(run("hex-to-ascii", "ff")).rejects.toThrow("non-ASCII")
        await expect(run("hex-to-ascii", "4")).rejects.toThrow("complete hexadecimal")
        await expect(run("decimal-to-ascii", "72 999")).rejects.toThrow("ASCII code")
    })

    it("supports ROT13 and indicator defanging", async () => {
        expect(await run("rot13", "Hello, World! 123")).toBe("Uryyb, Jbeyq! 123")
        expect(await run("defang", "https://example.com/x admin@example.com")).toBe("hxxps://example[.]com/x admin[@]example[.]com")
        expect(await run("refang", "hxxps://example[.]com")).toBe("https://example.com")
        expect(await run("fish-path-escape", "/a b:c")).toBe("/a\\x20b\\x3ac")
    })
})

describe("hashes", () => {
    it.each([
        ["hash-md5", "abc", "900150983cd24fb0d6963f7d28e17f72"],
        ["hash-sha1", "abc", "a9993e364706816aba3e25717850c26c9cd0d89d"],
        ["hash-sha256", "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
        ["hash-sha384", "abc", "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7"],
        ["hash-sha512", "abc", "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f"],
        ["hash-keccak256", "", "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"],
    ])("%s matches a known vector", async (id, input, expected) => expect(await run(id, input)).toBe(expected))

    it("returns Base64 when requested", async () => {
        expect(await run("hash-md5", "abc", { encoding: "Base64" })).toBe("kAFQmDzST7DWlj99KOF/cg==")
    })
})

describe("exact numbers and durations", () => {
    it.each([
        ["9007199254740993 1", "9007199254740994"],
        ["0.1 0.2", "0.3"],
        ["-1.5; 0.25, 0.25", "-1"],
        ["1/3 1/6", "0.5"],
        ["1/3 1/3", "2/3"],
        ["1/-2 3/4", "0.25"],
        ["1e30 1", "1000000000000000000000000000001"],
        ["1e-3 .002", "0.003"],
        ["1 // first\n2 // second", "3"],
        ["0 0", "0"],
    ])("sums %s without rounding", async (input, expected) => expect(await run("sum-numbers", input)).toBe(expected))

    it("reports malformed tokens and zero denominators", async () => {
        await expect(run("sum-numbers", "1 nope 2")).rejects.toThrow("Invalid number")
        await expect(run("sum-numbers", "1/0")).rejects.toThrow("divide by zero")
        await expect(run("sum-numbers", "")).rejects.toThrow("Enter numbers")
        await expect(run("sum-numbers", "1e10001")).rejects.toThrow("Exponent")
    })

    it("converts durations with fractional seconds and large hours exactly", async () => {
        expect(await run("duration-to-seconds", "01:02:03.004\n10000000000000:00:00")).toBe("3723.004\n36000000000000000")
        expect(await run("seconds-to-duration", "3723.004\n36000000000000000")).toBe("01:02:03.004\n10000000000000:00:00")
        await expect(run("duration-to-seconds", "00:60:00")).rejects.toThrow("Invalid")
        await expect(run("seconds-to-duration", "1e3")).rejects.toThrow("Invalid")
    })
})

describe("identifier generators and inspectors", () => {
    it("generates deterministic namespace UUIDs from RFC examples", async () => {
        expect(await run("uuid-generate", "www.widgets.com", { version: "3", namespace: "DNS" })).toBe("3d813cbb-47fb-32ba-91df-831e1593ac29")
        expect(await run("uuid-generate", "www.widgets.com", { version: "5", namespace: "DNS" })).toBe("21f7f8de-8051-5b89-8680-0195ef798b6a")
    })

    it("generates distinct v4 and v7 UUIDs and validates their version", async () => {
        for (const version of ["4", "7", "1", "6"]) {
            const ids = (await run("uuid-generate", "", { version, count: 5 })).split("\n")
            expect(new Set(ids).size).toBe(5)
            for (const id of ids) expect(JSON.parse(await run("uuid-inspect", id)).version).toBe(Number(version))
        }
    })

    it("extracts a UUIDv7 RFC timestamp without rounding", async () => {
        expect(JSON.parse(await run("uuid-inspect", "017f22e2-79b0-7cc3-98c4-dc0c0c07398f"))).toMatchObject({ version: 7, unixMilliseconds: "1645557742000", dateUTC: "2022-02-22T19:22:22.000Z" })
        await expect(run("uuid-inspect", "definitely-not-a-uuid")).rejects.toThrow("Invalid UUID")
    })

    it("decodes a known ULID and generates monotonically ordered IDs", async () => {
        expect(JSON.parse(await run("ulid-inspect", "01ARZ3NDEKTSV4RRFFQ69G5FAV"))).toMatchObject({ unixMilliseconds: "1469922850259", dateUTC: "2016-07-30T23:54:10.259Z" })
        const ids = (await run("ulid-generate", "", { count: 10 })).split("\n")
        expect(new Set(ids).size).toBe(10)
        expect(ids).toEqual([...ids].sort())
        await expect(run("ulid-inspect", "ZZZZZZZZZZZZZZZZZZZZZZZZZZ")).rejects.toThrow("Invalid ULID")
    })

    it("generates Nano IDs and explains their opaque format", async () => {
        const ids = (await run("nanoid-generate", "", { count: 5, length: 32 })).split("\n")
        expect(new Set(ids).size).toBe(5)
        for (const id of ids) expect(id).toMatch(/^[\w-]{32}$/)
        expect(JSON.parse(await run("nanoid-inspect", ids[0]))).toMatchObject({ length: 32, timestamp: null })
    })

    it("decodes ObjectID fields from a known MongoDB example", async () => {
        expect(JSON.parse(await run("objectid-inspect", "507f1f77bcf86cd799439011"))).toMatchObject({ unixSeconds: "1350508407", dateUTC: "2012-10-17T21:13:27.000Z", processRandom: "bcf86cd799", counter: 4427793 })
        const ids = (await run("objectid-generate", "", { count: 4 })).split("\n")
        expect(new Set(ids).size).toBe(4)
        for (const id of ids) expect(id).toMatch(/^[\da-f]{24}$/)
        await expect(run("objectid-inspect", "123")).rejects.toThrow("24 hexadecimal")
    })

    it("generates custom-alphabet random strings without accepting invalid options", async () => {
        const values = (await run("random-string", "", { length: 64, alphabet: "ABCD", count: 3 })).split("\n")
        expect(values).toHaveLength(3)
        for (const value of values) expect(value).toMatch(/^[ABCD]{64}$/)
        await expect(run("random-string", "", { alphabet: "a" })).rejects.toThrow("distinct")
        await expect(run("random-string", "", { length: 1.5 })).rejects.toThrow("integer")
        await expect(run("uuid-generate", "", { count: -1 })).rejects.toThrow("Count")
        await expect(run("uuid-generate", "", { version: "5", namespace: "wrong" })).rejects.toThrow("Namespace")
    })

    it("generates the requested Lorem Ipsum count and sorted glossary", async () => {
        expect(await run("lorem-ipsum", "", { unit: "Words", count: 5 })).toBe("Lorem ipsum dolor sit amet")
        expect((await run("lorem-ipsum", "", { unit: "Paragraphs", count: 2 })).split("\n\n")).toHaveLength(2)
        expect(await run("project-glossary", "Zoo: animals\nAPI: interface | contract")).toBe("# Project Glossary\n\n| Term | Definition |\n| --- | --- |\n| API | interface \\| contract |\n| Zoo | animals |")
    })
})
