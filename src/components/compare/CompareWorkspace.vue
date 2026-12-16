<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorState, Transaction } from '@codemirror/state'
import { EditorView, drawSelection, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view'
import { defaultKeymap, history, historyField, historyKeymap, isolateHistory, redo, undo } from '@codemirror/commands'
import { closeSearchPanel, getSearchQuery, openSearchPanel, search, searchKeymap, searchPanelOpen, setSearchQuery } from '@codemirror/search'
import { Change, MergeView, unifiedMergeView, uncollapseUnchanged } from '@codemirror/merge'
import { useCompareStore } from '../../stores/compare-store.js'
import { useSettingsStore } from '../../stores/settings-store.js'
import { CompareClient } from '../../compare/client.js'
import { comparisonLanguages, comparisonLanguage, filenameLanguage } from '../../compare/editor-languages.js'
import { comparisonEditorTheme } from '../../compare/editor-theme.js'
import { heynoteLight } from '../../editor/theme/light.js'
import { heynoteDark } from '../../editor/theme/dark.js'

const store = useCompareStore()
if (!comparisonLanguages.some(([token]) => token === store.language)) store.language = 'text'
const settings = useSettingsStore()
const client = new CompareClient()
const exportClient = new CompareClient()
const dialog = ref(null), rawHost = ref(null), previewHost = ref(null), unifiedHost = ref(null)
const mode = ref('text'), layout = ref('split'), format = ref(false), ignoreWhitespace = ref(false), ignoreLineEndings = ref(false)
const wrap = ref(false), collapse = ref(false), syncScroll = ref(true), filter = ref('')
const busy = ref(false), error = ref(store.error || ''), notice = ref(''), result = ref(null), activeChange = ref(0)
const exporting = ref(false), dropSide = ref('')
let rawMerge, previewMerge, unified, timer, noticeTimer, compositionTimer, revision = 0, disposed = false, composing = false, pendingRender = false
let lastSide = 'right', scrollLock = false, navigating = false
const sourceRequests = { left: 0, right: 0 }
const maxBytes = 2 * 1024 * 1024
const supportedFormat = new Set(['json', 'javascript', 'jsx', 'typescript', 'tsx', 'html', 'xml', 'css', 'sql', 'markdown', 'yaml'])
const canFormat = computed(() => mode.value === 'json' || supportedFormat.has(store.language))
const hunks = computed(() => result.value?.hunks || [])
const canMerge = computed(() => !busy.value && !error.value && !format.value && !ignoreWhitespace.value && !ignoreLineEndings.value && mode.value === 'text' && layout.value === 'split' && !!hunks.value.length)
const ready = computed(() => !!result.value && !busy.value && !error.value)
const status = computed(() => busy.value ? 'Comparing…' : error.value ? 'Comparison unavailable' : !result.value ? 'Ready to compare' : result.value.summary.identical ? 'No differences' : `${result.value.summary.changes} ${result.value.summary.changes === 1 ? 'change' : 'changes'}`)
const jsonChanges = computed(() => (ready.value ? result.value?.jsonChanges || [] : []).filter(change => !filter.value || `${change.path} ${change.kind} ${change.before} ${change.after}`.toLowerCase().includes(filter.value.toLowerCase())))
const kinds = { added: 'Added', removed: 'Removed', changed: 'Changed', 'type-changed': 'Type changed' }

function announce(message) { notice.value = message; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { notice.value = '' }, 3000) }
function viewFor(side) { return side === 'left' ? rawMerge?.a : rawMerge?.b }
function extensions(side, readonly = false, previous = null) {
    return [
        EditorState.lineSeparator.of('\n'), lineNumbers(), highlightSpecialChars(), drawSelection(), history(),
        previous ? historyField.init(() => previous.field(historyField)) : [],
        keymap.of([...historyKeymap, ...searchKeymap, ...defaultKeymap]), search({ top: true }),
        comparisonLanguage(mode.value === 'json' ? 'json' : store.language),
        settings.theme === 'dark' ? heynoteDark : heynoteLight, comparisonEditorTheme,
        wrap.value ? EditorView.lineWrapping : [], EditorState.readOnly.of(readonly), EditorView.editable.of(!readonly),
        EditorView.contentAttributes.of({ 'aria-label': side === 'unified' ? 'Unified comparison' : `${side === 'left' ? 'Left' : 'Right'} ${readonly ? 'formatted comparison' : 'comparison'}`, 'aria-multiline': 'true', role: 'textbox', spellcheck: 'false' }),
        EditorView.domEventHandlers({
            focus: () => { if (side !== 'unified') lastSide = side },
            compositionstart: () => { composing = true },
            compositionend: () => {
                composing = false
                clearTimeout(compositionTimer)
                compositionTimer = setTimeout(() => {
                    if (pendingRender && !disposed && !composing) { pendingRender = false; if (ready.value) renderResult() }
                }, 0)
            },
        }),
        !readonly ? EditorView.updateListener.of(update => {
            if (update.docChanged) { sourceRequests[side]++; store[side] = update.state.doc.toString() }
            if (update.selectionSet && !navigating && !busy.value && hunks.value.length) {
                const pos = update.state.selection.main.head
                const key = side === 'left' ? 'fromA' : 'fromB'
                const end = side === 'left' ? 'toA' : 'toB'
                const contains = hunks.value.findIndex(change => change[key] <= pos && change[end] >= pos)
                const next = contains >= 0 ? contains : hunks.value.findIndex(change => change[key] >= pos)
                activeChange.value = next < 0 ? hunks.value.length - 1 : next
            }
        }) : [],
    ]
}

function diffConfig(comparison) {
    const changes = (comparison?.changes || []).map(change => new Change(change.fromA, change.toA, change.fromB, change.toB))
    // Edits invalidate this worker result immediately. Never run an expensive
    // fallback diff on the UI thread while the next calculation is pending.
    return { override: (a, b) => comparison && a === comparison.left && b === comparison.right ? changes : [] }
}
function collapseConfig() { return collapse.value ? { margin: 3, minSize: 8 } : undefined }
function bindScroll(merge) {
    for (const [source, target] of [[merge.a, merge.b], [merge.b, merge.a]]) {
        source.scrollDOM.addEventListener('scroll', () => {
            if (!syncScroll.value || scrollLock) return
            scrollLock = true
            target.scrollDOM.scrollTop = source.scrollDOM.scrollTop
            target.scrollDOM.scrollLeft = source.scrollDOM.scrollLeft
            requestAnimationFrame(() => { scrollLock = false })
        })
    }
}
function rememberSearch(view) {
    if (!view) return null
    const input = document.activeElement
    return { open: searchPanelOpen(view.state), query: getSearchQuery(view.state),
        inputName: input instanceof HTMLInputElement && view.dom.contains(input) ? input.name : null,
        from: input instanceof HTMLInputElement ? input.selectionStart : null,
        to: input instanceof HTMLInputElement ? input.selectionEnd : null }
}
function restoreSearch(view, saved) {
    if (!saved) return
    view.dispatch({ effects: setSearchQuery.of(saved.query) })
    if (saved.open) openSearchPanel(view)
}
function restoreSearchFocus(view, saved) {
    if (!saved) return
    if (saved.inputName !== null) {
        const input = [...view.dom.querySelectorAll('input')].find(element => element.name === saved.inputName)
        if (input) { input.focus(); if (saved.from !== null && saved.to !== null && input.type !== 'checkbox') input.setSelectionRange(saved.from, saved.to) }
    }
}
function buildRaw(comparison = null) {
    const a = rawMerge?.a, b = rawMerge?.b
    const old = { a: a?.state, b: b?.state, focus: a?.hasFocus ? 'left' : b?.hasFocus ? 'right' : '',
        topA: a?.scrollDOM.scrollTop || 0, topB: b?.scrollDOM.scrollTop || 0, xA: a?.scrollDOM.scrollLeft || 0, xB: b?.scrollDOM.scrollLeft || 0,
        searchA: rememberSearch(a), searchB: rememberSearch(b), focusedElement: document.activeElement }
    rawMerge?.destroy()
    rawMerge = new MergeView({
        a: { doc: store.left, selection: old.a?.selection, extensions: extensions('left', false, old.a) },
        b: { doc: store.right, selection: old.b?.selection, extensions: extensions('right', false, old.b) },
        parent: rawHost.value, diffConfig: diffConfig(comparison), highlightChanges: true, gutter: true, collapseUnchanged: collapseConfig(),
    })
    rawMerge.a.scrollDOM.scrollTop = old.topA; rawMerge.b.scrollDOM.scrollTop = old.topB
    rawMerge.a.scrollDOM.scrollLeft = old.xA; rawMerge.b.scrollDOM.scrollLeft = old.xB
    bindScroll(rawMerge)
    restoreSearch(rawMerge.a, old.searchA); restoreSearch(rawMerge.b, old.searchB)
    if (old.searchA?.inputName !== null && old.searchA?.inputName !== undefined) restoreSearchFocus(rawMerge.a, old.searchA)
    else if (old.searchB?.inputName !== null && old.searchB?.inputName !== undefined) restoreSearchFocus(rawMerge.b, old.searchB)
    else if (old.focus) viewFor(old.focus)?.focus()
    else if (old.focusedElement?.isConnected) old.focusedElement.focus()
}
function renderResult() {
    if (disposed || !rawHost.value) return
    if (composing) { pendingRender = true; return }
    const comparison = ready.value ? result.value : null
    if (!format.value) buildRaw(comparison)
    previewMerge?.destroy(); previewMerge = undefined
    unified?.destroy(); unified = undefined
    if (format.value && comparison && layout.value === 'split') {
        previewMerge = new MergeView({
            a: { doc: comparison.left, extensions: extensions('left', true) },
            b: { doc: comparison.right, extensions: extensions('right', true) },
            parent: previewHost.value, diffConfig: diffConfig(comparison), collapseUnchanged: collapseConfig(),
        })
        bindScroll(previewMerge)
    }
    if (layout.value === 'unified' && comparison) {
        unified = new EditorView({
            parent: unifiedHost.value,
            state: EditorState.create({ doc: comparison.right, extensions: [extensions('unified', true), unifiedMergeView({
                original: EditorState.create({ doc: comparison.left, extensions: [EditorState.lineSeparator.of('\n')] }).doc,
                mergeControls: false, diffConfig: diffConfig(comparison), collapseUnchanged: collapseConfig(),
            })] }),
        })
    }
}
function schedule() {
    clearTimeout(timer); client.cancel(); revision++
    busy.value = true; error.value = ''; activeChange.value = 0
    timer = setTimeout(compare, 180)
}
async function compare() {
    const current = revision
    try {
        const comparison = await client.run({ left: store.left, right: store.right, mode: mode.value, language: store.language,
            format: format.value, ignoreWhitespace: ignoreWhitespace.value, ignoreLineEndings: ignoreLineEndings.value })
        if (disposed || current !== revision) return
        result.value = comparison; busy.value = false
        renderResult()
    } catch (failure) {
        if (disposed || current !== revision || failure.name === 'AbortError') return
        busy.value = false; result.value = null; error.value = failure.message || 'Unable to compare these inputs.'
        renderResult()
    }
}
function cancel() { clearTimeout(timer); revision++; client.cancel(); busy.value = false; result.value = null; error.value = 'Comparison cancelled. Edit either side or choose Retry.'; renderResult() }
function setSource(side, value, label) {
    if (new TextEncoder().encode(value).length > maxBytes) { error.value = 'Choose text smaller than 2 MiB per side.'; return }
    const unchanged = store[side] === value
    const view = viewFor(side)
    if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: 0 }, annotations: [Transaction.userEvent.of('input'), isolateHistory.of('full')] })
    else store[side] = value
    if (label) store[`${side}Label`] = label
    if (unchanged) schedule()
    if (!format.value && layout.value === 'split') view?.focus()
}
async function paste(side) {
    const request = ++sourceRequests[side]
    try { const text = await navigator.clipboard.readText(); if (!disposed && request === sourceRequests[side]) setSource(side, text, 'Pasted text') }
    catch { error.value = 'Clipboard unavailable. Paste directly into either editor.' }
}
async function load(side, file) {
    dropSide.value = ''
    if (!file) return
    const request = ++sourceRequests[side]
    if (file.size > maxBytes) { error.value = 'Choose a file smaller than 2 MiB per side.'; return }
    try {
        const bytes = await file.arrayBuffer()
        if (disposed || request !== sourceRequests[side]) return
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
        if (text.includes('\0')) throw new Error('binary')
        setSource(side, text, file.name)
        const language = filenameLanguage(file.name)
        if (language) store.language = language
    } catch { error.value = 'This file is not valid UTF-8 text. Choose a text or source-code file.' }
}
function fileChange(side, event) { load(side, event.target.files?.[0]); event.target.value = '' }
function drop(event, side) { event.preventDefault(); load(side, event.dataTransfer.files?.[0]) }
function editorDrag(event) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    const bounds = event.currentTarget.getBoundingClientRect()
    dropSide.value = event.clientX < bounds.left + bounds.width / 2 ? 'left' : 'right'
}
function editorDrop(event) {
    if (!event.dataTransfer.files.length) return
    event.preventDefault(); load(dropSide.value || lastSide, event.dataTransfer.files[0])
}
function swap() {
    const left = store.left, leftLabel = store.leftLabel
    setSource('left', store.right, store.rightLabel); setSource('right', left, leftLabel)
}
async function copy(side) { try { await navigator.clipboard.writeText(store[side]); announce(`${side === 'left' ? 'Left' : 'Right'} text copied`) } catch { error.value = 'Unable to copy. Select the text and copy it directly.' } }
function download(text, name, type = 'text/plain;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([text], { type })), link = document.createElement('a')
    link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function save(side) { const label = store[`${side}Label`]; download(store[side], /\.[\w]+$/.test(label) ? label : `${side}.${({ javascript: 'js', typescript: 'ts', markdown: 'md', python: 'py', text: 'txt' })[store.language] || store.language || 'txt'}`) }
async function exportPatch() {
    exporting.value = true
    try { download(await exportClient.exportPatch(store.left, store.right, store.leftLabel || 'left', store.rightLabel || 'right'), 'comparison.patch', 'text/x-diff;charset=utf-8') }
    catch (failure) { if (failure.name !== 'AbortError') error.value = failure.message }
    finally { if (!disposed) exporting.value = false }
}
function showChange(delta) {
    const changes = hunks.value
    if (!ready.value || !changes?.length) return
    activeChange.value = (activeChange.value + delta + changes.length) % changes.length
    const change = changes[activeChange.value], merge = format.value ? previewMerge : rawMerge
    navigating = true
    for (const [view, from, to] of layout.value === 'unified' ? [[unified, change.fromB, change.toB]] : [[merge?.a, change.fromA, change.toA], [merge?.b, change.fromB, change.toB]]) {
        if (!view) continue
        view.dispatch({ selection: { anchor: from, head: to }, effects: [uncollapseUnchanged.of(from), EditorView.scrollIntoView(from, { y: 'center' })] })
    }
    navigating = false
}
function copyChange(side) {
    if (!canMerge.value) return
    const change = hunks.value[activeChange.value]
    if (!change) return
    const view = viewFor(side), from = side === 'left' ? change.fromA : change.fromB, to = side === 'left' ? change.toA : change.toB
    const insert = side === 'left' ? store.right.slice(change.fromB, change.toB) : store.left.slice(change.fromA, change.toA)
    lastSide = side
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from, head: from + insert.length }, annotations: [Transaction.userEvent.of('input'), isolateHistory.of('full')], scrollIntoView: true })
    view.focus()
}
function undoSide(side) { lastSide = side; const view = viewFor(side); if (view) { undo(view); view.focus() } }
function nativeEdit(event) {
    const target = document.activeElement
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        event.detail === 'selectAll' ? target.select() : document.execCommand(event.detail)
        return
    }
    const view = [rawMerge?.a, rawMerge?.b, previewMerge?.a, previewMerge?.b, unified].find(editor => editor?.hasFocus) || viewFor(lastSide)
    if (!view) return
    if (event.detail === 'selectAll') view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
    else if (!format.value && layout.value === 'split') (event.detail === 'redo' ? redo : undo)(view)
}
function keydown(event) {
    if (event.isComposing) return
    if (event.key === 'Escape') {
        if (event.defaultPrevented) return
        const current = [rawMerge?.a, rawMerge?.b, previewMerge?.a, previewMerge?.b, unified].find(view => view?.dom.contains(document.activeElement))
        if (current && closeSearchPanel(current)) { event.preventDefault(); return }
        event.preventDefault(); store.close()
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && !event.defaultPrevented) {
        const view = layout.value === 'unified' ? unified : format.value ? (lastSide === 'left' ? previewMerge?.a : previewMerge?.b) : viewFor(lastSide)
        if (view) { event.preventDefault(); openSearchPanel(view) }
    } else if (event.key === 'F7') { event.preventDefault(); showChange(event.shiftKey ? -1 : 1) }
    else if (event.key === 'Tab') {
        const elements = [...dialog.value.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [contenteditable="true"], [tabindex="0"]')].filter(element => element.offsetParent !== null)
        const index = elements.indexOf(document.activeElement)
        if ((event.shiftKey && index <= 0) || (!event.shiftKey && (index < 0 || index === elements.length - 1))) { event.preventDefault(); (event.shiftKey ? elements.at(-1) : elements[0])?.focus() }
    }
}
watch(() => [store.left, store.right, store.language, mode.value, format.value, ignoreWhitespace.value, ignoreLineEndings.value], schedule, { flush: 'sync' })
watch(() => [layout.value, wrap.value, collapse.value, settings.theme], async () => { await nextTick(); renderResult() })
watch(mode, value => { if (value === 'json') { store.language = 'json'; layout.value = 'split'; wrap.value = true } })
watch(canFormat, value => { if (!value) format.value = false })
onMounted(async () => {
    await nextTick(); buildRaw(); rawMerge.b.focus(); if (!store.error) schedule()
    window.addEventListener('heynote:compare-edit', nativeEdit)
})
onBeforeUnmount(() => {
    disposed = true; revision++; clearTimeout(timer); clearTimeout(noticeTimer); clearTimeout(compositionTimer)
    client.dispose(); exportClient.dispose(); rawMerge?.destroy(); previewMerge?.destroy(); unified?.destroy()
    window.removeEventListener('heynote:compare-edit', nativeEdit)
})
</script>

<template>
    <div class="compare-backdrop">
        <section ref="dialog" class="compare-workspace" role="dialog" aria-modal="true" aria-label="Compare" @keydown.stop="keydown">
            <header class="compare-header">
                <div class="compare-title"><span class="compare-symbol" aria-hidden="true">⇄</span><div><h1>Compare</h1><p>Files, snippets, and everything in between.</p></div></div>
                <div class="header-actions"><button @click="swap" title="Swap left and right">Swap sides</button><button :disabled="exporting" @click="exportPatch">{{ exporting ? 'Exporting…' : 'Export patch' }}</button><button class="close-compare" aria-label="Close compare" @click="store.close()">Esc <span aria-hidden="true">×</span></button></div>
            </header>
            <div class="compare-toolbar">
                <label>Mode <select v-model="mode" aria-label="Comparison mode"><option value="text">Text</option><option value="json">JSON structure</option></select></label>
                <label>View <select v-model="layout" aria-label="Diff layout"><option value="split">Side by side</option><option value="unified">Unified</option></select></label>
                <label>Language <select v-model="store.language" aria-label="Comparison language" :disabled="mode === 'json'"><option v-for="[id, name] in comparisonLanguages" :key="id" :value="id">{{ name }}</option></select></label>
                <span class="toolbar-divider"></span>
                <label :title="canFormat ? 'Compare formatted copies while keeping your originals' : 'Choose a supported language to format'"><input type="checkbox" v-model="format" :disabled="!canFormat">Format before comparing</label>
                <label><input type="checkbox" v-model="wrap">Wrap lines</label>
                <label><input type="checkbox" v-model="collapse">Collapse unchanged</label>
            </div>
            <div class="compare-options">
                <div><label><input type="checkbox" v-model="ignoreWhitespace" :disabled="mode === 'json'">Ignore spaces and tabs</label><label><input type="checkbox" v-model="ignoreLineEndings" :disabled="mode === 'json'">Ignore line endings</label><label><input type="checkbox" v-model="syncScroll" :disabled="layout !== 'split'">Sync scrolling</label></div>
                <span v-if="format" class="preview-label">Formatted preview · originals preserved</span><span v-else-if="layout === 'unified'" class="preview-label">Unified preview · edit in side-by-side view</span><span v-else class="preview-label">Edit either side to compare</span>
            </div>
            <div class="side-headers">
                <div v-for="side in ['left', 'right']" :key="side" class="side-heading" :class="[side, { dragging: dropSide === side }]" @dragover.prevent="dropSide = side" @dragleave="dropSide = ''" @drop="drop($event, side)">
                    <div class="source-name"><span class="side-badge">{{ side === 'left' ? 'A' : 'B' }}</span><strong :title="store[`${side}Label`]">{{ store[`${side}Label`] || (side === 'left' ? 'Original' : 'Modified') }}</strong><small>{{ side === 'left' ? 'Left' : 'Right' }}</small></div>
                    <div class="source-actions">
                        <button :aria-label="`Paste ${side}`" @click="paste(side)">Paste</button>
                        <label class="file-button">Load file<input type="file" :aria-label="`Load ${side} file`" @change="fileChange(side, $event)"></label>
                        <button :aria-label="`Copy ${side}`" @click="copy(side)">Copy</button><button :aria-label="`Save ${side}`" @click="save(side)">Save</button>
                        <button :aria-label="`Undo ${side}`" :disabled="format || layout !== 'split'" @click="undoSide(side)" title="Undo edits on this side">↶</button>
                    </div>
                </div>
            </div>
            <div class="comparison-area" :class="{ 'with-json': mode === 'json' }" :aria-busy="busy" @dragover="editorDrag" @drop="editorDrop">
                <div v-show="layout === 'split' && !format" ref="rawHost" class="compare-editors raw-editors"></div>
                <div v-show="layout === 'split' && format" ref="previewHost" class="compare-editors preview-editors"></div>
                <div v-show="layout === 'unified'" ref="unifiedHost" class="compare-editors unified-editor"></div>
                <div v-if="(format || layout === 'unified') && !result" class="preview-empty">{{ busy ? 'Preparing comparison…' : 'A preview will appear when both inputs can be compared.' }}</div>
            </div>
            <section v-if="mode === 'json'" class="json-panel" aria-label="JSON changes">
                <div class="json-panel-header"><div><strong>Changed values</strong><span>Object key order ignored · arrays compared by position</span></div><input v-model="filter" aria-label="Filter JSON changes" placeholder="Filter paths or values…" type="search"></div>
                <div class="json-table-wrap">
                    <table data-testid="json-changes"><thead><tr><th>Path</th><th>Change</th><th>Left</th><th>Right</th></tr></thead><tbody>
                        <tr v-for="change in jsonChanges" :key="change.path" :class="change.kind"><td><code>{{ change.path }}</code></td><td><span class="change-kind">{{ kinds[change.kind] }}</span></td><td><small>{{ change.beforeType }}</small><pre>{{ change.before === null ? '(missing)' : change.before }}</pre></td><td><small>{{ change.afterType }}</small><pre>{{ change.after === null ? '(missing)' : change.after }}</pre></td></tr>
                    </tbody></table>
                    <p v-if="ready && !jsonChanges.length" class="json-empty">{{ filter ? 'No changes match this filter.' : 'The JSON values are equal.' }}</p>
                </div>
            </section>
            <div v-if="error" class="compare-error" role="alert"><span>{{ error }}</span><button @click="schedule">Retry</button></div>
            <div v-if="result?.warnings?.length" class="compare-warning">{{ result.warnings.join(' ') }}</div>
            <footer class="compare-footer">
                <div class="comparison-status"><span class="status-dot" :class="{ pending: busy, equal: ready && result.summary.identical }"></span><strong role="status" aria-live="polite">{{ status }}</strong><span v-if="ready && mode === 'text'" class="line-counts"><span class="added">+{{ result.summary.addedLines }}</span><span class="removed">−{{ result.summary.removedLines }}</span> lines</span><button v-if="busy" @click="cancel">Cancel</button><span v-if="notice" class="copy-notice">{{ notice }}</span></div>
                <div class="change-actions"><span v-if="ready && hunks.length" class="change-position">{{ mode === 'json' ? 'Text changes ' : '' }}{{ activeChange + 1 }} / {{ hunks.length }}</span><button aria-label="Previous change" :disabled="!ready || !hunks.length" @click="showChange(-1)" title="Previous change · Shift+F7">↑</button><button aria-label="Next change" :disabled="!ready || !hunks.length" @click="showChange(1)" title="Next change · F7">↓</button><button :disabled="!canMerge" @click="copyChange('left')">Copy change to left</button><button :disabled="!canMerge" @click="copyChange('right')">Copy change to right</button></div>
            </footer>
        </section>
    </div>
</template>

<style scoped lang="sass">
.compare-backdrop
    position: fixed
    inset: 0
    z-index: 960
    background: #0005
    display: flex
    padding: 22px
    box-sizing: border-box
.compare-workspace
    --compare-bg: #fff
    --compare-editor: #fff
    --compare-fg: #202b34
    --compare-muted: #607080
    --compare-border: #dbe2e8
    --compare-subtle: #f4f7f9
    --compare-accent: #22754e
    --compare-added: #217843
    --compare-removed: #ba3e4a
    --compare-added-bg: #eaf8ef
    --compare-removed-bg: #fff0f0
    --compare-added-text: #afe5bf
    --compare-removed-text: #f4b7bc
    --compare-font: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace
    +dark-mode
        --compare-bg: #20262e
        --compare-editor: #1b2129
        --compare-fg: #e1e8ee
        --compare-muted: #9faebb
        --compare-border: #394450
        --compare-subtle: #272f39
        --compare-accent: #8ad7a8
        --compare-added: #8bd4a3
        --compare-removed: #f3a0a8
        --compare-added-bg: #223a30
        --compare-removed-bg: #432b33
        --compare-added-text: #326344
        --compare-removed-text: #783d4a
    background: var(--compare-bg)
    color: var(--compare-fg)
    border: 1px solid var(--compare-border)
    border-radius: 12px
    box-shadow: 0 18px 80px #0005
    width: 100%
    height: 100%
    display: flex
    flex-direction: column
    overflow: hidden
    min-width: 0
    font-size: 12px
    button, select, input
        font: inherit
        color: inherit
    button, select, .file-button
        background: var(--compare-bg)
        border: 1px solid var(--compare-border)
        border-radius: 5px
        padding: 6px 9px
        line-height: 1.25
    button, select, .file-button, input[type=checkbox]
        cursor: pointer
    button:hover:not(:disabled), .file-button:hover
        background: var(--compare-subtle)
        border-color: var(--compare-muted)
    button:disabled
        opacity: .42
        cursor: default
    :focus-visible
        outline: 2px solid var(--compare-accent)
        outline-offset: 2px
    label
        display: inline-flex
        align-items: center
        gap: 6px
        white-space: nowrap
    input[type=checkbox]
        margin: 0
        accent-color: var(--compare-accent)
.compare-header
    display: flex
    align-items: center
    justify-content: space-between
    padding: 16px 20px
    gap: 15px
    border-bottom: 1px solid var(--compare-border)
.compare-title, .header-actions
    display: flex
    align-items: center
    gap: 10px
.compare-title
    h1
        margin: 0
        font-size: 19px
        font-weight: 650
    p
        margin: 4px 0 0
        color: var(--compare-muted)
.compare-symbol
    font-size: 27px
    line-height: 38px
    width: 40px
    text-align: center
    background: var(--compare-subtle)
    border-radius: 9px
    color: var(--compare-accent)
.close-compare
    color: var(--compare-muted) !important
    span
        padding-left: 8px
        font-size: 17px
.compare-toolbar
    display: flex
    align-items: center
    flex-wrap: wrap
    gap: 12px 16px
    padding: 11px 18px
    select
        max-width: 145px
.toolbar-divider
    width: 1px
    height: 21px
    background: var(--compare-border)
.compare-options
    display: flex
    justify-content: space-between
    align-items: center
    gap: 10px
    padding: 0 18px 11px
    color: var(--compare-muted)
    > div
        display: flex
        flex-wrap: wrap
        gap: 14px
.preview-label
    font-size: 11px
.side-headers
    display: grid
    grid-template-columns: 1fr 1fr
    border-top: 1px solid var(--compare-border)
    border-bottom: 1px solid var(--compare-border)
    background: var(--compare-subtle)
.side-heading
    min-width: 0
    padding: 10px 12px
    display: flex
    align-items: center
    flex-wrap: wrap
    justify-content: space-between
    gap: 8px
    &.left
        border-right: 1px solid var(--compare-border)
    &.dragging
        box-shadow: inset 0 0 0 2px var(--compare-accent)
.source-name
    display: flex
    align-items: center
    min-width: 0
    gap: 8px
    strong
        max-width: 240px
        overflow: hidden
        text-overflow: ellipsis
        white-space: nowrap
    small
        color: var(--compare-muted)
.side-badge
    background: var(--compare-bg)
    color: var(--compare-muted)
    border: 1px solid var(--compare-border)
    border-radius: 4px
    font: 11px var(--compare-font)
    padding: 3px 5px
.source-actions
    display: flex
    gap: 5px
    button, .file-button
        padding: 4px 7px
        font-size: 11px
.file-button
    position: relative
    &:focus-within
        outline: 2px solid var(--compare-accent)
        outline-offset: 2px
    input
        position: absolute
        inset: 0
        width: 100%
        opacity: 0
        cursor: pointer
.comparison-area
    flex: 1
    min-height: 120px
    position: relative
    overflow: hidden
.compare-editors
    height: 100%
    width: 100%
    :deep(.cm-mergeView)
        height: 100%
    :deep(.cm-mergeViewEditors)
        height: 100%
    :deep(.cm-mergeViewEditor)
        min-width: 0
        overflow: hidden
        &:first-child
            border-right: 1px solid var(--compare-border)
    :deep(.cm-editor)
        height: 100%
.preview-empty
    position: absolute
    inset: 0
    display: grid
    place-items: center
    color: var(--compare-muted)
.json-panel
    height: 45%
    min-height: 140px
    border-top: 1px solid var(--compare-border)
    display: flex
    flex-direction: column
.json-panel-header
    padding: 10px 14px
    display: flex
    justify-content: space-between
    gap: 10px
    background: var(--compare-subtle)
    > div
        display: flex
        gap: 12px
        align-items: center
    span
        color: var(--compare-muted)
        font-size: 11px
    input
        background: var(--compare-bg)
        border: 1px solid var(--compare-border)
        border-radius: 4px
        padding: 5px 8px
        min-width: 170px
.json-table-wrap
    flex: 1
    overflow: auto
    table
        width: 100%
        border-collapse: collapse
        table-layout: fixed
        th, td
            text-align: left
            padding: 9px 14px
            border-bottom: 1px solid var(--compare-border)
            vertical-align: top
            overflow-wrap: anywhere
        th
            position: sticky
            top: 0
            background: var(--compare-bg)
            font-size: 11px
            color: var(--compare-muted)
        th:nth-child(2)
            width: 105px
        code, pre
            font: 12px/1.5 var(--compare-font)
            white-space: pre-wrap
        pre
            margin: 4px 0 0
            max-height: 150px
            overflow: auto
        small
            color: var(--compare-muted)
        .added .change-kind
            color: var(--compare-added)
        .removed .change-kind
            color: var(--compare-removed)
        .type-changed .change-kind
            font-weight: 650
.json-empty
    color: var(--compare-muted)
    text-align: center
    padding: 20px
.compare-error, .compare-warning
    padding: 9px 16px
    border-top: 1px solid var(--compare-border)
.compare-error
    background: var(--compare-removed-bg)
    color: var(--compare-removed)
    display: flex
    align-items: center
    justify-content: space-between
    gap: 15px
.compare-warning
    background: var(--compare-subtle)
    color: var(--compare-muted)
.compare-footer
    display: flex
    align-items: center
    justify-content: space-between
    flex-wrap: wrap
    gap: 10px
    padding: 11px 14px
    border-top: 1px solid var(--compare-border)
.comparison-status, .change-actions
    display: flex
    align-items: center
    gap: 8px
.comparison-status
    color: var(--compare-muted)
    strong
        color: var(--compare-fg)
        font-weight: 550
.status-dot
    width: 7px
    height: 7px
    border-radius: 50%
    background: #c39247
    &.equal
        background: var(--compare-added)
    &.pending
        opacity: .55
.line-counts
    display: flex
    gap: 6px
.added
    color: var(--compare-added)
.removed
    color: var(--compare-removed)
.change-position
    color: var(--compare-muted)
    margin-right: 4px
.copy-notice
    color: var(--compare-accent)
@media (max-width: 850px)
    .compare-backdrop
        padding: 6px
    .compare-header
        padding: 10px 12px
    .compare-title p, .compare-symbol, .preview-label, .toolbar-divider, .json-panel-header span
        display: none
    .compare-toolbar
        gap: 8px 10px
        padding: 9px 12px
    .compare-options
        padding: 0 12px 9px
    .source-name strong
        max-width: 130px
    .compare-footer
        padding: 8px 10px
    .change-actions button
        padding: 5px 6px
</style>
