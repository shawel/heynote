# JWT signing and verification: acceptance tests

JWT tools run locally in the existing Developer Tools panel. Use **Cmd/Ctrl+Shift+P**, then search **Sign JWT**, **Verify JWT**, or **Decode JWT**. Running a tool leaves the note unchanged; use Copy, Save text, Replace, or Insert new block explicitly. Signing and verification require a key, so they are available in the full panel rather than the inline quick picker.

## Sign and verify a sample token

Use these disposable test values. The sample secret is deliberately public and is only for testing.

1. Open **Sign JWT**. Select **HS256**, choose **UTF-8 secret** as the key format, and enter this secret in **Secret / key**:

   ```text
   Heynote disposable JWT fixture secret 0123456789abcdef
   ```

2. Paste this payload into Input:

   ```json
   {
     "sub": "demo",
     "iss": "https://issuer.example",
     "aud": "heynote-test",
     "iat": 1893455940,
     "nbf": 1893455970,
     "exp": 1893456060
   }
   ```

3. Set **Additional protected header (JSON)** to `{"kid":"test-key"}`. Run the tool. Output must be a three-part token. The note is unchanged. Decode its header and payload with **Decode JWT** to confirm the values; decoding alone still says **UNVERIFIED**.
4. Copy the token into **Verify JWT**. Select **HS256**, choose the same key format, and re-enter the secret. Keys are not carried between tools.
5. Set **Verification time (ISO 8601, blank = now)** to `2030-01-01T00:00:00Z`, **Expected issuer** to `https://issuer.example`, **Expected audience** to `heynote-test`, and **Expected subject** to `demo`. Check **Require expiration**. Run.
6. The JSON report must show `valid: true`, `signature.valid: true`, and `claims.valid: true`, with the expected header, payload, and verification time.

Use a fixed verification time for these examples so they do not expire as the calendar advances. Leave it blank to check against the current time. Numeric dates in a JWT are seconds since the Unix epoch, not milliseconds. Signing preserves the payload you supply; it does not invent an expiration or issuer.

JSON numbers that would lose precision or exceed the safe integer range are rejected. Encode large identifiers or exact high-precision custom values as strings. The registered time claims `exp`, `nbf`, and `iat` must remain numeric seconds.

## Results and failure cases

`signature.valid` reports whether the supplied key and selected algorithm verify the signature. `claims.valid` separately reports the configured claim checks. An expired token can therefore have a valid signature while the overall `valid` value is false. A valid report does not establish that the supplied key belongs to a trusted issuer or that the token is authorized for your application. Issuer, audience, and subject are compared only when you supply expected values.

| Check | Steps | Expected result |
| --- | --- | --- |
| Wrong secret | Verify the sample with a different secret of at least 32 UTF-8 bytes | `signature.valid: false`, `claims.valid: null`, `valid: false`. Claims are not accepted after signature failure. |
| Altered payload | Change the encoded payload without signing again | Signature verification fails. |
| Expired | Keep the original token; change verification time to `2030-01-01T00:01:00Z` | Signature remains valid; claims fail on `exp`; overall result is false. |
| Not yet valid | Change verification time to `2029-12-31T23:59:29Z` | Signature remains valid; claims fail on `nbf`. |
| Clock tolerance | At `2030-01-01T00:01:01Z`, set clock tolerance to `2` seconds | The sample passes the time checks. Reset tolerance to zero and it fails expiration. |
| Wrong expected values | Change issuer, audience, then subject separately | Signature remains valid; the corresponding `iss`, `aud`, or `sub` claim fails. |
| Missing expiration | Sign a payload without `exp`; verify with Require expiration checked | Signature is valid; required expiration check fails. With the box unchecked, missing expiration is reported without inventing a lifetime. |
| Wrong algorithm | Verify the HS256 token while HS384 is selected | A readable algorithm mismatch error; no successful result. The tool never silently trusts the token's algorithm choice. |
| Unsigned token | Verify `eyJhbGciOiJub25lIn0.eyJzdWIiOiJkZW1vIn0.` | Rejected. Decode JWT may inspect it but still labels it unverified. |
| Malformed input | Try an invalid token, a JSON array as signing payload, or invalid header JSON | A readable error; no note change and no stale output can be applied. |
| Unsupported key source | Use a token header with `jku`, `x5u`, or an embedded `jwk` | Rejected; no remote key request occurs. |
| Key type mismatch | Use a PEM public key with an HMAC algorithm, or an RSA JWK with ES256 | Rejected, without treating the public key as an HMAC secret. |
| Key constraints | Try an empty or too-short secret, a conflicting JWK `alg`, unsuitable `use`/`key_ops`, or the wrong EC curve | A readable key error; key contents must not appear in the error. |

## Algorithms and key formats

Supported algorithms are **HS256/384/512**, **RS256/384/512**, **PS256/384/512**, **ES256/384/512**, and **EdDSA with Ed25519**. Select the algorithm explicitly. HMAC requires at least **32, 48, or 64 decoded bytes**, respectively, for both signing and verification. UTF-8 secret uses text bytes; Base64 and Base64URL decode the entered value to bytes. The text secret is used exactly as entered, including whitespace.

Asymmetric signing accepts an unencrypted **PKCS #8 private-key PEM** or a single private **JWK**. Verification accepts an **SPKI public-key PEM**, a certificate PEM containing the public key, or a single public JWK. RSA requires at least 2048 bits. EC algorithms use P-256, P-384, and P-521 respectively. Certificates supply key material only; their chain, identity, validity, and revocation are not validated here. JWK sets, encrypted private keys, remote key discovery, JWT encryption (JWE), detached payloads, and custom critical headers are outside this tool's scope.

Generate a disposable RSA fixture in a temporary directory:

```sh
jwt_fixture_dir=$(mktemp -d)
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 \
  -out "$jwt_fixture_dir/private.pem"
openssl pkey -in "$jwt_fixture_dir/private.pem" -pubout \
  -out "$jwt_fixture_dir/public.pem"
```

Choose RS256 and PEM, paste `private.pem` into Sign JWT, and sign the example payload. In Verify JWT, paste `public.pem`, use the fixed verification time above, and verify the output. Repeat with PS256 using the same key pair. Test an independently generated EC key/JWK with its matching curve and an Ed25519 key when those algorithms are relevant to your work. The automated tests use Node's independent crypto implementation for HMAC and RSA interoperability.

## Keys, repeat, and note behavior

- [ ] Run a tool with a disposable key, close it, and reopen it. **Secret / key** is empty.
- [ ] After a successful run, use **Repeat last developer tool**. Non-sensitive options return, the key stays empty, and nothing runs until you enter the key and press Run.
- [ ] Enter a key, switch to another tool, then return. The key is cleared.
- [ ] Inspect the developer-tool localStorage preferences: favorite/recent/last IDs may be present; no key, token input, output, or option values are stored there. Keys are also excluded from the in-memory repeat options.
- [ ] Run, then change an option or input. Old output clears immediately.
- [ ] Apply a signed token to a disposable note, then Undo once. The original note returns and neighboring blocks are unchanged.
- [ ] Cancel or close during a run. No late result changes the note; a subsequent run works.
- [ ] Run without network access. Signing and verification still work with locally supplied keys.

The key field is visible multiline text to support PEM/JWK pasting. The app clears its own field and repeat references when appropriate; this is not a promise of secure memory erasure. Copying or saving a token, or explicitly inserting it into a note, uses the normal clipboard, file, or note storage behavior. Worker input limits include the key and all options: 2 MB input, 8 MB output, at most 100 ranges, and a 15-second execution timeout.

## Automated checks

```sh
nvm use
npm run test:main -- --run tests/main/tools-jwt.test.js tests/main/tools-preferences.test.js
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome npx playwright test tests/playwright/jwt-tools.spec.js --project=chromium --workers=1
```

Omit `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` when using Playwright's installed Chromium. The browser suite exercises real workers, independent HMAC/RSA signatures, claim failures, key handling, repeated runs, and the existing decoder. Desktop production worker coverage is included in the desktop developer-tools integration test.
