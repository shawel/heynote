import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { HeynotePage } from './test-utils.js'

test('packaged My Local keeps app identity, disables updates, and runs tools', { tag: '@e2e' }, async () => {
    const bundle = process.env.HEYNOTE_LOCAL_APP
    test.skip(!bundle, 'Set HEYNOTE_LOCAL_APP to the built Heynote.app bundle.')
    test.setTimeout(60000)
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'heynote-local-package-'))
    const configPath = path.join(directory, 'config.json')
    const savedUpdatePreferences = { autoUpdate: true, autoInstallUpdates: true, allowBetaVersions: true }
    const readSavedSettings = async () => JSON.parse(await fs.readFile(configPath, 'utf8')).settings
    let app
    try {
        await fs.writeFile(configPath, JSON.stringify({ settings: savedUpdatePreferences }))
        app = await electron.launch({
            executablePath: path.join(bundle, 'Contents/MacOS/Heynote'),
            env: { ...process.env, HEYNOTE_TEST_USER_DATA_DIR: directory },
        })
        const page = await app.firstWindow()
        const note = new HeynotePage(page)
        await expect(page.locator('.cm-editor')).toBeVisible()
        expect(await app.evaluate(({ app }) => ({ name: app.getName(), version: app.getVersion(), userData: app.getPath('userData') }))).toEqual({
            name: 'Heynote', version: expect.stringMatching(/^\d+\.\d+\.\d+-my-local\.\d+$/), userData: directory,
        })
        const version = await page.evaluate(() => window.heynote.getVersion())
        expect(version).toContain('(My Local)')
        await expect(page.locator('.update-status-block')).toHaveText('My Local')
        await expect(page.locator('.update-status-block')).not.toHaveClass(/clickable/)
        await expect(page.locator('.update-status-block .spinning')).toHaveCount(0)

        // Exercise all updater IPC entry points without starting network checks,
        // downloads, or an installation, even with saved preferences enabled.
        const settingsBefore = await readSavedSettings()
        expect(settingsBefore).toMatchObject(savedUpdatePreferences)
        await page.evaluate(async () => {
            window.heynote.autoUpdate.checkForUpdates()
            window.heynote.autoUpdate.startDownload()
            window.heynote.autoUpdate.installAndRestart()
            // The updater bridge methods do not return their IPC promises.
            // Await a subsequent round trip before checking persisted settings.
            await window.heynote.getVersion()
        })
        await expect(page.locator('.cm-editor')).toBeVisible()
        expect(await readSavedSettings()).toEqual(settingsBefore)

        await page.locator('.status-block.settings').click()
        await page.locator('.sidebar li.tab-updates').click()
        await expect(page.getByText(version, { exact: true })).toBeVisible()
        await expect(page.getByText('This build uses manual updates.', { exact: false })).toBeVisible()
        await expect(page.getByText('Periodically check for new updates', { exact: true })).toHaveCount(0)
        await expect(page.getByText('Automatically install new updates', { exact: true })).toHaveCount(0)
        await expect(page.getByText('Use beta versions of Heynote', { exact: true })).toHaveCount(0)
        await page.screenshot({ path: '/private/tmp/heynote-my-local-version.png' })
        await page.locator('.sidebar li.tab-general').click()
        await expect(page.getByRole('heading', { name: 'Global Keyboard Shortcut', exact: true })).toBeVisible()
        await expect(page.getByLabel('Enable Global Hotkey', { exact: true })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Window / Application', exact: true })).toBeVisible()
        await expect(page.getByLabel('Show in dock', { exact: true })).toBeVisible()
        await page.locator('.settings .bottom-bar .close').click()
        expect(await readSavedSettings()).toEqual(settingsBefore)

        await note.setContent('\n∞∞∞text\nhello')
        await note.setCursorPosition((await note.getBlocks())[0].content.from)
        await note.executeCommand('quick:base64-encode')
        await expect.poll(() => note.getBlockContent(0)).toBe('aGVsbG8=')
        await note.executeCommand('undo')
        expect(await note.getBlockContent(0)).toBe('hello')

        const secret = 'Heynote packaged local JWT test key 0123456789'
        await note.executeCommand('tool:jwt-sign')
        await page.getByLabel('Input', { exact: true }).fill('{"sub":"local-build"}')
        await page.getByLabel('Secret / key', { exact: true }).fill(secret)
        await page.getByRole('button', { name: 'Run ·' }).click()
        await expect(page.getByRole('status')).toContainText('Result ready')
        const token = await page.getByLabel('Output', { exact: true }).inputValue()
        const [header, payload, signature] = token.split('.')
        expect(signature).toBe(createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url'))
        expect(await note.getBlockContent(0)).toBe('hello')
        await app.close()
        app = undefined
        expect(await readSavedSettings()).toEqual(settingsBefore)
    } finally {
        await app?.close()
        await fs.rm(directory, { recursive: true, force: true })
    }
})
