import { defineStore } from 'pinia'
import { captureToolInput } from '../tools/editor.js'
import { LANGUAGES } from '../editor/languages.js'

// Comparison drafts are deliberately session-only and never written to notes
// or preferences. Source snapshots are copied, not kept as live editor targets.
export const useCompareStore = defineStore('compare', {
    state: () => ({ visible: false, left: '', right: '', leftLabel: 'Original', rightLabel: 'Modified', language: 'text', error: '' }),
    actions: {
        open(view, sourceSnapshot = null) {
            this.close()
            try {
                const snapshot = sourceSnapshot || (view ? captureToolInput(view) : null)
                if (snapshot?.inputs.length > 2) throw new Error('Select one or two text ranges to compare, or load files into the empty panes.')
                this.left = snapshot?.inputs[0] || ''
                this.right = snapshot?.inputs[1] || ''
                this.leftLabel = snapshot?.hasSelection ? 'Selection 1' : snapshot ? 'Current block' : 'Original'
                this.rightLabel = snapshot?.inputs.length === 2 ? 'Selection 2' : 'Modified'
                const language = String(snapshot?.targets[0]?.language || '').toLowerCase()
                this.language = LANGUAGES.find(item => item.token === language || item.name.toLowerCase() === language)?.token || 'text'
            } catch (error) { this.error = error.message }
            this.visible = true
        },
        close() {
            this.$patch({ visible: false, left: '', right: '', leftLabel: 'Original', rightLabel: 'Modified', language: 'text', error: '' })
        },
    },
})
