import { test, expect } from '@playwright/test'
import { HeynotePage } from './test-utils.js'

let note
test.beforeEach(async ({ page }) => {
    note = new HeynotePage(page)
    await note.goto()
    await note.setContent('\n∞∞∞text\nHello 🌍\n∞∞∞text\nKeep this block')
    await note.setCursorPosition((await note.getBlocks())[0].content.from)
})

async function open(page, id) {
    await note.executeCommand(`tool:${id}`)
    await expect(page.getByRole('dialog', { name: 'Developer Tools' })).toBeVisible()
}
async function run(page) {
    await page.getByRole('button', { name: 'Run ·' }).click()
    await expect(page.getByRole('status')).toContainText('Result ready', { timeout: 20000 })
}

test('palette discovers tools, previews without editing, replaces and undoes one block', async ({ page }) => {
    await note.executeCommand('openCommandPalette')
    await page.locator('.note-selector input').fill('> Base64 Encode')
    await page.locator('.note-selector input').press('Enter')
    await expect(page.getByRole('dialog', { name: 'Developer Tools' })).toBeVisible()
    await run(page)
    await expect(page.getByLabel('Output', { exact: true })).toHaveValue('SGVsbG8g8J+MjQ==')
    expect(await note.getBlockContent(0)).toBe('Hello 🌍')
    await page.getByRole('button', { name: 'Replace selection / block' }).click()
    expect(await note.getBlockContent(0)).toBe('SGVsbG8g8J+MjQ==')
    expect(await note.getBlockContent(1)).toBe('Keep this block')
    await note.executeCommand('undo')
    expect(await note.getBlockContent(0)).toBe('Hello 🌍')
})

test('cross-block selections transform contents without touching delimiters', async ({ page }) => {
    const blocks = await note.getBlocks()
    await page.evaluate(({ from, to }) => window._heynote_editor.view.dispatch({ selection: { anchor: from, head: to } }), { from: blocks[0].content.from, to: blocks[1].content.to })
    await open(page, 'uppercase')
    await page.getByRole('button', { name: 'Run ·' }).click()
    await expect(page.getByRole('status')).toContainText('2 results ready')
    await page.getByRole('button', { name: 'Replace selection / block' }).click()
    expect(await note.getBlockContent(0)).toBe('HELLO 🌍')
    expect(await note.getBlockContent(1)).toBe('KEEP THIS BLOCK')
    expect((await note.getBlocks()).length).toBe(2)
    await note.executeCommand('undo')
    expect(await note.getBlockContent(1)).toBe('Keep this block')
})

test('malformed input and stale results cannot modify a note', async ({ page }) => {
    await open(page, 'base64-decode')
    await page.getByLabel('Input', { exact: true }).fill('%%%')
    await page.getByRole('button', { name: 'Run ·' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Replace selection / block' })).toBeDisabled()
    await page.getByLabel('Input', { exact: true }).fill('aGVsbG8=')
    await run(page)
    await page.evaluate(() => { const editor = window._heynote_editor; const block = editor.getBlocks()[0]; editor.view.dispatch({ changes: { from: block.content.from, insert: 'Changed ' } }) })
    await page.getByRole('button', { name: 'Replace selection / block' }).click()
    await expect(page.getByRole('alert')).toContainText('note changed')
    expect(await note.getBlockContent(0)).toBe('Changed Hello 🌍')
})

test('insert result in a new block and remember favorites', async ({ page }) => {
    await open(page, 'hash-sha256')
    await page.getByLabel('Input', { exact: true }).fill('abc')
    await page.getByRole('button', { name: 'Favorite SHA-256 Hash', exact: true }).click()
    await run(page)
    await expect(page.getByLabel('Output', { exact: true })).toHaveValue('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    await page.getByRole('button', { name: 'Insert new block' }).click()
    expect((await note.getBlocks()).length).toBe(3)
    expect(await note.getBlockContent(0)).toBe('Hello 🌍')
    expect(await note.getBlockContent(2)).toBe('Keep this block')
    await note.executeCommand('repeatDeveloperTool')
    await expect(page.getByRole('button', { name: 'Unfavorite SHA-256 Hash', exact: true })).toBeVisible()
    await expect(page.getByRole('status')).toContainText('Result ready')
})

test('previews are isolated and block active content and network requests', async ({ page }) => {
    const requests = []
    page.on('request', request => { if (request.url().includes('example.invalid')) requests.push(request.url()) })
    await open(page, 'html-preview')
    await page.getByLabel('Input', { exact: true }).fill('<h1>Preview</h1><script>parent.document.title="unsafe"</script><img src="https://example.invalid/leak"><a href="https://example.invalid/">Link</a>')
    await run(page)
    const frame = page.frameLocator('iframe[title="Tool preview"]')
    await expect(frame.getByRole('heading', { name: 'Preview' })).toBeVisible()
    await expect(page).toHaveTitle(/Heynote/)
    expect(requests).toEqual([])
    await expect(page.locator('iframe[title="Tool preview"]')).toHaveAttribute('sandbox', '')
})

test('cancel a pathological regex and run another tool', async ({ page }) => {
    await open(page, 'regex-test')
    await page.getByLabel('Input', { exact: true }).fill('a'.repeat(40) + '!')
    await page.getByLabel('JavaScript pattern (without / delimiters)', { exact: true }).fill('(a+)+$')
    await page.getByRole('button', { name: 'Run ·' }).click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Run ·' })).toBeVisible()
    await page.getByLabel('JavaScript pattern (without / delimiters)', { exact: true }).fill('a+')
    await run(page)
    await expect(page.getByLabel('Output', { exact: true })).toHaveValue(/JavaScript/)
})

test('browser worker loads structured and inspector libraries', async ({ page }) => {
    const cases = [
        ['json-minify', '{ "n": 9007199254740993 }', '9007199254740993'],
        ['yaml-to-json', 'hello: world', '"hello": "world"'],
        ['csv-to-json', 'name,age\nAda,36', 'Ada'],
        ['sql-format', 'select a from users', 'select'],
        ['xml-format', '<root><a>1</a></root>', '<root>'],
        ['javascript-minify', 'const value = 1 + 2;', 'const value=1'],
        ['color-convert', '#ff0000', 'rgb'],
        ['markdown-preview', '# Hello', '<h1>Hello</h1>'],
        ['qr-generate', 'Hello', '<svg'],
        ['cron-explain', '*/5 * * * *', '5 minutes'],
    ]
    for (const [id, input, expected] of cases) {
        await open(page, id)
        await page.getByLabel('Input', { exact: true }).fill(input)
        await run(page)
        await expect(page.getByLabel('Output', { exact: true })).toHaveValue(new RegExp(expected))
        await page.getByRole('button', { name: 'Close developer tools' }).click()
    }
})

test('partial replacements cannot create a block delimiter', async ({ page }) => {
    await note.setContent('\n∞∞∞text\nprefix\n∞∞∞TEXT\nsuffix')
    await page.evaluate(() => {
        const view = window._heynote_editor.view
        const from = view.state.doc.toString().indexOf('TEXT')
        view.dispatch({ selection: { anchor: from, head: from + 4 } })
    })
    await open(page, 'lowercase')
    await run(page)
    await page.getByRole('button', { name: 'Replace selection / block' }).click()
    await expect(page.getByRole('alert')).toContainText('block delimiters')
    expect((await note.getBlocks()).length).toBe(1)
    expect(await note.getBlockContent(0)).toContain('∞∞∞TEXT')
})

test('separate selections preserve unselected text with one undo', async ({ page }) => {
    await page.evaluate(() => {
        const editor = window._heynote_editor
        const blocks = editor.getBlocks()
        const Selection = editor.view.state.selection.constructor
        editor.view.dispatch({ selection: Selection.create([
            Selection.range(blocks[0].content.from, blocks[0].content.from + 5),
            Selection.range(blocks[1].content.from, blocks[1].content.from + 4),
        ]) })
    })
    await open(page, 'uppercase')
    await page.getByRole('button', { name: 'Run ·' }).click()
    await expect(page.getByRole('status')).toContainText('2 results ready')
    await page.getByRole('button', { name: 'Replace selection / block' }).click()
    expect(await note.getBlockContent(0)).toBe('HELLO 🌍')
    expect(await note.getBlockContent(1)).toBe('KEEP this block')
    await note.executeCommand('undo')
    expect(await note.getBlockContent(0)).toBe('Hello 🌍')
    expect(await note.getBlockContent(1)).toBe('Keep this block')
})
