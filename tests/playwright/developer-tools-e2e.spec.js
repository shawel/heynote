import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { HeynotePage } from './test-utils.js'
import { UNDO_EVENT, SELECT_ALL_EVENT } from '../../src/common/constants.js'

test('desktop full and quick tools use production workers, keyboard shortcuts, and native undo', { tag: '@e2e' }, async () => {
    test.setTimeout(90000)
    const build = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { encoding: 'utf8', env: process.env })
    expect(build.status, build.stderr).toBe(0)
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'heynote-tools-e2e-'))
    let app
    try {
        app = await electron.launch({ args: ['--no-sandbox', 'tests/playwright/electron-runner.cjs'], env: { ...process.env, HEYNOTE_TEST_USER_DATA_DIR: directory } })
        const page = await app.firstWindow()
        const note = new HeynotePage(page)
        await expect(page.locator('.cm-editor')).toBeVisible()
        await note.setContent('\n∞∞∞text\nOriginal note')
        await note.setCursorPosition((await note.getBlocks())[0].content.from)
        await note.executeCommand('tool:base64-encode')
        const input = page.getByLabel('Input', { exact: true })
        await input.fill('abc')
        await input.press('End')
        await input.pressSequentially('X')
        await app.evaluate(({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0].webContents.send(event), UNDO_EVENT)
        await expect(input).toHaveValue('abc')
        expect(await note.getBlockContent(0)).toBe('Original note')
        await app.evaluate(({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0].webContents.send(event), SELECT_ALL_EVENT)
        expect(await input.evaluate(element => [element.selectionStart, element.selectionEnd])).toEqual([0, 3])
        await page.getByRole('button', { name: 'Run ·' }).click()
        await expect(page.getByRole('status')).toContainText('Result ready', { timeout: 20000 })
        await expect(page.getByLabel('Output', { exact: true })).toHaveValue('YWJj')
        await page.screenshot({ path: '/private/tmp/heynote-developer-tools-desktop.png' })
        await page.getByRole('button', { name: 'Insert new block' }).click()
        expect(await note.getBlockContent(0)).toBe('Original note')
        expect(await note.getBlockContent(1)).toBe('YWJj')
        await note.executeCommand('tool:markdown-preview')
        await page.getByLabel('Input', { exact: true }).fill('# Local preview')
        await page.getByRole('button', { name: 'Run ·' }).click()
        await expect(page.frameLocator('iframe[title="Tool preview"]').getByRole('heading', { name: 'Local preview' })).toBeVisible()
        await page.getByRole('button', { name: 'Close developer tools' }).click()

        await note.setContent('\n∞∞∞text\nbefore hello after')
        const from = (await note.getBlocks())[0].content.from + 7
        await page.evaluate(from => {
            window._heynote_editor.view.dispatch({ selection: { anchor: from, head: from + 5 } })
            window._heynote_editor.view.focus()
        }, from)
        await page.keyboard.press(note.agnosticKey('Mod+b'))
        const quick = page.getByRole('dialog', { name: 'Quick tools', exact: true })
        const search = page.getByRole('combobox', { name: 'Search quick tools' })
        await expect(quick).toBeVisible()
        await search.fill('base64')
        await page.screenshot({ path: '/private/tmp/heynote-quick-tools-desktop.png' })
        await search.fill('base64-encode')
        await search.press('Enter')
        await expect(quick).toBeHidden()
        expect(await note.getBlockContent(0)).toBe('before aGVsbG8= after')
        await note.expectSelectionContent('aGVsbG8=')
        await app.evaluate(({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0].webContents.send(event), UNDO_EVENT)
        await expect.poll(() => note.getBlockContent(0)).toBe('before hello after')

        // Exercise the new lazy formatter chunks from the packaged file:// build.
        for (const [language, input, output] of [
            ['javascript', 'const view=<div>Hello</div>', 'const view = <div>Hello</div>;\n'],
            ['typescript', 'const value:number=1', 'const value: number = 1;\n'],
            ['markdown', '#   Heading\n\n* one', '# Heading\n\n- one\n'],
            ['yaml', 'values: [one,two]', 'values: [one, two]\n'],
        ]) {
            await note.setContent(`\n∞∞∞${language}\n${input}`)
            await note.setCursorPosition((await note.getBlocks())[0].content.from)
            await note.executeCommand('quick:format')
            await expect(quick).toBeHidden({ timeout: 20000 })
            await expect.poll(() => note.getBlockContent(0)).toBe(output)
        }
    } finally {
        await app?.close()
        await fs.rm(directory, { recursive: true, force: true })
    }
})
