import { constants, createHmac, generateKeyPairSync, sign, verify } from 'node:crypto'
import { rootCertificates } from 'node:tls'
import { describe, expect, it } from 'vitest'
import { jwtTools } from '../../src/tools/jwt-tools.js'

const run = async (id, input, options = {}) => jwtTools.find(tool => tool.id === id).run(input, options)
const secret = '0123456789abcdef0123456789abcdef'
const currentTime = '2030-01-01T00:00:00Z'
const now = Date.parse(currentTime) / 1000
const encode = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
const hmacToken = (payload, key = secret, header = { alg: 'HS256', typ: 'JWT' }) => {
    const data = `${encode(header)}.${encode(payload)}`
    return `${data}.${createHmac(`sha${header.alg.slice(2)}`, key).update(data).digest('base64url')}`
}
const readReport = async (token, options = {}) => JSON.parse((await run('jwt-verify', token, { key: secret, currentTime, ...options })).text)
const keyPairs = new Map()
function pair(algorithm) {
    const family = /^[RP]S/.test(algorithm) ? 'RSA' : algorithm
    if (!keyPairs.has(family)) {
        keyPairs.set(family, family === 'RSA' ? generateKeyPairSync('rsa', { modulusLength: 2048 })
            : algorithm === 'EdDSA' ? generateKeyPairSync('ed25519')
            : generateKeyPairSync('ec', { namedCurve: { ES256: 'prime256v1', ES384: 'secp384r1', ES512: 'secp521r1' }[algorithm] }))
    }
    return keyPairs.get(family)
}
function nodeKey(algorithm, key) {
    if (algorithm.startsWith('PS')) return { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }
    if (algorithm.startsWith('ES')) return { key, dsaEncoding: 'ieee-p1363' }
    return key
}
const digest = algorithm => algorithm === 'EdDSA' ? null : `sha${algorithm.slice(2)}`
function asymmetricToken(algorithm, payload, privateKey = pair(algorithm).privateKey) {
    const data = `${encode({ alg: algorithm, typ: 'JWT' })}.${encode(payload)}`
    return `${data}.${sign(digest(algorithm), Buffer.from(data), nodeKey(algorithm, privateKey)).toString('base64url')}`
}
const privatePem = key => key.export({ type: 'pkcs8', format: 'pem' })
const publicPem = key => key.export({ type: 'spki', format: 'pem' })

describe('JWT signing and independent cryptographic interoperability', () => {
    it.each(['HS256', 'HS384', 'HS512'])('matches Node HMAC byte-for-byte for %s', async algorithm => {
        const key = 'K'.repeat(Number(algorithm.slice(2)) / 8)
        const payload = { sub: 'ሰላም 🌍', roles: ['reader'], exp: now + 60 }
        const signed = await run('jwt-sign', JSON.stringify(payload), { algorithm, key })
        expect(signed.text).toBe(hmacToken(payload, key, { typ: 'JWT', alg: algorithm }))
        const report = await readReport(signed.text, { algorithm, key })
        expect(report.valid).toBe(true)
        expect(report.payload).toEqual(payload)
        expect(report.header).toEqual({ typ: 'JWT', alg: algorithm })
    })

    it.each(['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'])('signs and verifies %s with independent Node crypto', async algorithm => {
        const { privateKey, publicKey } = pair(algorithm)
        const payload = { sub: 'demo', exp: now + 60 }
        const signed = await run('jwt-sign', JSON.stringify(payload), { algorithm, keyFormat: 'pem', key: privatePem(privateKey), header: '{"kid":"local-test"}' })
        const parts = signed.text.split('.')
        expect(verify(digest(algorithm), Buffer.from(parts.slice(0, 2).join('.')), nodeKey(algorithm, publicKey), Buffer.from(parts[2], 'base64url'))).toBe(true)
        const independent = asymmetricToken(algorithm, payload)
        const report = await readReport(independent, { algorithm, keyFormat: 'pem', key: publicPem(publicKey) })
        expect(report.valid).toBe(true)
        expect(report.signature).toEqual({ valid: true, algorithm })
    })

    it('does not add timestamps or change user-supplied headers and claims', async () => {
        const token = (await run('jwt-sign', '{"name":"Ada","exp":0}', { key: secret, header: '{"kid":"key-1","typ":"example+jwt","cty":"JWT"}' })).text
        const [header, payload] = token.split('.').slice(0, 2).map(part => JSON.parse(Buffer.from(part, 'base64url')))
        expect(header).toEqual({ typ: 'example+jwt', kid: 'key-1', cty: 'JWT', alg: 'HS256' })
        expect(payload).toEqual({ name: 'Ada', exp: 0 })
    })

    it('preserves whitespace in raw secrets and accepts equivalent Base64 and Base64URL secrets', async () => {
        const key = ` ${secret} `
        const expected = hmacToken({ sub: 'demo' }, key, { typ: 'JWT', alg: 'HS256' })
        for (const [keyFormat, encoded] of [['text', key], ['base64', Buffer.from(key).toString('base64')], ['base64url', Buffer.from(key).toString('base64url')]]) {
            expect((await run('jwt-sign', '{"sub":"demo"}', { keyFormat, key: encoded })).text).toBe(expected)
            expect((await readReport(expected, { keyFormat, key: encoded })).valid).toBe(true)
        }
    })

    it('rejects duplicate properties, unsafe integers, non-finite numbers and invalid registered claim types', async () => {
        for (const payload of ['[]', 'null', '{"sub":"first","s\\u0075b":"second"}', '{"id":9007199254740993}', '{"value":1.0000000000000001}', '{"value":0.1234567890123456789}', '{"nested":{"id":1e999}}', '{"exp":"2030"}', '{"iss":42}', '{"aud":["one",42]}']) {
            await expect(run('jwt-sign', payload, { key: secret })).rejects.toThrow()
        }
        await expect(run('jwt-sign', '{}', { key: secret, header: '{"kid":"a","kid":"b"}' })).rejects.toThrow('duplicate')
    })
})

describe('JWT verification report and claims', () => {
    it('validates issuer, audience arrays, subject and timestamps when configured', async () => {
        const token = hmacToken({ iss: 'issuer', aud: ['web', 'api'], sub: 'demo', iat: now - 30, nbf: now - 20, exp: now + 60 })
        const report = await readReport(token, { issuer: 'issuer', audience: 'api', subject: 'demo', requireExpiration: true })
        expect(report.valid).toBe(true)
        expect(report.signature.valid).toBe(true)
        expect(report.claims.valid).toBe(true)
        expect(report.claims.checks).toMatchObject({ expiration: 'passed', notBefore: 'passed', issuer: 'passed', audience: 'passed', subject: 'passed' })
        expect(report.checkedAt).toBe('2030-01-01T00:00:00.000Z')
        expect(JSON.stringify(report)).not.toContain(secret)
    })

    it('labels absent and unrequested checks without claiming they were validated', async () => {
        const report = await readReport(hmacToken({ sub: 'demo', iat: now + 600 }))
        expect(report.valid).toBe(true)
        expect(report.claims.checks).toMatchObject({ expiration: 'not present', notBefore: 'not present', issuer: 'not requested', audience: 'not requested', subject: 'not requested' })
        expect(report.claims.checks.issuedAt).toContain('informational')
    })

    it.each([
        [{ exp: now }, {}, 'exp'],
        [{ nbf: now + 1 }, {}, 'nbf'],
        [{ iss: 'actual' }, { issuer: 'expected' }, 'iss'],
        [{ aud: 'actual' }, { audience: 'expected' }, 'aud'],
        [{ sub: 'actual' }, { subject: 'expected' }, 'sub'],
        [{}, { requireExpiration: true }, 'exp'],
        [{}, { issuer: 'required' }, 'iss'],
        [{}, { audience: 'required' }, 'aud'],
        [{}, { subject: 'required' }, 'sub'],
        [{ exp: 'bad' }, {}, 'exp'],
        [{ iat: null }, {}, 'iat'],
        [{ aud: [42] }, {}, 'aud'],
    ])('distinguishes a valid signature from invalid claims %j', async (payload, options, claim) => {
        const report = await readReport(hmacToken(payload), options)
        expect(report.valid).toBe(false)
        expect(report.signature.valid).toBe(true)
        expect(report.claims.valid).toBe(false)
        expect(report.claims.error.claim).toBe(claim)
        expect(report.summary).toContain('Signature valid; claims invalid')
    })

    it('uses explicit clock tolerance at exp and nbf boundaries', async () => {
        expect((await readReport(hmacToken({ exp: now - 1 }), { clockTolerance: 2 })).valid).toBe(true)
        expect((await readReport(hmacToken({ exp: now - 1 }), { clockTolerance: 1 })).valid).toBe(false)
        expect((await readReport(hmacToken({ nbf: now + 2 }), { clockTolerance: 2 })).valid).toBe(true)
        expect((await readReport(hmacToken({ nbf: now + 2 }), { clockTolerance: 1 })).valid).toBe(false)
    })

    it('does not validate claims for a wrong key or modified payload', async () => {
        const token = hmacToken({ sub: 'demo', exp: 0 })
        for (const [input, options] of [[token, { key: 'X'.repeat(32) }], [token.replace(encode({ sub: 'demo', exp: 0 }), encode({ sub: 'admin', exp: 0 })), {}]]) {
            const report = await readReport(input, options)
            expect(report.valid).toBe(false)
            expect(report.signature.valid).toBe(false)
            expect(report.claims.valid).toBeNull()
            expect(report.claims.checks).toEqual({})
        }
    })

    it('rejects invalid verification dates and tolerance options', async () => {
        const token = hmacToken({})
        for (const value of ['tomorrow', '2030-02-31T00:00:00Z', '2030-01-01', '2030-01-01T00:00:00']) await expect(readReport(token, { currentTime: value })).rejects.toThrow('Verification time')
        for (const value of [-1, '10', NaN, Infinity, 86401]) await expect(readReport(token, { clockTolerance: value })).rejects.toThrow('Clock tolerance')
        expect((await readReport(token, { currentTime: '2030-01-01T03:00:00+03:00' })).checkedAt).toBe('2030-01-01T00:00:00.000Z')
    })

    it('rejects claim numbers whose inspection would silently lose precision', async () => {
        for (const payload of ['{"id":9007199254740993}', '{"value":1.0000000000000001}', '{"value":0.1234567890123456789}']) await expect(readReport(hmacToken(payload))).rejects.toThrow('precision loss')
        const token = (await run('jwt-sign', '{"value":0.1}', { key: secret })).text
        expect((await readReport(token)).payload.value).toBe(0.1)
    })
})

describe('JWT algorithm and key protections', () => {
    it('rejects unsecured, mismatched, unknown, malformed and encrypted tokens', async () => {
        for (const input of ['a.b.c.d.e', 'invalid', `${encode({ alg: 'none' })}.${encode({})}.`, `${encode({ alg: 'none' })}.${encode({})}.YWJj`, `${encode({ alg: 'bogus' })}.${encode({})}.YWJj`, `${encode({ alg: 'HS256' })}.${encode([])}.YWJj`, `${encode('{"alg":"HS256","alg":"HS512"}')}.${encode({})}.YWJj`, `${encode({ alg: 'HS256' })}.${encode('{"sub":"one","sub":"two"}')}.YWJj`]) await expect(readReport(input)).rejects.toThrow()
        await expect(readReport(hmacToken({}), { algorithm: 'HS512', key: 'X'.repeat(64) })).rejects.toThrow('does not match')
        await expect(run('jwt-sign', '{}', { algorithm: 'none', key: secret })).rejects.toThrow('Unsecured')
        await expect(run('jwt-sign', '{}', { key: secret, header: '{"alg":"RS256"}' })).rejects.toThrow('does not match')
    })

    it.each(['jku', 'jwk', 'x5u', 'x5c', 'crit', 'b64'])('rejects unsupported protected header %s rather than using it', async name => {
        const header = { alg: 'HS256', [name]: 'https://example.invalid/key' }
        await expect(readReport(hmacToken({}, secret, header))).rejects.toThrow('Remote or embedded')
        await expect(run('jwt-sign', '{}', { key: secret, header: JSON.stringify(header) })).rejects.toThrow('Remote or embedded')
    })

    it.each(['HS256', 'HS384', 'HS512'])('enforces the minimum secret length for %s on both operations', async algorithm => {
        const key = 'X'.repeat(Number(algorithm.slice(2)) / 8 - 1)
        await expect(run('jwt-sign', '{}', { algorithm, key })).rejects.toThrow('at least')
        await expect(readReport(hmacToken({}, key, { alg: algorithm }), { algorithm, key })).rejects.toThrow('at least')
    })

    it('rejects asymmetric PEM and JWK material supplied as an HMAC secret', async () => {
        const publicKey = pair('RS256').publicKey
        const pem = publicPem(publicKey)
        const jwk = JSON.stringify(publicKey.export({ format: 'jwk' }))
        for (const options of [{ keyFormat: 'pem', key: pem }, { keyFormat: 'text', key: pem }, { keyFormat: 'base64', key: Buffer.from(pem).toString('base64') }, { keyFormat: 'text', key: jwk }, { keyFormat: 'jwk', key: jwk }]) await expect(run('jwt-sign', '{}', options)).rejects.toThrow()
        await expect(run('jwt-sign', '{}', { algorithm: 'RS256', key: secret })).rejects.toThrow('PEM or JWK')
    })

    it('rejects invalid or noncanonical Base64 and Base64URL key encodings', async () => {
        for (const [keyFormat, key] of [['base64', '%%%'], ['base64', 'AA='], ['base64', 'A'], ['base64url', 'A==='], ['base64url', 'ab+c'], ['base64url', `${Buffer.alloc(31).toString('base64url').slice(0, -1)}B`]]) await expect(run('jwt-sign', '{}', { keyFormat, key })).rejects.toThrow()
        const token = hmacToken({})
        await expect(readReport(token.replace(/.$/, '='))).rejects.toThrow('Base64')
    })

    it.each(['HS256', 'RS256', 'ES256', 'EdDSA'])('imports properly scoped %s JWKs', async algorithm => {
        const keys = algorithm === 'HS256' ? { privateKey: { kty: 'oct', k: Buffer.from(secret).toString('base64url') }, publicKey: { kty: 'oct', k: Buffer.from(secret).toString('base64url') } }
            : Object.fromEntries(Object.entries(pair(algorithm)).map(([name, key]) => [name, key.export({ format: 'jwk' })]))
        const signing = { ...keys.privateKey, alg: algorithm, use: 'sig', key_ops: ['sign'] }
        const verifying = { ...keys.publicKey, alg: algorithm, use: 'sig', key_ops: ['verify'] }
        const token = (await run('jwt-sign', '{"sub":"demo"}', { algorithm, keyFormat: 'jwk', key: JSON.stringify(signing) })).text
        expect((await readReport(token, { algorithm, keyFormat: 'jwk', key: JSON.stringify(verifying) })).valid).toBe(true)
    })

    it('rejects conflicting JWK metadata, private verification JWKs, wrong curves, and JWKS', async () => {
        const rsa = pair('RS256')
        const publicJwk = rsa.publicKey.export({ format: 'jwk' })
        const token = asymmetricToken('RS256', {})
        for (const key of [{ ...publicJwk, alg: 'RS512' }, { ...publicJwk, use: 'enc' }, { ...publicJwk, key_ops: ['sign'] }, { ...publicJwk, key_ops: ['verify', 'verify'] }, rsa.privateKey.export({ format: 'jwk' }), { keys: [publicJwk] }]) await expect(readReport(token, { algorithm: 'RS256', keyFormat: 'jwk', key: JSON.stringify(key) })).rejects.toThrow()
        await expect(run('jwt-sign', '{}', { algorithm: 'RS256', keyFormat: 'jwk', key: JSON.stringify(publicJwk) })).rejects.toThrow('private')
        await expect(run('jwt-sign', '{}', { algorithm: 'ES256', keyFormat: 'jwk', key: JSON.stringify(pair('ES384').privateKey.export({ format: 'jwk' })) })).rejects.toThrow('curve')
    })

    it('rejects weak RSA keys, wrong PEM types, encrypted keys, and PEM bundles without leaking key text', async () => {
        const weak = generateKeyPairSync('rsa', { modulusLength: 1024 })
        const rsa = pair('RS256')
        const privateKey = privatePem(rsa.privateKey)
        const encrypted = rsa.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'test-only' })
        for (const key of [privatePem(weak.privateKey), publicPem(rsa.publicKey), privateKey + privateKey, encrypted, 'secret-key-material-that-must-not-appear-in-error']) {
            try { await run('jwt-sign', '{}', { algorithm: 'RS256', keyFormat: 'pem', key }); expect.fail('Expected key rejection') }
            catch (error) { expect(error.message).toContain('Cannot import'); expect(error.message).not.toContain(key) }
        }
        await expect(run('jwt-sign', '{}', { algorithm: 'RS256', keyFormat: 'jwk', key: JSON.stringify(weak.privateKey.export({ format: 'jwk' })) })).rejects.toThrow('2048')
    })

    it('uses a supplied certificate only as a public key without claiming certificate trust', async () => {
        const report = await readReport(asymmetricToken('RS256', {}), { algorithm: 'RS256', keyFormat: 'pem', key: rootCertificates[0] })
        expect(report.signature.valid).toBe(false)
        expect(report.claims.valid).toBeNull()
        expect(JSON.stringify(report)).not.toContain('trusted')
    })
})
