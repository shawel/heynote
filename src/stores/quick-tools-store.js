import { defineStore } from 'pinia'
import { markRaw, toRaw } from 'vue'
import { captureToolInput, applyToolResults } from '../tools/editor.js'
import { startTool } from '../tools/client.js'
import { defaultOptions } from '../tools/registry.js'
import { getQuickTool, contextualFormatTool } from '../tools/quick-actions.js'
import { useToolsStore } from './tools-store.js'
import { useHeynoteStore } from './heynote-store.js'
import { useCompareStore } from './compare-store.js'

function savedLastAction() {
    try { return localStorage.getItem('heynote-last-quick-tool') || '' }
    catch { return '' }
}

export const useQuickToolsStore = defineStore('quick-tools', {
    state: () => ({
        visible: false,
        snapshot: null,
        busy: false,
        error: '',
        lastId: savedLastAction(),
        job: null,
        generation: 0,
    }),
    actions: {
        open(view) {
            this.cancel()
            this.error = ''
            this.snapshot = null
            useHeynoteStore().closeDialog()
            useToolsStore().close()
            useCompareStore().close()
            try { this.snapshot = markRaw(captureToolInput(view)) }
            catch (error) { this.error = error.message }
            this.visible = true
        },
        cancel() {
            this.generation++
            this.job?.cancel()
            this.job = null
            this.busy = false
        },
        close() {
            this.cancel()
            this.visible = false
            this.snapshot = null
            this.error = ''
        },
        runFormat() { return this.run('format') },
        async run(id) {
            if (this.busy) return
            this.error = ''
            const snapshot = this.snapshot
            const generation = ++this.generation
            this.busy = true
            try {
                if (!snapshot) throw new Error('Place the cursor in a note or select text first.')
                if (snapshot.view.state.readOnly) throw new Error('This buffer is read-only')
                if (toRaw(useHeynoteStore().currentEditor)?.view !== snapshot.view) throw new Error('The active note changed. Reopen Quick tools to use the current note.')
                if (snapshot.view.state.doc !== snapshot.doc) throw new Error('The note changed. Close and reopen Quick tools before applying a result.')
                if (snapshot.inputs.length > 100) throw new Error('Select at most 100 ranges')
                if (JSON.stringify(snapshot.inputs).length > 2 * 1024 * 1024) throw new Error('Input is limited to 2 MB per run')

                // Format mixed-language selections in separate groups, then apply
                // all results together. A failed group never leaves partial edits.
                const groups = new Map()
                snapshot.inputs.forEach((input, index) => {
                    const toolId = id === 'format' ? contextualFormatTool(input, snapshot.targets[index].language) : id
                    const tool = getQuickTool(toolId)
                    if (!tool) throw new Error('This tool needs options or a preview. Open it in Developer Tools.')
                    if (!groups.has(toolId)) groups.set(toolId, { tool, indexes: [] })
                    groups.get(toolId).indexes.push(index)
                })
                const results = new Array(snapshot.inputs.length)
                for (const [toolId, { tool, indexes }] of groups) {
                    const job = startTool(toolId, indexes.map(index => snapshot.inputs[index]), defaultOptions(tool))
                    this.job = markRaw(job)
                    const values = await job.promise
                    if (generation !== this.generation || !this.visible) return
                    indexes.forEach((index, offset) => { results[index] = values[offset] })
                }
                if (toRaw(useHeynoteStore().currentEditor)?.view !== snapshot.view) throw new Error('The active note changed. Reopen Quick tools to use the current note.')
                if (JSON.stringify(results).length > 8 * 1024 * 1024) throw new Error('Output exceeds the 8 MB limit')
                applyToolResults(snapshot, results, 'replace', { selectResults: snapshot.hasSelection })
                this.lastId = id
                try { localStorage.setItem('heynote-last-quick-tool', id) } catch { /* Optional preference. */ }
                for (const [toolId, { tool }] of groups) useToolsStore().record(toolId, defaultOptions(tool))
                this.close()
            } catch (error) {
                if (generation === this.generation) this.error = error.message || String(error)
            } finally {
                if (generation === this.generation) { this.busy = false; this.job = null }
            }
        },
        openFull(id) {
            const snapshot = this.snapshot
            if (!snapshot) return
            let toolId = id
            if (id === 'format') {
                try { toolId = contextualFormatTool(snapshot.inputs[0], snapshot.targets[0].language) }
                catch { toolId = '' }
            }
            this.close()
            useToolsStore().open(snapshot.view, toolId || '', false, snapshot)
        },
        openCompare() {
            const snapshot = this.snapshot
            this.close()
            useCompareStore().open(snapshot?.view, snapshot)
        },
        repeat(view) {
            const id = this.lastId
            this.open(view)
            if (id) return this.run(id)
        },
    },
})
