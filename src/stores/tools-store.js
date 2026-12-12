import { defineStore } from 'pinia'
import { markRaw } from 'vue'
import { captureToolInput } from '../tools/editor.js'
import { toolMap } from '../tools/registry.js'

function savedPreferences() {
    try { return JSON.parse(localStorage.getItem('heynote-tool-preferences') || '{}') || {} }
    catch { return {} }
}
const saved = savedPreferences()

export const useToolsStore = defineStore('developer-tools', {
    state: () => ({
        visible: false,
        selectedId: '',
        snapshot: null,
        error: '',
        favorites: Array.isArray(saved.favorites) ? saved.favorites : [],
        recent: Array.isArray(saved.recent) ? saved.recent : [],
        last: saved.last || null,
        lastOptions: {},
        restoreLastOptions: false,
        autoRun: false,
    }),
    actions: {
        open(view, id = '', autoRun = false, sourceSnapshot = null) {
            this.error = ''
            try { this.snapshot = markRaw(sourceSnapshot || captureToolInput(view)) }
            catch (error) { this.snapshot = null; this.error = error.message }
            this.selectedId = id
            this.restoreLastOptions = autoRun
            this.autoRun = autoRun && !toolMap.get(id)?.options?.some(option => option.sensitive)
            this.visible = true
        },
        close() { this.visible = false; this.snapshot = null },
        toggleFavorite(id) {
            this.favorites = this.favorites.includes(id) ? this.favorites.filter(value => value !== id) : [...this.favorites, id]
            this.persist()
        },
        record(id, options) {
            this.recent = [id, ...this.recent.filter(value => value !== id)].slice(0, 12)
            // Keep only declared, non-sensitive options for session repeat.
            // Keys, inputs and outputs never enter tool preferences.
            this.last = { id }
            this.lastOptions = Object.fromEntries((toolMap.get(id)?.options || [])
                .filter(option => !option.sensitive && Object.hasOwn(options, option.key))
                .map(option => [option.key, options[option.key]]))
            this.persist()
        },
        persist() {
            try { localStorage.setItem('heynote-tool-preferences', JSON.stringify({ favorites: this.favorites, recent: this.recent, last: this.last })) }
            catch { /* Tools still work if storage is unavailable. */ }
        },
    },
})
