// JWT cryptography stays inside the cancellable tool worker. Keys are supplied
// explicitly; token headers never cause key discovery or network requests.
import { parse as parseJson, toSafeNumberOrThrow } from 'lossless-json'
const algorithms = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA']
const curves = { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521', EdDSA: 'Ed25519' }
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const has = (object, key) => Object.hasOwn(object, key)
const jsonResult = value => ({ text: JSON.stringify(value, null, 2), language: 'json' })

function objectJson(input, label) {
    let value
    let numericFailure = false
    try {
        value = parseJson(input, undefined, { parseNumber: number => {
            try { return toSafeNumberOrThrow(number) }
            catch { numericFailure = true; throw new Error() }
        } })
    } catch {
        if (numericFailure) throw new Error(`${label} contains a number that cannot be represented without precision loss. Use a string for this value.`)
        throw new Error(`${label} must be valid JSON without conflicting duplicate property names.`)
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be a JSON object.`)
    return value
}

function base64(bytes, url = false) {
    let binary = ''
    for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192))
    const result = btoa(binary)
    return url ? result.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : result
}

function base64Bytes(input, url, label) {
    const value = String(input)
    const pattern = url ? /^[A-Za-z0-9_-]+$/ : /^[A-Za-z0-9+/]+={0,2}$/
    if (!pattern.test(value) || value.length % 4 === 1 || (value.includes('=') && value.length % 4 !== 0)) throw new Error(`${label} must be valid ${url ? 'unpadded Base64URL' : 'Base64'}.`)
    let bytes
    try {
        const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
        bytes = Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')), character => character.charCodeAt(0))
    } catch { throw new Error(`${label} must be valid ${url ? 'unpadded Base64URL' : 'Base64'}.`) }
    if (base64(bytes, url).replace(/=+$/, '') !== value.replace(/=+$/, '')) throw new Error(`${label} contains non-canonical Base64 padding bits.`)
    return bytes
}

function selectedAlgorithm(options) {
    const algorithm = options.algorithm ?? 'HS256'
    if (!algorithms.includes(algorithm)) throw new Error('Choose a supported signing algorithm. Unsecured tokens (alg: none) are not accepted.')
    return algorithm
}

function validateHeader(header, algorithm) {
    if (has(header, 'alg') && header.alg !== algorithm) throw new Error('JWT header algorithm does not match the selected algorithm.')
    for (const name of ['jku', 'jwk', 'x5u', 'x5c', 'crit', 'b64']) {
        if (has(header, name)) throw new Error('Remote or embedded keys and custom critical headers are not supported. Supply the key directly.')
    }
    for (const name of ['typ', 'cty', 'kid']) {
        if (has(header, name) && typeof header[name] !== 'string') throw new Error(`JWT header ${name} must be a string.`)
    }
}

function claimTypeError(payload) {
    for (const name of ['exp', 'nbf', 'iat']) {
        if (has(payload, name) && (typeof payload[name] !== 'number' || !Number.isFinite(payload[name]))) return { code: 'JWT_CLAIM_TYPE', claim: name, message: `${name} must be a finite NumericDate number in seconds.` }
    }
    for (const name of ['iss', 'sub', 'jti']) {
        if (has(payload, name) && typeof payload[name] !== 'string') return { code: 'JWT_CLAIM_TYPE', claim: name, message: `${name} must be a string.` }
    }
    if (has(payload, 'aud') && typeof payload.aud !== 'string' && !(Array.isArray(payload.aud) && payload.aud.every(value => typeof value === 'string'))) return { code: 'JWT_CLAIM_TYPE', claim: 'aud', message: 'aud must be a string or an array of strings.' }
    return null
}

function looksLikeAsymmetricKey(bytes) {
    let text
    try { text = decoder.decode(bytes).trim() } catch { return false }
    if (/-----BEGIN [A-Z ]*(?:KEY|CERTIFICATE)-----/.test(text)) return true
    if (text.startsWith('{')) {
        try { const value = JSON.parse(text); return !!value && typeof value === 'object' && (has(value, 'kty') || has(value, 'keys')) } catch { /* A literal text secret may start with a brace. */ }
    }
    return false
}

function symmetricKey(bytes, algorithm) {
    if (looksLikeAsymmetricKey(bytes)) throw new Error('An asymmetric key or JWK cannot be used as a text HMAC secret. Choose the matching algorithm and key format.')
    const bits = Number(algorithm.slice(2))
    if (bytes.length * 8 < bits) throw new Error(`${algorithm} requires a secret of at least ${bits / 8} bytes (${bits} bits).`)
    return bytes
}

function validateJwk(jwk, algorithm, operation) {
    const expected = algorithm.startsWith('HS') ? 'oct' : /^[RP]S/.test(algorithm) ? 'RSA' : algorithm.startsWith('ES') ? 'EC' : 'OKP'
    if (jwk.kty !== expected) throw new Error('JWK key type does not match the selected algorithm.')
    if (has(jwk, 'alg') && jwk.alg !== algorithm) throw new Error('JWK alg does not match the selected algorithm.')
    if (has(jwk, 'use') && jwk.use !== 'sig') throw new Error('JWK use must be sig for signing or verification.')
    if (has(jwk, 'key_ops') && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.every(value => typeof value === 'string') || new Set(jwk.key_ops).size !== jwk.key_ops.length || !jwk.key_ops.includes(operation))) throw new Error(`JWK key_ops must permit ${operation}.`)
    if (curves[algorithm] && jwk.crv !== curves[algorithm]) throw new Error('JWK curve does not match the selected algorithm. EdDSA supports Ed25519 only.')
    if (expected !== 'oct') {
        if (operation === 'sign' && typeof jwk.d !== 'string') throw new Error('Signing requires a private JWK.')
        if (operation === 'verify' && has(jwk, 'd')) throw new Error('Verification requires a public JWK. Remove private key parameters or export the public key.')
        for (const name of expected === 'RSA' ? ['n', 'e'] : expected === 'EC' ? ['x', 'y'] : ['x']) base64Bytes(jwk[name] ?? '', true, `JWK ${name}`)
        if (expected === 'RSA') {
            const modulus = base64Bytes(jwk.n, true, 'JWK n')
            let first = 0
            while (first < modulus.length && modulus[first] === 0) first++
            const bits = first === modulus.length ? 0 : (modulus.length - first - 1) * 8 + Math.floor(Math.log2(modulus[first])) + 1
            if (bits < 2048) throw new Error('RSA keys must have a modulus of at least 2048 bits.')
        }
    }
}

async function importKey(options, algorithm, operation, jose) {
    const format = options.keyFormat ?? 'text'
    const material = String(options.key ?? '')
    if (!material.length) throw new Error('Enter a secret or key before running this tool.')
    const symmetric = algorithm.startsWith('HS')
    if (['text', 'base64', 'base64url'].includes(format)) {
        if (!symmetric) throw new Error('Asymmetric algorithms require PEM or JWK key format.')
        const bytes = format === 'text' ? encoder.encode(material) : base64Bytes(material.trim(), format === 'base64url', 'Secret')
        return symmetricKey(bytes, algorithm)
    }
    let jwk
    if (format === 'jwk') {
        jwk = objectJson(material, 'Key')
        validateJwk(jwk, algorithm, operation)
        if (symmetric) return symmetricKey(base64Bytes(jwk.k ?? '', true, 'JWK k'), algorithm)
    } else if (format === 'pem') {
        if (symmetric) throw new Error('PEM keys cannot be used as HMAC secrets. Choose an asymmetric algorithm.')
    } else throw new Error('Choose a supported key format.')
    try {
        if (jwk) return await jose.importJWK(jwk, algorithm)
        const pem = material.trim()
        const type = operation === 'sign' ? 'PRIVATE KEY' : pem.startsWith('-----BEGIN CERTIFICATE-----') ? 'CERTIFICATE' : 'PUBLIC KEY'
        if (!pem.startsWith(`-----BEGIN ${type}-----`) || !pem.endsWith(`-----END ${type}-----`) || (pem.match(/-----BEGIN /g) || []).length !== 1) throw new Error()
        const key = await (operation === 'sign' ? jose.importPKCS8(pem, algorithm) : type === 'CERTIFICATE' ? jose.importX509(pem, algorithm) : jose.importSPKI(pem, algorithm))
        if (algorithm === 'EdDSA' && key.algorithm.name !== 'Ed25519') throw new Error()
        if (key.algorithm.modulusLength && key.algorithm.modulusLength < 2048) throw new Error()
        return key
    } catch {
        throw new Error(`Cannot import the key for ${algorithm}. Use a matching ${operation === 'sign' ? 'unencrypted PKCS #8 private key or private JWK' : 'SPKI public key, one certificate, or public JWK'}; RSA keys require at least 2048 bits.`)
    }
}

function verificationTime(value) {
    if (value === undefined || value === '') return new Date()
    const text = String(value).trim()
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(text)
    const date = new Date(text)
    if (!match || !Number.isFinite(date.getTime())) throw new Error('Verification time must be an ISO 8601 timestamp with seconds and a timezone, such as 2030-01-01T00:00:00Z.')
    const [, year, month, day, hour, minute, second] = match.map(Number)
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59 || second > 59) throw new Error('Verification time contains an invalid calendar date or time.')
    return date
}

function parseToken(input, algorithm) {
    const token = String(input).trim()
    const parts = token.split('.')
    if (parts.length !== 3 || parts.some(part => !part)) throw new Error('Expected a signed JWT with three nonempty dot-separated parts. Unsecured and encrypted tokens are not supported.')
    let headerText, payloadText
    const headerBytes = base64Bytes(parts[0], true, 'JWT header')
    const payloadBytes = base64Bytes(parts[1], true, 'JWT payload')
    base64Bytes(parts[2], true, 'JWT signature')
    try {
        headerText = decoder.decode(headerBytes)
        payloadText = decoder.decode(payloadBytes)
    } catch { throw new Error('JWT header and payload must contain UTF-8 JSON objects.') }
    const header = objectJson(headerText, 'JWT header')
    const payload = objectJson(payloadText, 'JWT payload')
    if (typeof header.alg !== 'string' || !algorithms.includes(header.alg)) throw new Error('JWT uses an unsupported algorithm. Unsecured tokens (alg: none) are not accepted.')
    validateHeader(header, algorithm)
    return { token, header, payload }
}

async function signJwt(input, options = {}) {
    const algorithm = selectedAlgorithm(options)
    const payload = objectJson(input, 'Payload')
    const header = objectJson(options.header ?? '{}', 'Additional protected header')
    validateHeader(header, algorithm)
    const invalidClaim = claimTypeError(payload)
    if (invalidClaim) throw new Error(invalidClaim.message)
    const jose = await import('jose')
    const key = await importKey(options, algorithm, 'sign', jose)
    try { return { text: await new jose.SignJWT(payload).setProtectedHeader({ typ: 'JWT', ...header, alg: algorithm }).sign(key) } }
    catch { throw new Error('Signing failed. Check that the private key or secret matches the selected algorithm and permits signing.') }
}

async function verifyJwt(input, options = {}) {
    const algorithm = selectedAlgorithm(options)
    const { token, header, payload } = parseToken(input, algorithm)
    const currentDate = verificationTime(options.currentTime)
    const tolerance = options.clockTolerance ?? 0
    if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0 || tolerance > 86400) throw new Error('Clock tolerance must be a number between 0 and 86400 seconds.')
    const expectations = {}
    for (const name of ['issuer', 'audience', 'subject']) {
        if (options[name] !== undefined && typeof options[name] !== 'string') throw new Error(`Expected ${name} must be text.`)
        if (options[name]) expectations[name] = options[name]
    }
    const jose = await import('jose')
    const key = await importKey(options, algorithm, 'verify', jose)
    const report = {
        valid: false, summary: 'Signature invalid. Claims have not been validated.',
        signature: { valid: false, algorithm },
        claims: { valid: null, checks: {} },
        header, payload, checkedAt: currentDate.toISOString(),
    }
    try { await jose.compactVerify(token, key, { algorithms: [algorithm] }) }
    catch (error) {
        if (error.code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED') return jsonResult(report)
        throw new Error('Signature verification could not run. Check the selected algorithm, key format, and key permissions.')
    }
    report.signature.valid = true
    const checks = {
        expiration: has(payload, 'exp') ? 'enabled' : options.requireExpiration ? 'required' : 'not present',
        notBefore: has(payload, 'nbf') ? 'enabled' : 'not present',
        issuedAt: has(payload, 'iat') ? 'type checked; informational, not an age limit' : 'not present',
        issuer: expectations.issuer ? 'enabled' : 'not requested',
        audience: expectations.audience ? 'enabled' : 'not requested',
        subject: expectations.subject ? 'enabled' : 'not requested',
    }
    report.claims = { valid: false, checks, clockTolerance: tolerance }
    let claimError = claimTypeError(payload)
    if (!claimError) {
        try {
            await jose.jwtVerify(token, key, { algorithms: [algorithm], currentDate, clockTolerance: tolerance, requiredClaims: options.requireExpiration ? ['exp'] : [], ...expectations })
        } catch (error) {
            if (!['ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID'].includes(error.code)) throw new Error('JWT claim verification could not complete.')
            const claim = ['exp', 'nbf', 'iat', 'iss', 'aud', 'sub', 'jti'].includes(error.claim) ? error.claim : undefined
            const message = error.code === 'ERR_JWT_EXPIRED' ? 'Token has expired.'
                : error.reason === 'missing' ? `Required ${claim || 'JWT'} claim is missing.`
                : claim === 'nbf' ? 'Token is not valid yet.'
                : ['iss', 'aud', 'sub'].includes(claim) ? `${claim} does not match the expected value.`
                : 'JWT claims are invalid.'
            claimError = { code: error.code, ...(claim ? { claim } : {}), message }
        }
    }
    if (claimError) {
        report.summary = `Signature valid; claims invalid. ${claimError.message}`
        report.claims.error = claimError
        const name = { exp: 'expiration', nbf: 'notBefore', iat: 'issuedAt', iss: 'issuer', aud: 'audience', sub: 'subject' }[claimError.claim]
        if (name) checks[name] = 'failed'
    } else {
        report.valid = true
        report.claims.valid = true
        report.summary = 'Signature valid and configured claim checks passed. Verification uses the supplied key.'
        for (const name of Object.keys(checks)) if (checks[name] === 'enabled') checks[name] = 'passed'
    }
    return jsonResult(report)
}

const commonOptions = [
    { key: 'algorithm', label: 'Algorithm', type: 'select', default: 'HS256', choices: algorithms.map(value => ({ value, label: value === 'EdDSA' ? 'EdDSA (Ed25519)' : value })) },
    { key: 'keyFormat', label: 'Key format', type: 'select', default: 'text', choices: [['text', 'UTF-8 secret'], ['base64', 'Base64 secret'], ['base64url', 'Base64URL secret'], ['pem', 'PEM key / certificate'], ['jwk', 'JWK (single key)']].map(([value, label]) => ({ value, label })) },
    { key: 'key', label: 'Secret / key', type: 'textarea', default: '', sensitive: true },
]

export const jwtTools = [
    { id: 'jwt-sign', name: 'Sign JWT', category: 'JWT', description: 'Sign a JSON payload locally using the selected algorithm and your secret or private key. HMAC secrets require 32 / 48 / 64 bytes for HS256 / HS384 / HS512. Claims are not added automatically.', options: [
        ...commonOptions,
        { key: 'header', label: 'Additional protected header (JSON)', type: 'textarea', default: '{}' },
    ], run: signJwt },
    { id: 'jwt-verify', name: 'Verify JWT', category: 'JWT', kind: 'inspect', description: 'Verify the signature with your supplied key, then check expiration and not-before claims. Issuer, audience and subject are checked only when provided. Keys are never downloaded from token headers.', options: [
        ...commonOptions,
        { key: 'issuer', label: 'Expected issuer', type: 'text', default: '' },
        { key: 'audience', label: 'Expected audience', type: 'text', default: '' },
        { key: 'subject', label: 'Expected subject', type: 'text', default: '' },
        { key: 'clockTolerance', label: 'Clock tolerance (seconds)', type: 'number', default: 0, min: 0, max: 86400 },
        { key: 'currentTime', label: 'Verification time (ISO 8601, blank = now)', type: 'text', default: '' },
        { key: 'requireExpiration', label: 'Require expiration', type: 'checkbox', default: false },
    ], run: verifyJwt },
]
