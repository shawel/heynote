import { beforeEach, describe, expect, test, vi } from 'vitest'
import { isLocalBuildVersion } from '../../shared-utils/local-build.js'
import { UPDATE_CHECK_FOR_UPDATES, UPDATE_NOT_AVAILABLE_EVENT, UPDATE_START_DOWNLOAD, UPDATE_INSTALL_AND_RESTART } from '../../src/common/constants.js'

const state = vi.hoisted(() => ({
    version: '2.9.1', autoInstall: true, beta: false,
    handlers: new Map(),
    get: vi.fn(), set: vi.fn(), send: vi.fn(), forceQuit: vi.fn(),
    updater: { on: vi.fn(), checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn() },
}))

vi.mock('electron', () => ({
    app: { getVersion: () => state.version },
    dialog: {},
    ipcMain: { handle: (name, handler) => state.handlers.set(name, handler) },
}))
vi.mock('electron-updater', () => ({ autoUpdater: state.updater }))
vi.mock('../../electron/config', () => ({ default: { get: state.get, set: state.set } }))
vi.mock('../../electron/main/index', () => ({ setForceQuit: state.forceQuit }))

beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    state.handlers.clear()
    state.version = '2.9.1'
    state.autoInstall = true
    state.beta = false
    state.get.mockImplementation(key => key === 'settings.autoInstallUpdates' ? state.autoInstall : key === 'settings.allowBetaVersions' ? state.beta : undefined)
})

describe('My Local release identity and updater isolation', () => {
    test('detects only the designated prerelease in raw and displayed versions', () => {
        for (const version of ['2.9.1-my-local', '2.9.1-my-local (My Local)', '2.9.1-my-local.1', '2.9.1-my-local.2+abcdef', '2.9.1-my-local.1 (My Local)']) expect(isLocalBuildVersion(version)).toBe(true)
        for (const version of ['2.9.1', '2.9.1-beta.1', '2.9.1-my-locality.1', 'My Local', undefined]) expect(isLocalBuildVersion(version)).toBe(false)
    })

    test('labels local builds without showing inherited beta preferences', async () => {
        state.version = '2.9.1-my-local.1'
        state.beta = true
        const { getVersionString } = await import('../../electron/main/version.js')
        expect(getVersionString()).toBe('2.9.1-my-local.1 (My Local)')
        expect(state.handlers.get('getVersion')()).toBe('2.9.1-my-local.1 (My Local)')
        expect(state.set).not.toHaveBeenCalled()
    })

    test('preserves normal version and beta channel labeling', async () => {
        const { getVersionString } = await import('../../electron/main/version.js')
        expect(getVersionString()).toBe('2.9.1')
        state.beta = true
        expect(getVersionString()).toBe('2.9.1 (beta channel)')
    })

    test('blocks local checks, downloads and installation even with saved auto-install enabled', async () => {
        state.version = '2.9.1-my-local.1'
        const updater = await import('../../electron/main/auto-update.js')
        updater.initializeAutoUpdate({ webContents: { send: state.send } })
        updater.updateAutoInstallUpdates()
        expect(state.updater.autoDownload).toBe(false)
        expect(state.updater.autoInstallOnAppQuit).toBe(false)
        expect(state.updater.allowDowngrade).toBe(false)
        expect(updater.checkForUpdates()).toBe(false)
        state.handlers.get(UPDATE_CHECK_FOR_UPDATES)()
        expect(state.handlers.get(UPDATE_START_DOWNLOAD)()).toBe(false)
        expect(state.handlers.get(UPDATE_INSTALL_AND_RESTART)()).toBe(false)
        await new Promise(resolve => setImmediate(resolve))
        expect(state.send).toHaveBeenCalledWith(UPDATE_NOT_AVAILABLE_EVENT)
        expect(state.updater.checkForUpdates).not.toHaveBeenCalled()
        expect(state.updater.downloadUpdate).not.toHaveBeenCalled()
        expect(state.updater.quitAndInstall).not.toHaveBeenCalled()
        expect(state.forceQuit).not.toHaveBeenCalled()
        expect(state.set).not.toHaveBeenCalled()
    })

    test('preserves normal build update checks and installation preferences', async () => {
        const updater = await import('../../electron/main/auto-update.js')
        expect(state.updater.autoDownload).toBe(true)
        expect(state.updater.autoInstallOnAppQuit).toBe(true)
        state.autoInstall = false
        updater.updateAutoInstallUpdates()
        expect(state.updater.autoDownload).toBe(false)
        expect(state.updater.autoInstallOnAppQuit).toBe(false)
        state.handlers.get(UPDATE_CHECK_FOR_UPDATES)()
        state.handlers.get(UPDATE_START_DOWNLOAD)()
        state.handlers.get(UPDATE_INSTALL_AND_RESTART)()
        await new Promise(resolve => setImmediate(resolve))
        expect(state.updater.checkForUpdates).toHaveBeenCalledOnce()
        expect(state.updater.downloadUpdate).toHaveBeenCalledOnce()
        expect(state.updater.quitAndInstall).toHaveBeenCalledWith(true, true)
        expect(state.forceQuit).toHaveBeenCalledOnce()
        expect(state.set).not.toHaveBeenCalled()
    })
})
