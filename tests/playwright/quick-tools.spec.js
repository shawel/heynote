import { test, expect } from '@playwright/test'
import { HeynotePage } from './test-utils.js'

let note
const quickDialog = page => page.getByRole('dialog', { name: 'Quick tools', exact: true })
const search = page => page.getByRole('combobox', { name: 'Search quick tools', exact: true })
const fullDialog = page => page.getByRole('dialog', { name: 'Developer Tools', exact: true })

test.beforeEach(async ({ page }) => {
    note = new HeynotePage(page)
    await note.goto()
    await note.setContent('\n∞∞∞text\nbefore hello after\n∞∞∞text\nKeep this block')
    await note.setCursorPosition((await note.getBlocks())[0].content.from)
})

async function open(page) {
    await note.executeCommand('openQuickTools')
    await expect(quickDialog(page)).toBeVisible()
    await expect(search(page)).toBeFocused()
}

async function choose(page, id) {
    await search(page).fill(id)
    await search(page).press('Enter')
}

async function selectText(page, text, blockIndex = 0) {
    await page.evaluate(({ text, blockIndex }) => {
        const editor = window._heynote_editor
        const block = editor.getBlocks()[blockIndex]
        const content = editor.view.state.sliceDoc(block.content.from, block.content.to)
        const index = content.indexOf(text)
        if (index < 0) throw new Error('Test selection text not found')
        editor.view.dispatch({ selection: { anchor: block.content.from + index, head: block.content.from + index + text.length } })
        editor.view.focus()
    }, { text, blockIndex })
}

test('Cmd/Ctrl+B applies an encoding immediately and keeps the transformed selection', async ({ page }) => {
    await selectText(page, 'hello')
    await page.keyboard.press(note.agnosticKey('Mod+b'))
    await expect(quickDialog(page)).toBeVisible()
    await choose(page, 'base64-encode')
    await expect(quickDialog(page)).toBeHidden()
    await expect(fullDialog(page)).toBeHidden()
    expect(await note.getBlockContent(0)).toBe('before aGVsbG8= after')
    expect(await note.getBlockContent(1)).toBe('Keep this block')
    await note.expectSelectionContent('aGVsbG8=')
    await expect(page.locator('.cm-content')).toBeFocused()
    await note.executeCommand('undo')
    expect(await note.getBlockContent(0)).toBe('before hello after')
})

test('contextual Format uses the current block when there is no selection', async ({ page }) => {
    await note.setContent('\n∞∞∞text\n{"z":1,"n":9007199254740993}\n∞∞∞text\nKeep this block')
    await note.setCursorPosition((await note.getBlocks())[0].content.from)
    await open(page)
    await search(page).fill('format')
    await expect(page.getByRole('option', { name: 'Format selection / block', exact: true })).toHaveAttribute('aria-selected', 'true')
    await search(page).press('Enter')
    await expect(quickDialog(page)).toBeHidden()
    const formatted = await note.getBlockContent(0)
    expect(formatted).toContain('\n  "z": 1')
    expect(formatted).toContain('9007199254740993')
    expect(await note.getBlockContent(1)).toBe('Keep this block')
    expect((await note.getBlocks()).length).toBe(2)
})

test('direct quick commands and repeat act on the new selection', async ({ page }) => {
    await selectText(page, 'hello')
    await note.executeCommand('quick:uppercase')
    await expect.poll(() => note.getBlockContent(0)).toBe('before HELLO after')
    await expect(quickDialog(page)).toBeHidden()
    await selectText(page, 'Keep', 1)
    await page.keyboard.press(note.agnosticKey('Mod+Shift+b'))
    await expect.poll(() => note.getBlockContent(1)).toBe('KEEP this block')
    expect(await note.getBlockContent(0)).toBe('before HELLO after')
    await note.expectSelectionContent('KEEP')
    await expect(fullDialog(page)).toBeHidden()
})

test('cross-block actions preserve block boundaries and undo together', async ({ page }) => {
    const blocks = await note.getBlocks()
    await page.evaluate(({ from, to }) => window._heynote_editor.view.dispatch({ selection: { anchor: from, head: to } }), {
        from: blocks[0].content.from, to: blocks[1].content.to,
    })
    await open(page)
    await choose(page, 'uppercase')
    await expect(quickDialog(page)).toBeHidden()
    expect(await note.getBlockContent(0)).toBe('BEFORE HELLO AFTER')
    expect(await note.getBlockContent(1)).toBe('KEEP THIS BLOCK')
    expect((await note.getBlocks()).length).toBe(2)
    await note.executeCommand('undo')
    expect(await note.getBlockContent(0)).toBe('before hello after')
    expect(await note.getBlockContent(1)).toBe('Keep this block')
})

test('disjoint selections retain a backward primary range after their lengths change', async ({ page }) => {
    await page.evaluate(() => {
        const editor = window._heynote_editor
        const blocks = editor.getBlocks()
        const Selection = editor.view.state.selection.constructor
        editor.view.dispatch({ selection: Selection.create([
            Selection.range(blocks[0].content.from + 7, blocks[0].content.from + 12),
            Selection.range(blocks[1].content.from + 4, blocks[1].content.from),
        ], 1) })
    })
    await note.executeCommand('quick:base64-encode')
    await expect.poll(() => note.getBlockContent(1)).toBe('S2VlcA== this block')
    expect(await note.getBlockContent(0)).toBe('before aGVsbG8= after')
    expect(await page.evaluate(() => {
        const state = window._heynote_editor.view.state
        return state.selection.ranges.map(range => state.sliceDoc(range.from, range.to))
    })).toEqual(['aGVsbG8=', 'S2VlcA=='])
    expect(await page.evaluate(() => {
        const selection = window._heynote_editor.view.state.selection
        return { mainIndex: selection.mainIndex, backward: selection.main.anchor > selection.main.head }
    })).toEqual({ mainIndex: 1, backward: true })
    await note.executeCommand('undo')
    expect(await note.getBlockContent(0)).toBe('before hello after')
    expect(await note.getBlockContent(1)).toBe('Keep this block')
})

test('mixed-language formatting is atomic when a later language has invalid syntax', async ({ page }) => {
    await note.setContent('\n∞∞∞json\n{"a":1}\n∞∞∞javascript\nconst value = ;')
    const original = await note.getContent()
    const blocks = await note.getBlocks()
    await page.evaluate(({ from, to }) => window._heynote_editor.view.dispatch({ selection: { anchor: from, head: to } }), {
        from: blocks[0].content.from, to: blocks[1].content.to,
    })
    await open(page)
    await search(page).fill('format')
    await search(page).press('Enter')
    await expect(quickDialog(page).getByRole('alert')).toBeVisible()
    expect(await note.getContent()).toBe(original)
})

test('malformed input reports an inline error without editing the note', async ({ page }) => {
    await note.setContent('\n∞∞∞text\n%%%')
    await note.setCursorPosition((await note.getBlocks())[0].content.from)
    await open(page)
    await choose(page, 'base64-decode')
    await expect(quickDialog(page).getByRole('alert')).toBeVisible()
    expect(await note.getBlockContent(0)).toBe('%%%')
    await expect(fullDialog(page)).toBeHidden()
    await search(page).press('Escape')
    await expect(quickDialog(page)).toBeHidden()
    await expect(page.locator('.cm-content')).toBeFocused()
})

test('Escape dismisses the picker without applying its highlighted action', async ({ page }) => {
    const original = await note.getContent()
    await open(page)
    await search(page).fill('uppercase')
    await search(page).press('Escape')
    await expect(quickDialog(page)).toBeHidden()
    expect(await note.getContent()).toBe(original)
    await expect(page.locator('.cm-content')).toBeFocused()
})

test('search resets a scrolled list and keyboard focus stays inside the picker', async ({ page }) => {
    await open(page)
    const actions = page.getByRole('listbox', { name: 'Quick actions', exact: true })
    await search(page).press('ArrowUp')
    await expect.poll(() => actions.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await search(page).fill('format')
    await expect.poll(() => actions.evaluate(element => element.scrollTop)).toBe(0)
    await expect(page.getByRole('option', { name: 'Format selection / block', exact: true })).toHaveAttribute('aria-selected', 'true')
    await quickDialog(page).getByRole('heading', { name: 'Quick tools', exact: true }).click()
    await page.keyboard.press('Shift+Tab')
    await expect(quickDialog(page).getByRole('button', { name: 'Open full tools', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(quickDialog(page).getByRole('button', { name: 'Close quick tools', exact: true })).toBeFocused()
})

test('a failed clicked action stays selected for an Enter retry', async ({ page }) => {
    await selectText(page, 'hello')
    await open(page)
    await search(page).fill('format')
    const formatter = page.getByRole('option', { name: 'Format JSON', exact: true })
    await formatter.click()
    await expect(quickDialog(page).getByRole('alert')).toBeVisible()
    const error = await quickDialog(page).getByRole('alert').textContent()
    await expect(formatter).toHaveAttribute('aria-selected', 'true')
    await expect(search(page)).toHaveAttribute('aria-activedescendant', 'quick-action-json-format')
    await expect(search(page)).toBeFocused()
    await search(page).press('Enter')
    await expect(quickDialog(page).getByRole('alert')).toHaveText(error)
    expect(await note.getBlockContent(0)).toBe('before hello after')
})

test('Shift+Enter and the full-tools button keep the preview workflow available', async ({ page }) => {
    await selectText(page, 'hello')
    await open(page)
    await search(page).fill('base64-encode')
    await search(page).press('Shift+Enter')
    await expect(quickDialog(page)).toBeHidden()
    await expect(fullDialog(page)).toBeVisible()
    await expect(fullDialog(page).getByRole('heading', { name: 'Base64 Encode', exact: true })).toBeVisible()
    await expect(page.getByLabel('Input', { exact: true })).toHaveValue('hello')
    await expect(page.getByLabel('Output', { exact: true })).toHaveValue('')
    expect(await note.getBlockContent(0)).toBe('before hello after')
    await page.getByRole('button', { name: 'Close developer tools' }).click()
    await open(page)
    await page.getByRole('button', { name: 'Open full tools', exact: true }).click()
    await expect(fullDialog(page)).toBeVisible()
    expect(await note.getBlockContent(0)).toBe('before hello after')
})

test('an externally changed note cannot receive an old quick result', async ({ page }) => {
    await selectText(page, 'hello')
    await open(page)
    await page.evaluate(() => {
        const editor = window._heynote_editor
        editor.view.dispatch({ changes: { from: editor.getBlocks()[0].content.from, insert: 'Updated ' } })
    })
    await choose(page, 'uppercase')
    await expect(quickDialog(page).getByRole('alert')).toContainText(/changed|reopen/i)
    expect(await note.getBlockContent(0)).toBe('Updated before hello after')
})

test('Escape cancels a pending worker and prevents a late edit', async ({ page }) => {
    let release
    const gate = new Promise(resolve => { release = resolve })
    // Delay the real module download, not the transformation. This makes the
    // cancellation timing deterministic even when the transformation is tiny.
    await page.route(/\/src\/tools\/worker\.js(?:\?|$)/, async route => {
        await gate
        try { await route.continue() } catch { /* The cancelled worker may already be gone. */ }
    })
    try {
        await selectText(page, 'hello')
        await open(page)
        await choose(page, 'base64-encode')
        await expect(quickDialog(page).getByRole('status')).toContainText('Applying')
        await page.keyboard.press('Escape')
        await expect(quickDialog(page)).toBeHidden()
        release()
        await page.unrouteAll({ behavior: 'wait' })
        await note.executeCommand('quick:uppercase')
        await expect.poll(() => note.getBlockContent(0)).toBe('before HELLO after')
        await expect(quickDialog(page)).toBeHidden()
        await note.executeCommand('undo')
        expect(await note.getBlockContent(0)).toBe('before hello after')
    } finally {
        release()
        await page.unrouteAll({ behavior: 'wait' })
    }
})
