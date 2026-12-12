import { test, expect } from '@playwright/test'
import { createHmac, generateKeyPairSync, sign as nodeSign, verify as nodeVerify } from 'node:crypto'
import { HeynotePage } from './test-utils.js'

const secret = 'Heynote disposable JWT fixture secret 0123456789abcdef'
const currentTime = '2030-01-01T00:00:00.000Z'
const now = Date.parse(currentTime) / 1000
const payload = { sub: 'demo', iss: 'https://issuer.example', aud: 'heynote-test', iat: now - 60, nbf: now - 30, exp: now + 60 }
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const signedInput = (claims, header = { alg: 'HS256', typ: 'JWT' }) => `${encode(header)}.${encode(claims)}`
function hmacToken(claims = payload, header, signingSecret = secret) {
    const input = signedInput(claims, header)
    return `${input}.${createHmac('sha256', signingSecret).update(input).digest('base64url')}`
}
const output = page => page.getByLabel('Output', { exact: true })
const keyField = page => page.getByLabel('Secret / key', { exact: true })
let note

test.beforeEach(async ({ page }) => {
    note = new HeynotePage(page)
    await note.goto()
    await note.setContent('\n∞∞∞text\nOriginal note\n∞∞∞text\nKeep this block')
    await note.setCursorPosition((await note.getBlocks())[0].content.from)
})

async function open(page, id) {
    await note.executeCommand(`tool:${id}`)
    await expect(page.getByRole('dialog', { name: 'Developer Tools', exact: true })).toBeVisible()
}
async function close(page) {
    await page.getByRole('button', { name: 'Close developer tools', exact: true }).click()
}
async function run(page) {
    await page.getByRole('button', { name: 'Run ·' }).click()
    await expect(page.getByRole('status')).toContainText('Result ready', { timeout: 20000 })
}
async function prepareVerification(page, token = hmacToken()) {
    await open(page, 'jwt-verify')
    await page.getByLabel('Input', { exact: true }).fill(token)
    await keyField(page).fill(secret)
    await page.getByLabel('Verification time (ISO 8601, blank = now)', { exact: true }).fill(currentTime)
}
async function report(page) { return JSON.parse(await output(page).inputValue()) }

test('signs in the worker with an independently verified HMAC and applies only on request', async ({ page }) => {
    await open(page, 'jwt-sign')
    await page.getByLabel('Input', { exact: true }).fill(JSON.stringify({ sub: 'demo', message: 'Hello 🌍' }))
    await keyField(page).fill(secret)
    await page.getByLabel('Additional protected header (JSON)', { exact: true }).fill('{"kid":"test-key"}')
    await run(page)
    const token = await output(page).inputValue()
    const [header, body, signature] = token.split('.')
    expect(signature).toBe(createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url'))
    expect(JSON.parse(Buffer.from(header, 'base64url'))).toMatchObject({ alg: 'HS256', typ: 'JWT', kid: 'test-key' })
    expect(JSON.parse(Buffer.from(body, 'base64url'))).toEqual({ sub: 'demo', message: 'Hello 🌍' })
    expect(token).not.toContain(secret)
    expect(await note.getBlockContent(0)).toBe('Original note')
    await page.getByRole('button', { name: 'Replace selection / block', exact: true }).click()
    expect(await note.getBlockContent(0)).toBe(token)
    expect(await note.getBlockContent(1)).toBe('Keep this block')
    await note.executeCommand('undo')
    expect(await note.getBlockContent(0)).toBe('Original note')
})

test('verifies an independent token and the supplied expected claims', async ({ page }) => {
    await prepareVerification(page)
    await page.getByLabel('Expected issuer', { exact: true }).fill(payload.iss)
    await page.getByLabel('Expected audience', { exact: true }).fill(payload.aud)
    await page.getByLabel('Expected subject', { exact: true }).fill(payload.sub)
    await page.getByLabel('Require expiration', { exact: true }).check()
    await run(page)
    expect(await report(page)).toMatchObject({ valid: true, signature: { valid: true, algorithm: 'HS256' }, claims: { valid: true }, payload, checkedAt: currentTime })
    expect(await note.getBlockContent(0)).toBe('Original note')
})

test('tampering and a wrong secret fail the signature without validating claims', async ({ page }) => {
    const token = hmacToken()
    const parts = token.split('.')
    parts[1] = encode({ ...payload, sub: 'tampered' })
    await prepareVerification(page, parts.join('.'))
    await run(page)
    expect(await report(page)).toMatchObject({ valid: false, signature: { valid: false }, claims: { valid: null } })
    await page.getByLabel('Input', { exact: true }).fill(token)
    await keyField(page).fill('Different disposable fixture secret 0123456789abcdef')
    await run(page)
    expect(await report(page)).toMatchObject({ valid: false, signature: { valid: false }, claims: { valid: null } })
    expect(await note.getBlockContent(0)).toBe('Original note')
})

test('claim failures retain a valid signature and clock tolerance can allow small skew', async ({ page }) => {
    await prepareVerification(page)
    for (const [claims, claim, expectedLabel, expectedValue] of [
        [{ ...payload, exp: now - 1 }, 'exp'],
        [{ ...payload, nbf: now + 1 }, 'nbf'],
        [payload, 'iss', 'Expected issuer', 'different-issuer'],
        [payload, 'aud', 'Expected audience', 'different-audience'],
        [payload, 'sub', 'Expected subject', 'different-subject'],
    ]) {
        await page.getByLabel('Input', { exact: true }).fill(hmacToken(claims))
        if (expectedLabel) await page.getByLabel(expectedLabel, { exact: true }).fill(expectedValue)
        await run(page)
        expect(await report(page)).toMatchObject({ valid: false, signature: { valid: true }, claims: { valid: false, error: { claim } } })
        if (expectedLabel) await page.getByLabel(expectedLabel, { exact: true }).fill('')
    }
    await page.getByLabel('Input', { exact: true }).fill(hmacToken({ ...payload, exp: now - 1 }))
    await page.getByLabel('Clock tolerance (seconds)', { exact: true }).fill('2')
    await run(page)
    expect(await report(page)).toMatchObject({ valid: true, signature: { valid: true }, claims: { valid: true } })
})

test('rejects algorithm mismatch, unsigned tokens, and malformed input', async ({ page }) => {
    await prepareVerification(page)
    await page.getByLabel('Algorithm', { exact: true }).selectOption('HS384')
    await page.getByRole('button', { name: 'Run ·' }).click()
    await expect(page.getByRole('alert')).toContainText(/algorithm|HS256|HS384/i)
    await expect(output(page)).toHaveValue('')
    await page.getByLabel('Algorithm', { exact: true }).selectOption('HS256')
    for (const token of [`${encode({ alg: 'none' })}.${encode(payload)}.`, 'not-a-jwt']) {
        await page.getByLabel('Input', { exact: true }).fill(token)
        await page.getByRole('button', { name: 'Run ·' }).click()
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Replace selection / block', exact: true })).toBeDisabled()
    }
    expect(await note.getBlockContent(0)).toBe('Original note')
})

test('uses local RSA PEM verification and private JWK signing interoperably', async ({ page }) => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const input = signedInput(payload, { alg: 'RS256', typ: 'JWT' })
    const token = `${input}.${nodeSign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`
    await prepareVerification(page, token)
    await page.getByLabel('Algorithm', { exact: true }).selectOption('RS256')
    await page.getByLabel('Key format', { exact: true }).selectOption('pem')
    await keyField(page).fill(publicKey.export({ type: 'spki', format: 'pem' }).toString())
    await run(page)
    expect(await report(page)).toMatchObject({ valid: true, signature: { valid: true, algorithm: 'RS256' }, claims: { valid: true } })
    await close(page)
    await open(page, 'jwt-sign')
    await page.getByLabel('Algorithm', { exact: true }).selectOption('RS256')
    await page.getByLabel('Key format', { exact: true }).selectOption('jwk')
    await keyField(page).fill(JSON.stringify(privateKey.export({ format: 'jwk' })))
    await page.getByLabel('Input', { exact: true }).fill(JSON.stringify(payload))
    await run(page)
    const [header, body, signature] = (await output(page).inputValue()).split('.')
    expect(nodeVerify('RSA-SHA256', Buffer.from(`${header}.${body}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true)
})

test('never follows token key URLs', async ({ page }) => {
    const requests = []
    page.on('request', request => { if (request.url().includes('example.invalid')) requests.push(request.url()) })
    await prepareVerification(page, hmacToken(payload, { alg: 'HS256', jku: 'https://example.invalid/jwks.json' }))
    await page.getByRole('button', { name: 'Run ·' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    expect(requests).toEqual([])
    expect(await note.getBlockContent(0)).toBe('Original note')
})

test('repeat and tool switching clear keys without automatically rerunning', async ({ page }) => {
    const encodedSecret = Buffer.from(secret).toString('base64')
    await open(page, 'jwt-sign')
    await page.getByLabel('Input', { exact: true }).fill('{"sub":"demo"}')
    await page.getByLabel('Key format', { exact: true }).selectOption('base64')
    await keyField(page).fill(encodedSecret)
    await run(page)
    const stored = await page.evaluate(() => JSON.stringify(localStorage))
    expect(stored).not.toContain(secret)
    expect(stored).not.toContain(encodedSecret)
    await close(page)
    await note.executeCommand('repeatDeveloperTool')
    await expect(keyField(page)).toHaveValue('')
    await expect(page.getByLabel('Key format', { exact: true })).toHaveValue('base64')
    await expect(output(page)).toHaveValue('')
    await expect(page.getByRole('status')).toContainText('Enter the key again')
    await keyField(page).fill(encodedSecret)
    await page.getByRole('button', { name: 'Decode JWT', exact: false }).first().click()
    await page.getByRole('button', { name: 'Sign JWT', exact: false }).first().click()
    await expect(keyField(page)).toHaveValue('')
    await close(page)
    await open(page, 'jwt-sign')
    await expect(keyField(page)).toHaveValue('')
    expect(await note.getBlockContent(0)).toBe('Original note')
})

test('decoding remains explicitly unverified', async ({ page }) => {
    await open(page, 'jwt-decode')
    await page.getByLabel('Input', { exact: true }).fill(hmacToken())
    await run(page)
    expect(await report(page)).toMatchObject({ payload, verification: expect.stringContaining('UNVERIFIED') })
    expect(await note.getBlockContent(0)).toBe('Original note')
})
