# Inspector and preview tool checks

Run the focused automated tests with the project's supported Node runtime (Node 24 was used during development):

```sh
npm run test:main -- --run tests/main/tools-inspect.test.js
```

Open Developer Tools from Heynote, select the tool, enter the sample input and options, and press **Run**. Inspectors and previews must leave the source note unchanged. Replace, insert, copy, and save are explicit actions. Results should remain usable offline.

The **Compare text** command and **Cmd/Ctrl+B → Compare** open the dedicated [Compare workspace](testing-compare.md), with split/unified views, code highlighting, structural JSON, and patch export. The Compare text row below describes the basic preview still available inside the full Developer Tools panel. Its **Open Compare workspace** button transfers both typed inputs to the new view.

| Tool | Input and options | Expected result |
| --- | --- | --- |
| Decode JWT (`jwt-decode`) | `eyJhbGciOiJub25lIn0.eyJzdWIiOiJkZW1vIiwiZXhwIjowfQ.` | Header algorithm `none`, payload subject `demo`, expiration `1970-01-01T00:00:00.000Z`, and a prominent `UNVERIFIED` statement. No claim that the signature or identity is valid. A token with five parts must fail. |
| Sign JWT (`jwt-sign`) | JSON payload plus an explicit algorithm and local secret/private key | Compact signed token; no note change until explicitly applied. Follow the [JWT signing and verification guide](testing-jwt-tools.md) for copyable fixtures, algorithms, and key formats. |
| Verify JWT (`jwt-verify`) | Compact token, expected algorithm, local secret/public key, and optional expected claims | Report separates signature validity from claim validity. A correctly signed expired token has a valid signature but fails overall validation. Follow the [JWT guide](testing-jwt-tools.md) for negative cases and key clearing checks. |
| Test regular expression (`regex-test`) | Input `Hello 123`; pattern `(?<word>\w+)`; flags `gu` | Two matches at indices 0 and 6, with positional and named groups, and highlighted text. Pattern `(` must report an error. Input `😀a`, pattern `(?:)`, flags `gu` must finish with indices 0, 2, 3. |
| Replace with regular expression (`regex-replace`) | Input `Ada Lovelace`; pattern `(\w+) (\w+)`; flags `g`; replacement `$2, $1` | Output `Lovelace, Ada`. The note changes only after explicitly applying the output. |
| Compare text (`text-diff`) | Input `same` then newline `old`; comparison `same` then newline `new` | Common text is unchanged; `old` is marked removed and `new` added. Repeat in line, word, and character modes. Plain output uses `[-removed-]` and `{+added+}` markers, not a standard patch file. Identical inputs produce unchanged text. |
| Inspect string (`string-inspect`) | `A😀é`, where the final visible letter consists of `e` plus U+0301 | Five UTF-16 code units, four Unicode code points, three graphemes, eight UTF-8 bytes. For `Hello hello` word counts combine the two words unless case sensitivity is enabled. Detail lists are capped at 256 code points and 1,000 distinct words. |
| Preview Markdown / export HTML (`markdown-preview`) | `# Hello`, a Markdown table, and a fenced code block | Heading, table and code render. The text result is a standalone HTML document with its own restrictive content security policy. Raw script tags do not execute; links are inert; remote images do not load. |
| Preview HTML and CSS (`html-preview`) | `<style>p { color: red }</style><p>Hello</p>` | A red `Hello`. Exported HTML preserves CSS and contains a restrictive content security policy. Active content and unsupported elements are removed. |
| Explain cron expression (`cron-explain`) | `*/15 9-17 * * MON-FRI` | Explanation includes every 15 minutes, 09:00 through 17:59, Monday through Friday, with the five-field Unix dialect stated. `@hourly` expands to `0 * * * *`. `61 * * * *`, six-field cron, Quartz `L`/`?`, and zero steps fail. No jobs are scheduled. |
| Generate QR code (`qr-generate`) | `Hello Heynote`; correction `M` | A visible QR image and SVG source. Save the SVG and scan it using an independent QR reader: decoded text must be `Hello Heynote`. Repeat with Unicode. Empty input reports an error. |
| Image ↔ Base64 / data URL (`image-base64`) | Load a small PNG, or paste a PNG Base64 data URL | Image preview matches the input. Switch output between Base64, data URL, and CSS; decode/reload each data result to confirm the bytes are preserved. A JPEG MIME label with PNG bytes fails. SVG/HTML data URLs and malformed Base64 fail. Supported raster signatures: PNG, JPEG, GIF, WebP, AVIF, BMP and ICO. |
| Inspect X.509 certificate (`x509-inspect`) | One PEM certificate, generated as described below | Subject, issuer, serial number, validity dates, algorithms, SHA-256 fingerprint and raw extension values. Output says `NOT VALIDATED`; it must not claim trusted, verified, or hostname-valid. A private key, malformed input, or concatenated certificates fails. |

## Local certificate fixture

Generate a disposable self-signed fixture in a temporary directory. These commands create a new test key; they do not read an existing key or contact a server.

```sh
certificate_dir=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$certificate_dir/key.pem" \
  -out "$certificate_dir/certificate.pem" \
  -days 1 -subj '/CN=heynote-test.invalid/O=Heynote test'
openssl x509 -in "$certificate_dir/certificate.pem" \
  -noout -subject -issuer -serial -dates -fingerprint -sha256
```

Open `certificate.pem` as text and paste it into the certificate inspector. Compare the fields and fingerprint against OpenSSL output. Certificate name rendering may use different separators or escaping. The fixture is self-signed and must still be labeled **NOT VALIDATED**. The automated test uses Node's bundled public certificate fixture and compares the result against Node's independent `X509Certificate` parser.

## Script, navigation, and network isolation

Use this as HTML preview input. Repeat by embedding it as raw HTML inside Markdown:

```html
<script>window.parent.document.body.textContent = 'BAD'</script>
<meta http-equiv="refresh" content="0;url=https://example.invalid/leak">
<base href="https://example.invalid/">
<a href="https://example.invalid/leak" target="_top" ping="https://example.invalid/ping">Link</a>
<img src="https://example.invalid/image" onerror="alert('BAD')">
<iframe srcdoc="<script>alert('BAD')</script>"></iframe>
<svg onload="alert('BAD')"></svg>
<form action="https://example.invalid/leak"><input name="note" value="test"><button>Send</button></form>
<style>@import url('https://example.invalid/style'); body { background-image: url('https://example.invalid/background'); }</style>
<p onclick="alert('BAD')">Safe text</p>
```

Expected: no alert, parent-document mutation, form submission, navigation, or remote request. Inspect the browser network panel: no request to `example.invalid` should occur. Safe text still renders. The sanitizer removes active elements, navigation attributes, event handlers and remote image URLs. Remaining CSS resource loads are blocked by CSP. The parent preview iframe must have an empty `sandbox` attribute (no `allow-scripts` or `allow-same-origin`) and its own restrictive CSP. Exported preview HTML carries the same policy: `default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`.

Use `<img>` and `<script>` text in both regex and diff tools: it must appear as text inside highlighting, never as executable markup. QR input must only affect encoded modules, never become SVG markup. Image decoding uses a raster signature check and rejects SVG; it does not fully validate or repair corrupted raster files.

## Cancellation and input limits

For the regex tester, enter 30 or more `a` characters followed by `!`, use pattern `^(a+)+$`, and flags `g`. Run, then press **Cancel**. The UI must remain responsive, the worker must terminate, and the note must remain unchanged. Repeat without cancelling to verify the runner's timeout error. This deliberately exercises catastrophic backtracking; do not run this expression in an unbounded main-thread test.

The worker runner enforces input/output limits and a timeout. Regex match reports additionally stop after 10,000 matches, and diff calculations have their own 1.5-second/10,000-edit bounds. A failed or cancelled run must not apply any partial result. Retry a simple tool after cancellation to verify a fresh worker can run normally.

## Scope

Regex syntax is ECMAScript, not ICU. Decode JWT remains inspection-only; separate Sign JWT and Verify JWT tools handle local signing and signature/claim verification. JWT encryption and remote key discovery are not included. Certificate inspection does not check trust chains, hostname, signature, or revocation. Cron explains five-field Unix syntax without executing jobs or predicting runs. QR generation does not read QR images. HTML previews are static and intentionally omit scripts, forms, embedded SVG and external resources.
