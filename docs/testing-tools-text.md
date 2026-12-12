# Text, encoding and generator tools: manual checks

Open Developer Tools from Heynote, choose the named tool, paste the input, set any listed options, and run. `\n`, `\r\n`, and `\t` in the tables represent actual newlines and tabs unless a row explicitly says “literal”. Verify the preview before applying it. Applying to a selection must leave surrounding text intact; Undo must restore the input in one step. Applying to the current block must not alter adjacent blocks.

Random outputs are checked by their format, count and preserved contents, rather than one expected random value. All these tools run locally in a worker and need no network.

## Text and lines

| Tool ID / name | Input and options | Expected result |
| --- | --- | --- |
| `uppercase` | `Hello é` | `HELLO É` |
| `lowercase` | `HELLO É` | `hello é` |
| `camel-case` | `HTTP server_status` | `httpServerStatus` |
| `pascal-case` | `hello WORLD` | `HelloWorld` |
| `snake-case` | `XMLHttpRequest2` | `xml_http_request2` |
| `constant-case` | `someVariable` | `SOME_VARIABLE` |
| `kebab-case` | `helloWorld` | `hello-world` |
| `start-case` | `some_variable` | `Some Variable` |
| `title-case` | `it's a test. HELLO!` | `It's A Test. Hello!` |
| `sentence-case` | `hELLO WORLD. hOW ARE YOU?` | `Hello world. How are you?` |
| `sponge-case` | `hello 123!` | Same letters with randomly selected case; spaces, digits and punctuation stay unchanged. |
| `toggle-camel-hyphen` | `one-two`; then `oneTwo` | `oneTwo`; then `one-two` |
| `trim` | ` \tword \n` | `word` |
| `trim-start` | ` \tword \n` | `word \n` |
| `trim-end` | ` \tword \n` | ` \tword` |
| `trim-lines` | ` a \n b \n` | `a\nb\n` |
| `remove-empty-lines` | `a\n \nb\n` | `a\nb\n` |
| `deburr` | `déjà vu Æsir Straße Łódź` | `deja vu AEsir Strasse Lodz` |
| `normalize-quotes` | `‘one’ “two”` | `'one' "two"` |
| `reverse-text` | `A👨‍👩‍👧‍👦éB` (combining accent) | `Bé👨‍👩‍👧‍👦A`; no broken emoji or accent. |
| `shuffle-characters` | `A👨‍👩‍👧‍👦é` | The same three complete graphemes, in any order. |
| `sort-lines` | `b\r\na\r\n` | `a\r\nb\r\n`; keep CRLF and final newline. |
| `sort-lines` descending | `b\na\nc`; Descending checked | `c\nb\na` |
| `natural-sort-lines` | `item10\nitem2\nitem1\n` | `item1\nitem2\nitem10\n` |
| `deduplicate-lines` | `A\na\nB\n`; Case sensitive unchecked | `A\nB\n` |
| `reverse-lines` | `a\nb\n` | `b\na\n` |
| `shuffle-lines` | `a\nb\nc\n` | Exactly these three lines once each, any order, with final newline. |
| `join-lines` | `a\nb\n`; separator `,` | `a,b` |
| `collapse-lines` | `a\r\nb\nc` | `abc` |
| `markdown-quote` | `a\nb\n` | `> a\n> b\n`; Markdown language. |
| `list-to-html` | `<script>\nA & B`; defaults | `<ul>\n  <li>&lt;script&gt;</li>\n  <li>A &amp; B</li>\n</ul>`; HTML source, no executed script. |
| `count-characters` | `👨‍👩‍👧‍👦` | `1` |
| `count-words` | `Hello, world! 123` | `3` |
| `count-lines` | `a\r\nb\r\n`; then empty input | `2`; then `0` |
| `count-bytes` | `አ😀` | `7` UTF-8 bytes |
| `string-statistics` | `A😀é` (combining accent) | JSON: characters 3, codePoints 4, utf16CodeUnits 5, utf8Bytes 8, lines 1. |
| `generate-hashtag` | `hello, world!` | `#HelloWorld` |
| `compare-lines` | `same\nsame\n`; then `same\nother` | JSON equal true/lineCount 2/distinctLines 1; then equal false/distinctLines 2. |
| `wadsworth` | `0123456789` | `3456789` |

## Encodings

| Tool ID | Input and options | Expected result |
| --- | --- | --- |
| `base64-encode` | `Hello, 世界` | `SGVsbG8sIOS4lueVjA==` |
| `base64-decode` | `SGVsbG8sIOS4lueVjA==` | `Hello, 世界` |
| `base64url-encode` | `😀` | `8J-YgA` |
| `base64url-decode` | `8J-YgA` | `😀` |
| `url-encode` | `a/b + 😀` | `a%2Fb%20%2B%20%F0%9F%98%80` |
| `url-decode` | `a%2Fb+c`; Treat + as a space checked | `a/b c` |
| `url-encode-full` | `Aé` | `%41%C3%A9` |
| `uri-encode` | `https://example.com/a b?q=x&v=1` | `https://example.com/a%20b?q=x&v=1` |
| `uri-decode` | `https://a.test/a%20b%2Fc` | `https://a.test/a b%2Fc` (escaped slash retained) |
| `html-encode` | `<a title="x">&` | `&lt;a title=&quot;x&quot;&gt;&amp;` |
| `html-encode-all` | `A😀` | `&#x41;&#x1F600;` |
| `html-decode` | `&lt;a&gt; &copy; &#x1F600;` | `<a> © 😀` |
| `backslash-escape` | `a` + newline + `'b'` + backslash | Literal `a\n\'b\'\\` |
| `backslash-unescape` | Literal `a\n\x41\u03b1\u{1F600}` | `a` + newline + `Aα😀` |
| `unicode-escape` | `A😀` | Literal `\u0041\ud83d\ude00` |
| `unicode-unescape` | Literal `\u0041\ud83d\ude00\n` | `A😀` followed by literal `\n`; only Unicode escapes decode. |
| `ascii-to-hex` | `Hi!` | `48 69 21` |
| `hex-to-ascii` | `0x486921` | `Hi!` |
| `utf8-to-hex` | `é😀` | `c3 a9 f0 9f 98 80` |
| `hex-to-utf8` | `c3 a9 f0 9f 98 80` | `é😀` |
| `decimal-to-ascii` | `72, 105, 33` | `Hi!` |
| `rot13` | `Hello, World! 123` | `Uryyb, Jbeyq! 123` |
| `defang` | `https://example.com/x admin@example.com` | `hxxps://example[.]com/x admin[@]example[.]com` |
| `refang` | `hxxps://example[.]com` | `https://example.com` |

Check errors leave the original input untouched: Base64 `AB==` (noncanonical padding bits), `/w==` (not UTF-8), `a===`, `aGVs!bG8=`; URL `%ff`; hex `4` (half a byte); ASCII input `é`; ASCII hex `ff`; literal escapes `\u12xx`, `\u{110000}`, `\ud800`, `\q`, `\01`. UTF-8 decoding must preserve an initial BOM: Base64 `77u/QQ==` and hex `ef bb bf 41` produce BOM followed by `A`.

## Hashes

Use UTF-8 input `abc` and Hex output, except Keccak uses empty input. The following are independent reference vectors, not round-trip checks.

| Tool ID | Expected hexadecimal digest |
| --- | --- |
| `hash-md5` | `900150983cd24fb0d6963f7d28e17f72` |
| `hash-sha1` | `a9993e364706816aba3e25717850c26c9cd0d89d` |
| `hash-sha256` | `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad` |
| `hash-sha384` | `cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7` |
| `hash-sha512` | `ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f` |
| `hash-keccak256` (empty input) | `c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470` |

For MD5, switch to Base64 output: `abc` must give `kAFQmDzST7DWlj99KOF/cg==`. Keccak-256 is intentionally distinct from standardized SHA3-256.

## Generators and utilities

| Tool ID | Input and options | Expected result |
| --- | --- | --- |
| `lorem-ipsum` | Words, count 5 | `Lorem ipsum dolor sit amet` |
| `uuid-generate` | `www.widgets.com`; version 3, namespace DNS | `3d813cbb-47fb-32ba-91df-831e1593ac29` |
| `uuid-generate` | `www.widgets.com`; version 5, namespace DNS | `21f7f8de-8051-5b89-8680-0195ef798b6a` |
| `uuid-generate` | Each version 1, 4, 6 and 7, count 5 | Five distinct UUIDs; inspector reports requested version. v1/v6/v7 timestamps are current. |
| `uuid-inspect` | `017f22e2-79b0-7cc3-98c4-dc0c0c07398f` | Version 7, unixMilliseconds `1645557742000`, dateUTC `2022-02-22T19:22:22.000Z`. |
| `ulid-generate` | Count 10 | Ten distinct, lexicographically ascending, 26-character ULIDs. |
| `ulid-inspect` | `01ARZ3NDEKTSV4RRFFQ69G5FAV` | unixMilliseconds `1469922850259`, dateUTC `2016-07-30T23:54:10.259Z`. |
| `nanoid-generate` | Length 32, count 5 | Five distinct 32-character strings containing only A–Z, a–z, 0–9, `_` and `-`. |
| `nanoid-inspect` | `V1StGXR8_Z5jdHi6B-myT` | Length 21, timestamp null, explanation that Nano IDs are opaque random identifiers. |
| `objectid-generate` | Count 4 | Four distinct 24-digit hexadecimal values with current timestamp. |
| `objectid-inspect` | `507f1f77bcf86cd799439011` | unixSeconds `1350508407`, dateUTC `2012-10-17T21:13:27.000Z`, processRandom `bcf86cd799`, counter 4427793. |
| `random-string` | Alphabet `ABCD`, length 64, count 3 | Three strings, 64 characters each, containing only A/B/C/D. |
| `sum-numbers` | `9007199254740993 1` | `9007199254740994` (no integer precision loss). |
| `sum-numbers` | `0.1 0.2`; `1/3 1/6`; `1/3 1/3` | Respectively `0.3`, `0.5`, `2/3`. |
| `duration-to-seconds` | `01:02:03.004\n10000000000000:00:00` | `3723.004\n36000000000000000`. |
| `seconds-to-duration` | `3723.004\n36000000000000000` | `01:02:03.004\n10000000000000:00:00`. |
| `fish-path-escape` | `/a b:c` | Literal `/a\x20b\x3ac`. |
| `project-glossary` | `Zoo: animals\nAPI: interface` | Markdown glossary table, API before Zoo, with both definitions. |

Invalid counts (negative, fractional, above displayed maximum), invalid namespace UUIDs, ULIDs starting with `Z`, short ObjectIDs, a one-character random alphabet, number token `nope`, fraction `1/0`, and duration `00:60:00` must display specific errors. No count is silently rounded or capped. UUID v3/v5 are deterministic: generating the same name and namespace multiple times intentionally repeats the same UUID.

## Automated checks

Run `npm run test:main -- --run tests/main/tools-text.test.js` after installing dependencies. Cases cover known hash/UUID/timestamp vectors, malformed encodings, Unicode preservation, CRLF handling, exact arithmetic beyond JavaScript Number precision, and generator invariants.
