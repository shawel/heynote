import { test, expect } from '@playwright/test'
import fs from 'node:fs/promises'
import { applyPatch } from 'diff'
import { HeynotePage } from './test-utils.js'

let note
const dialog = page => page.getByRole('dialog', { name: 'Compare', exact: true })
const editor = (page, side) => dialog(page).getByRole('textbox', { name: `${side} comparison`, exact: true })
const status = page => dialog(page).getByRole('status')
const button = (page, name) => dialog(page).getByRole('button', { name, exact: true })
const original = '\n∞∞∞text\nbefore hello after\n∞∞∞text\nKeep this block'

test.beforeEach(async ({ page }) => {
    note = new HeynotePage(page)
    await note.goto()
    await note.setContent(original)
    await note.setCursorPosition((await note.getBlocks())[0].content.from)
})

async function open(page, command = 'openCompare') {
    await note.executeCommand(command)
    await expect(dialog(page)).toBeVisible()
}

async function setSources(page, left, right) {
    await editor(page, 'Left').fill(left)
    await editor(page, 'Right').fill(right)
}

async function loadSource(page, side, text, name = `${side.toLowerCase()}.txt`) {
    await dialog(page).getByLabel(`Load ${side.toLowerCase()} file`, { exact: true }).setInputFiles({
        name, mimeType: 'text/plain', buffer: Buffer.from(text),
    })
}

async function downloadText(page, name) {
    const downloaded = page.waitForEvent('download')
    await button(page, name).click()
    const download = await downloaded
    return fs.readFile(await download.path(), 'utf8')
}

test('quick Compare uses only the selection, focuses the second source, and leaves notes intact', async ({ page }) => {
    await page.evaluate(() => {
        const view = window._heynote_editor.view
        const from = window._heynote_editor.getBlocks()[0].content.from + 7
        view.dispatch({ selection: { anchor: from, head: from + 5 } })
        view.focus()
    })
    await page.keyboard.press(note.agnosticKey('Mod+b'))
    const search = page.getByRole('combobox', { name: 'Search quick tools', exact: true })
    await search.fill('Compare')
    await search.press('Enter')
    await expect(dialog(page)).toBeVisible()
    await expect(editor(page, 'Left')).toHaveText('hello')
    await expect(editor(page, 'Right')).toBeFocused()
    await editor(page, 'Right').fill('Hello 🌍')
    await expect(status(page)).toContainText('1 change')
    expect(await note.getContent()).toBe(original)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toBeHidden()
    await expect(page.locator('.cm-content')).toBeFocused()
    expect(await note.getContent()).toBe(original)
})

test('two disjoint selections populate both comparison sources', async ({ page }) => {
    await page.evaluate(() => {
        const editor = window._heynote_editor
        const blocks = editor.getBlocks()
        const Selection = editor.view.state.selection.constructor
        editor.view.dispatch({ selection: Selection.create([
            Selection.range(blocks[0].content.from + 7, blocks[0].content.from + 12),
            Selection.range(blocks[1].content.from, blocks[1].content.from + 4),
        ]) })
    })
    await open(page)
    await expect(editor(page, 'Left')).toHaveText('hello')
    await expect(editor(page, 'Right')).toHaveText('Keep')
    await expect(status(page)).toContainText('1 change')
    expect(await note.getContent()).toBe(original)
})

test('full-tools comparison hands both typed sources to the workspace', async ({ page }) => {
    await note.executeCommand('openDeveloperTools')
    const full = page.getByRole('dialog', { name: 'Developer Tools', exact: true })
    await full.getByRole('searchbox', { name: 'Search developer tools', exact: true }).fill('Compare text')
    await full.getByRole('button', { name: /^Inspect\s*Compare text/ }).click()
    await full.getByLabel('Input', { exact: true }).fill('typed left')
    await full.getByLabel('Compare with', { exact: true }).fill('typed right')
    await full.getByRole('button', { name: 'Open Compare workspace', exact: true }).click()
    await expect(full).toBeHidden()
    await expect(editor(page, 'Left')).toHaveText('typed left')
    await expect(editor(page, 'Right')).toHaveText('typed right')
    expect(await note.getContent()).toBe(original)
})

test('the existing Compare text command opens the workspace and a copied change can be undone', async ({ page }) => {
    await open(page, 'tool:text-diff')
    await setSources(page, 'same\nold\nend', 'same\nnew\nend')
    await expect(status(page)).toContainText('1 change')
    await button(page, 'Next change').click()
    await button(page, 'Copy change to right').click()
    await expect.poll(() => editor(page, 'Right').innerText()).toBe('same\nold\nend')
    await expect(status(page)).toHaveText('No differences')
    await button(page, 'Undo right').click()
    await expect.poll(() => editor(page, 'Right').innerText()).toBe('same\nnew\nend')
    await expect(status(page)).toContainText('1 change')
    await button(page, 'Copy change to left').click()
    await expect.poll(() => editor(page, 'Left').innerText()).toBe('same\nnew\nend')
    await button(page, 'Undo left').click()
    await expect.poll(() => editor(page, 'Left').innerText()).toBe('same\nold\nend')
    expect(await note.getContent()).toBe(original)
})

test('both files load locally, unified view preserves them, and exported patch reconstructs the right source', async ({ page }) => {
    const left = 'const user = "Ada";\nconst count = 1;\n'
    const right = 'const user = "Ada";\nconst count = 2;\n'
    await open(page)
    await loadSource(page, 'Left', left, 'before.js')
    await loadSource(page, 'Right', right, 'after.js')
    await expect(status(page)).toContainText('1 change')
    await expect(dialog(page).getByText('before.js', { exact: true })).toBeVisible()
    await expect(dialog(page).getByText('after.js', { exact: true })).toBeVisible()
    await page.screenshot({ path: '/private/tmp/heynote-compare-code.png' })
    await dialog(page).getByLabel('Diff layout', { exact: true }).selectOption({ label: 'Unified' })
    await expect(editor(page, 'Unified')).toBeVisible()
    await expect(editor(page, 'Unified')).toContainText('const count = 2;')
    await dialog(page).getByLabel('Diff layout', { exact: true }).selectOption({ label: 'Side by side' })
    await expect(editor(page, 'Left')).toContainText('const count = 1;')
    await expect(editor(page, 'Right')).toContainText('const count = 2;')
    const patch = await downloadText(page, 'Export patch')
    expect(applyPatch(left, patch)).toBe(right)
    expect(await downloadText(page, 'Save left')).toBe(left)
    expect(await downloadText(page, 'Save right')).toBe(right)
    expect(await note.getContent()).toBe(original)
})

test('UTF-8 files preserve BOM and CRLF on export, and invalid encoding is rejected without replacing a source', async ({ page }) => {
    const left = '\ufeffHello 🌍\r\ncount=1\r\n'
    const right = '\ufeffHello 🌎\r\ncount=2\r\n'
    await open(page)
    await loadSource(page, 'Left', left, 'before-bom.txt')
    await loadSource(page, 'Right', right, 'after-bom.txt')
    expect(await downloadText(page, 'Save left')).toBe(left)
    expect(await downloadText(page, 'Save right')).toBe(right)
    expect(applyPatch(left, await downloadText(page, 'Export patch'))).toBe(right)
    await dialog(page).getByLabel('Load left file', { exact: true }).setInputFiles({
        name: 'invalid-utf8.txt', mimeType: 'text/plain', buffer: Buffer.from([0xc3, 0x28]),
    })
    await expect(dialog(page).getByRole('alert')).toContainText(/UTF-8|encoding|decode/i)
    expect(await downloadText(page, 'Save left')).toBe(left)
    await loadSource(page, 'Left', right, 'valid-utf8.txt')
    await expect(status(page)).toHaveText('No differences')
})

test('formatted comparison removes formatting noise while preserving both original sources', async ({ page }) => {
    const left = 'const value={count:1};'
    const right = 'const value = { count: 1 };\n'
    await open(page)
    await loadSource(page, 'Left', left, 'before.js')
    await loadSource(page, 'Right', right, 'after.js')
    await dialog(page).getByLabel('Comparison language', { exact: true }).selectOption('javascript')
    await dialog(page).getByLabel('Format before comparing', { exact: true }).check()
    await expect(status(page)).toHaveText('No differences', { timeout: 20000 })
    await expect(dialog(page).getByRole('textbox', { name: 'Left formatted comparison', exact: true })).toHaveAttribute('contenteditable', 'false')
    expect(applyPatch(left, await downloadText(page, 'Export patch'))).toBe(right)
    await dialog(page).getByLabel('Format before comparing', { exact: true }).uncheck()
    await expect(editor(page, 'Left')).toHaveAttribute('contenteditable', 'true')
    expect(await downloadText(page, 'Save left')).toBe(left)
    expect(await downloadText(page, 'Save right')).toBe(right)
    expect(await note.getContent()).toBe(original)
})

test('whitespace and line-ending options suppress only the requested differences', async ({ page }) => {
    const left = 'alpha beta\r\ncount=1\r\n'
    const right = 'alpha\tbeta\ncount=1\n'
    await open(page)
    await loadSource(page, 'Left', left)
    await loadSource(page, 'Right', right)
    await dialog(page).getByLabel('Ignore spaces and tabs', { exact: true }).check()
    await dialog(page).getByLabel('Ignore line endings', { exact: true }).check()
    await expect(status(page)).toHaveText('No differences')
    expect(applyPatch(left, await downloadText(page, 'Export patch'))).toBe(right)
    await dialog(page).getByLabel('Ignore spaces and tabs', { exact: true }).uncheck()
    await expect(status(page)).toContainText('1 change')
    await dialog(page).getByLabel('Ignore spaces and tabs', { exact: true }).check()
    await dialog(page).getByLabel('Ignore line endings', { exact: true }).uncheck()
    await expect(status(page)).not.toHaveText('No differences')
    expect(await downloadText(page, 'Save left')).toBe(left)
    expect(await downloadText(page, 'Save right')).toBe(right)
})

test('structural JSON reports exact numbers, types, missing values, ordered arrays, and prototype-named keys', async ({ page }) => {
    const left = '{"large":9007199254740993,"timeout":30,"nullable":null,"items":[1,2],"__proto__":{"active":false}}'
    const right = '{"__proto__":{"active":true},"items":[2,1],"large":9007199254740994,"timeout":"30"}'
    await open(page)
    await setSources(page, left, right)
    await dialog(page).getByLabel('Comparison mode', { exact: true }).selectOption({ label: 'JSON structure' })
    const changes = dialog(page).getByTestId('json-changes')
    await expect(changes).toBeVisible()
    const large = changes.getByRole('row').filter({ hasText: '$.large' })
    await expect(large).toContainText('9007199254740993')
    await expect(large).toContainText('9007199254740994')
    await expect(changes.getByRole('row').filter({ hasText: '$.timeout' })).toContainText('Type changed')
    await expect(changes.getByRole('row').filter({ hasText: '$.nullable' })).toContainText('Removed')
    await expect(changes.getByRole('row').filter({ hasText: '$.nullable' })).toContainText('(missing)')
    await expect(changes).toContainText('$.items[0]')
    await expect(changes).toContainText('$.items[1]')
    await expect(changes).toContainText('__proto__')
    await page.screenshot({ path: '/private/tmp/heynote-compare-json.png' })
    await page.evaluate(() => window.heynote.themeMode.set('dark'))
    await expect(page.locator('html')).toHaveAttribute('theme', 'dark')
    await page.screenshot({ path: '/private/tmp/heynote-compare-dark.png' })
    await page.setViewportSize({ width: 900, height: 700 })
    await expect(dialog(page).locator('.compare-footer')).toBeInViewport({ ratio: 1 })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.screenshot({ path: '/private/tmp/heynote-compare-narrow.png' })
    await dialog(page).getByLabel('Filter JSON changes', { exact: true }).fill('large')
    await expect(changes.getByRole('row')).toHaveCount(2)
    await dialog(page).getByLabel('Filter JSON changes', { exact: true }).fill('')
    await setSources(page, '{"a":1,"b":2}', '{"b":2,"a":1}')
    await expect(status(page)).toHaveText('No differences')
    expect(await note.getContent()).toBe(original)
})

test('invalid and duplicate-key JSON recover, and compared markup is inert', async ({ page }) => {
    const requests = []
    page.on('request', request => { if (request.url().includes('example.invalid')) requests.push(request.url()) })
    await open(page)
    await setSources(page, '{"a":1,"a":1}', '{"a":1}')
    await dialog(page).getByLabel('Comparison mode', { exact: true }).selectOption({ label: 'JSON structure' })
    await expect(dialog(page).getByRole('alert')).toContainText(/duplicate/i)
    await editor(page, 'Left').fill('{"a":')
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    await setSources(page, '{"a":null}', '{"a":false}')
    await expect(dialog(page).getByTestId('json-changes')).toContainText('Type changed')
    await expect(dialog(page).getByRole('alert')).toHaveCount(0)
    const markup = '<img src="https://example.invalid/compare" onerror="window.compareUnsafe=true"><script>window.compareUnsafe=true</script>'
    await setSources(page, '{}', JSON.stringify({ value: markup }))
    await expect(dialog(page).getByTestId('json-changes')).toContainText(JSON.stringify(markup))
    expect(await page.evaluate(() => window.compareUnsafe)).toBeUndefined()
    expect(requests).toEqual([])
})

test('editing undo survives recalculation and search Escape keeps the workspace open', async ({ page }) => {
    await open(page)
    await setSources(page, 'alpha', 'alpha')
    await expect(status(page)).toHaveText('No differences')
    await editor(page, 'Right').click()
    await editor(page, 'Right').press('End')
    await editor(page, 'Right').pressSequentially(' beta')
    await expect(status(page)).toContainText('1 change')
    await editor(page, 'Right').press(note.agnosticKey('Mod+z'))
    await expect(editor(page, 'Right')).toHaveText('alpha')
    await expect(status(page)).toHaveText('No differences')
    await editor(page, 'Right').press(note.agnosticKey('Mod+f'))
    const find = dialog(page).getByRole('textbox', { name: 'Find', exact: true })
    await expect(find).toBeVisible()
    await find.fill('alpha')
    await find.press('Escape')
    await expect(find).toBeHidden()
    await expect(dialog(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toBeHidden()
    expect(await note.getContent()).toBe(original)
})

test('an open search and its query survive wrapping and a fresh comparison without losing focus', async ({ page }) => {
    await open(page)
    await setSources(page, 'alpha beta', 'alpha beta')
    await expect(status(page)).toHaveText('No differences')
    await editor(page, 'Right').press(note.agnosticKey('Mod+f'))
    const find = dialog(page).getByRole('textbox', { name: 'Find', exact: true })
    await find.fill('alpha')
    await find.press('Enter')
    const wrap = dialog(page).getByLabel('Wrap lines', { exact: true })
    await wrap.check()
    await expect(find).toBeVisible()
    await expect(find).toHaveValue('alpha')
    await expect(wrap).toBeFocused()
    await editor(page, 'Right').click()
    await editor(page, 'Right').press('End')
    await editor(page, 'Right').pressSequentially(' gamma')
    await find.focus()
    await expect(status(page)).toHaveText('1 change')
    await expect(find).toHaveValue('alpha')
    await expect(find).toBeFocused()
    expect(await note.getContent()).toBe(original)
})

test('swap and rapid edits use the latest values and do not persist compared text', async ({ page }) => {
    await open(page)
    await setSources(page, 'left-compare-fixture-7842', 'right-compare-fixture-7842')
    await expect(status(page)).toContainText('1 change')
    await button(page, 'Swap sides').click()
    await expect(editor(page, 'Left')).toHaveText('right-compare-fixture-7842')
    await expect(editor(page, 'Right')).toHaveText('left-compare-fixture-7842')
    await editor(page, 'Right').fill('intermediate')
    await editor(page, 'Right').fill('right-compare-fixture-7842')
    await expect(status(page)).toHaveText('No differences')
    await button(page, 'Close compare').click()
    const saved = await page.evaluate(() => Object.values(localStorage).join('\n'))
    expect(saved).not.toContain('compare-fixture-7842')
    await open(page)
    await expect(editor(page, 'Left')).toHaveText('before hello after')
    await expect(editor(page, 'Right')).toHaveText('')
})

test('change navigation, folding unchanged lines, and keyboard focus stay usable together', async ({ page }) => {
    const left = Array.from({ length: 36 }, (_, index) => `line ${index}`).join('\n')
    const right = left.replace('line 3\n', 'line THREE\n').replace('line 30\n', 'line THIRTY\n')
    await open(page)
    await setSources(page, left, right)
    await expect(status(page)).toHaveText('2 changes')
    await dialog(page).getByLabel('Collapse unchanged', { exact: true }).check()
    const collapsed = dialog(page).getByRole('button', { name: /unchanged lines/ })
    await expect(collapsed.first()).toBeVisible()
    await button(page, 'Next change').click()
    await expect(dialog(page).locator('.change-position')).toHaveText('2 / 2')
    await button(page, 'Previous change').click()
    await expect(dialog(page).locator('.change-position')).toHaveText('1 / 2')
    await collapsed.first().click()
    await dialog(page).getByLabel('Collapse unchanged', { exact: true }).uncheck()
    await expect(collapsed).toHaveCount(0)
    await button(page, 'Copy change to right').focus()
    await page.keyboard.press('Tab')
    await expect(button(page, 'Swap sides')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(button(page, 'Copy change to right')).toBeFocused()
})
