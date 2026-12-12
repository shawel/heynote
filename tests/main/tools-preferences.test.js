import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { toolMap } from '../../src/tools/registry.js'

// Store tests provide an editor snapshot; editor selection behavior is covered
// by the browser suites and does not need a DOM in these preference checks.
vi.mock('../../src/tools/editor.js', () => ({ captureToolInput: vi.fn() }))
import { useToolsStore } from '../../src/stores/tools-store.js'

const id = 'sensitive-preference-fixture'
let preferences

beforeEach(() => {
    setActivePinia(createPinia())
    preferences = new Map()
    vi.stubGlobal('localStorage', {
        getItem: key => preferences.get(key) ?? null,
        setItem: (key, value) => preferences.set(key, value),
    })
    toolMap.set(id, { id, options: [
        { key: 'algorithm', type: 'select', default: 'HS256' },
        { key: 'key', type: 'textarea', default: '', sensitive: true },
        { key: 'secondKey', type: 'textarea', default: '', sensitive: true },
    ] })
})

afterEach(() => {
    toolMap.delete(id)
    vi.unstubAllGlobals()
})

describe('developer tool session preferences', () => {
    test('retains declared public options but never stores keys or unknown fields', () => {
        const store = useToolsStore()
        store.record(id, {
            algorithm: 'HS512', key: 'private material', secondKey: 'another secret',
            input: 'sensitive payload', unexpected: 'not a declared option',
        })
        expect(store.lastOptions).toEqual({ algorithm: 'HS512' })
        expect(store.last).toEqual({ id })
        expect(store.recent).toEqual([id])
        expect(JSON.parse(preferences.get('heynote-tool-preferences'))).toEqual({
            favorites: [], recent: [id], last: { id },
        })
        expect(JSON.stringify(store.$state)).not.toMatch(/private material|another secret|sensitive payload|not a declared option/)
    })

    test('repeat restores non-secret options without automatically running a sensitive tool', () => {
        const store = useToolsStore()
        store.record(id, { algorithm: 'HS512', key: 'private material' })
        store.open({}, id, true, { inputs: ['new input'] })
        expect(store.visible).toBe(true)
        expect(store.selectedId).toBe(id)
        expect(store.restoreLastOptions).toBe(true)
        expect(store.autoRun).toBe(false)
        expect(store.lastOptions).toEqual({ algorithm: 'HS512' })
        store.close()
        store.open({}, id, false, { inputs: ['another input'] })
        expect(store.restoreLastOptions).toBe(false)
        expect(store.autoRun).toBe(false)
    })

    test('ordinary tools still repeat with their last options and auto-run', () => {
        const store = useToolsStore()
        store.record('regex-replace', { pattern: 'cat', flags: 'gi', replacement: 'dog' })
        store.open({}, 'regex-replace', true, { inputs: ['cat'] })
        expect(store.lastOptions).toEqual({ pattern: 'cat', flags: 'gi', replacement: 'dog' })
        expect(store.restoreLastOptions).toBe(true)
        expect(store.autoRun).toBe(true)
        expect(preferences.get('heynote-tool-preferences')).not.toContain('replacement')
    })
})
