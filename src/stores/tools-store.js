import { defineStore } from 'pinia'
import { markRaw } from 'vue'
import { captureToolInput } from '../tools/editor.js'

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
        autoRun: false,
    }),
    actions: {
        open(view, id = '', autoRun = false, sourceSnapshot = null) {
            this.error = ''
            try { this.snapshot = markRaw(sourceSnapshot || captureToolInput(view)) }
            catch (error) { this.snapshot = null; this.error = error.message }
            this.selectedId = id
            this.autoRun = autoRun
            this.visible = true
        },
        close() { this.visible = false; this.snapshot = null },
        toggleFavorite(id) {
            this.favorites = this.favorites.includes(id) ? this.favorites.filter(value => value !== id) : [...this.favorites, id]
            this.persist()
        },
        record(id, options) {
            this.recent = [id, ...this.recent.filter(value => value !== id)].slice(0, 12)
            // Inputs and outputs are never persisted in tool preferences.
            this.last = { id }
            this.lastOptions = { ...options }
            this.persist()
        },
        persist() {
            try { localStorage.setItem('heynote-tool-preferences', JSON.stringify({ favorites: this.favorites, recent: this.recent, last: this.last })) }
            catch { /* Tools still work if storage is unavailable. */ }
        },
    },
})
