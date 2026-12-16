<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { tools, toolMap, defaultOptions, suggestedTools } from '../../tools/registry.js'
import { startTool } from '../../tools/client.js'
import { applyToolResults } from '../../tools/editor.js'
import { useToolsStore } from '../../stores/tools-store.js'
import { useCompareStore } from '../../stores/compare-store.js'

const store = useToolsStore()
const emit = defineEmits(['close'])
const dialog = ref(null)
const search = ref('')
const input = ref(store.snapshot?.inputs.join('\n') || '')
const options = ref({})
const results = ref([])
const error = ref(store.error)
const status = ref('')
const busy = ref(false)
const favoritesOnly = ref(false)
let job = null
let generation = 0
const selectedId = ref(toolMap.has(store.selectedId) ? store.selectedId : tools[0]?.id)
const selected = computed(() => toolMap.get(selectedId.value))
const hasSensitiveOptions = computed(() => selected.value?.options?.some(option => option.sensitive))
const multiple = computed(() => (store.snapshot?.inputs.length || 0) > 1)
const suggestions = computed(() => suggestedTools(input.value))
const filtered = computed(() => {
    const terms = search.value.toLowerCase().split(/\s+/).filter(Boolean)
    const score = tool => (store.favorites.includes(tool.id) ? 100 : 0) + (suggestions.value.includes(tool.id) ? 50 : 0) + Math.max(0, 12 - store.recent.indexOf(tool.id)) * (store.recent.includes(tool.id) ? 1 : 0)
    return tools.filter(tool => (!favoritesOnly.value || store.favorites.includes(tool.id)) && terms.every(term => `${tool.id} ${tool.name} ${tool.category} ${tool.description || ''}`.toLowerCase().includes(term)))
        .sort((a, b) => score(b) - score(a) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
})
const output = computed(() => results.value.map(result => result.text).join('\n'))
const preview = computed(() => results.value[0]?.html || '')
const image = computed(() => /^data:image\/(png|jpeg|gif|webp|svg\+xml|bmp|avif|x-icon);/i.test(results.value[0]?.image || '') ? results.value[0].image : '')
const srcdoc = computed(() => `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none';"><meta charset="UTF-8"><style>body{font:14px system-ui;padding:16px;overflow-wrap:anywhere}pre{white-space:pre-wrap}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:6px}ins{background:#c8f7cf}del{background:#ffd9d9}mark{background:#ffe58a}</style></head><body>${preview.value}</body></html>`)

function cancel() { generation++; job?.cancel(); job = null; busy.value = false }
function invalidate() { cancel(); results.value = []; status.value = ''; error.value = '' }
function clearSensitiveOptions(tool = selected.value) {
    for (const option of tool?.options || []) {
        if (option.sensitive) options.value[option.key] = ''
    }
}
watch(selectedId, (_, previousId) => {
    invalidate()
    clearSensitiveOptions(toolMap.get(previousId))
    options.value = defaultOptions(selected.value)
}, { immediate: true })
watch(input, invalidate)
watch(options, invalidate, { deep: true })
error.value = store.error

async function run() {
    invalidate()
    const current = generation
    busy.value = true
    try {
        const inputs = multiple.value ? store.snapshot.inputs : [input.value]
        job = startTool(selectedId.value, inputs, JSON.parse(JSON.stringify(options.value)))
        const values = await job.promise
        if (current !== generation) return
        results.value = values
        store.record(selectedId.value, options.value)
        status.value = `${values.length > 1 ? values.length + ' results ready' : 'Result ready'}. Your note has not changed.`
    } catch (failure) {
        if (current === generation) error.value = failure.message
    } finally {
        if (current === generation) { busy.value = false; job = null }
    }
}

function apply(destination) {
    try {
        if (!store.snapshot) throw new Error('Open Developer Tools from a note to apply results')
        applyToolResults(store.snapshot, results.value, destination)
        emit('close')
    } catch (failure) { error.value = failure.message }
}

function openCompare() {
    const compare = useCompareStore()
    compare.open(null)
    compare.left = input.value
    compare.right = options.value.other || ''
    compare.leftLabel = 'Input'
    compare.rightLabel = 'Compare with'
    emit('close')
}
async function copy() {
    try { await navigator.clipboard.writeText(output.value); status.value = 'Output copied' }
    catch { error.value = 'Clipboard unavailable. Select the output and copy it manually.' }
}
function download(imageOutput = false) {
    const url = imageOutput ? image.value : URL.createObjectURL(new Blob([output.value], { type: 'text/plain;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    const extension = { json: 'json', html: 'html', xml: 'xml', javascript: 'js', css: 'css', markdown: 'md', yaml: 'yaml', sql: 'sql', jsx: 'jsx' }[results.value[0]?.language] || 'txt'
    const imageExtension = { 'svg+xml': 'svg', 'x-icon': 'ico', jpeg: 'jpg' }[image.value.match(/^data:image\/([^;]+)/)?.[1]] || image.value.match(/^data:image\/(\w+)/)?.[1] || 'png'
    anchor.download = `${selectedId.value}.${imageOutput ? imageExtension : extension}`
    anchor.click()
    if (!imageOutput) setTimeout(() => URL.revokeObjectURL(url), 1000)
}
async function readFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > 1024 * 1024 * 2) { error.value = 'Choose a file smaller than 2 MB'; return }
    try {
        if (selected.value.acceptsFile === 'image') {
            input.value = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file) })
        } else input.value = await file.text()
    } catch { error.value = 'Unable to read this file' }
    event.target.value = ''
}
async function paste() {
    try { input.value = await navigator.clipboard.readText() }
    catch { error.value = 'Clipboard unavailable. Paste directly into the Input field.' }
}
function keydown(event) {
    if (event.key === 'Escape') { event.preventDefault(); emit('close') }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); if (!busy.value) run() }
    if (event.key === 'Tab') {
        const elements = [...dialog.value.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea, select, [tabindex="0"]')].filter(element => element.offsetParent !== null)
        const first = elements[0], last = elements[elements.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
}
onMounted(async () => {
    if (store.restoreLastOptions) options.value = { ...options.value, ...store.lastOptions }
    await nextTick()
    dialog.value.querySelector('input')?.focus()
    if (store.autoRun) run()
    else if (store.restoreLastOptions && hasSensitiveOptions.value) status.value = 'Enter the key again, then run the tool.'
})
onBeforeUnmount(() => { cancel(); clearSensitiveOptions() })
</script>

<template>
    <div class="tools-backdrop" @keydown.stop="keydown">
        <section class="developer-tools" ref="dialog" role="dialog" aria-modal="true" aria-labelledby="tools-title">
            <header><div><h1 id="tools-title">Developer Tools</h1><span>Local tools for your selection or current block</span></div><button aria-label="Close developer tools" @click="emit('close')">Close · Esc</button></header>
            <div class="tools-body">
                <aside>
                    <input aria-label="Search developer tools" v-model="search" placeholder="Search tools…" type="search">
                    <label class="favorite-filter"><input type="checkbox" v-model="favoritesOnly"> Favorites only</label>
                    <small>{{ filtered.length }} tools · favorites and suggestions first</small>
                    <nav aria-label="Developer tools">
                        <div v-for="tool in filtered" :key="tool.id" class="tool-row" :class="{ selected: tool.id === selectedId }">
                            <button class="tool-choice" :aria-current="tool.id === selectedId ? 'true' : undefined" @click="selectedId = tool.id"><small>{{ tool.category }}</small>{{ tool.name }}<span v-if="suggestions.includes(tool.id)" class="suggested">Suggested</span></button>
                            <button class="star" :aria-label="`${store.favorites.includes(tool.id) ? 'Unfavorite' : 'Favorite'} ${tool.name}`" :aria-pressed="store.favorites.includes(tool.id)" @click="store.toggleFavorite(tool.id)">{{ store.favorites.includes(tool.id) ? '★' : '☆' }}</button>
                        </div>
                        <p v-if="!filtered.length">No matching tools.</p>
                    </nav>
                </aside>
                <main v-if="selected">
                    <div class="tool-heading"><h2>{{ selected.name }}</h2><p>{{ selected.description }}</p><button v-if="selectedId === 'text-diff'" @click="openCompare">Open Compare workspace</button></div>
                    <div class="tool-options" v-if="selected.options?.length">
                        <label v-for="option in selected.options" :key="option.key">
                            <span>{{ option.label }}</span>
                            <select v-if="option.type === 'select'" v-model="options[option.key]" :aria-label="option.label" :aria-describedby="option.description ? `tool-option-help-${option.key}` : undefined"><option v-for="choice in option.choices" :key="choice.value" :value="choice.value">{{ choice.label }}</option></select>
                            <textarea v-else-if="option.type === 'textarea'" v-model="options[option.key]" :rows="option.sensitive ? 4 : 2" spellcheck="false" autocomplete="off" :aria-label="option.label" :aria-describedby="option.description ? `tool-option-help-${option.key}` : undefined" />
                            <input v-else-if="option.type === 'checkbox'" type="checkbox" v-model="options[option.key]" :aria-label="option.label" :aria-describedby="option.description ? `tool-option-help-${option.key}` : undefined">
                            <input v-else-if="option.type === 'number'" type="number" v-model.number="options[option.key]" :min="option.min" :max="option.max" :aria-label="option.label" :aria-describedby="option.description ? `tool-option-help-${option.key}` : undefined">
                            <input v-else type="text" v-model="options[option.key]" spellcheck="false" :autocomplete="option.sensitive ? 'off' : undefined" :aria-label="option.label" :aria-describedby="option.description ? `tool-option-help-${option.key}` : undefined">
                            <small v-if="option.description" :id="`tool-option-help-${option.key}`">{{ option.description }}</small>
                        </label>
                    </div>
                    <p v-if="hasSensitiveOptions" class="sensitive-options-note">Keys are not saved or reused. Closing this dialog or switching tools clears the key field.</p>
                    <div class="io-grid">
                        <div class="io-column"><div class="io-label"><label for="tool-input">Input</label><span v-if="multiple">{{ store.snapshot.inputs.length }} ranges · processed separately</span><div v-else><button @click="paste">Paste</button><label class="file-button">Load file<input type="file" @change="readFile" aria-label="Load input file"></label></div></div><textarea id="tool-input" v-model="input" :readonly="multiple" spellcheck="false" placeholder="Paste input here…" /></div>
                        <div class="io-column"><div class="io-label"><label for="tool-output">Output</label><span>{{ output.length.toLocaleString() }} characters</span></div><textarea id="tool-output" :value="output" readonly spellcheck="false" placeholder="Run the tool to see its output" /></div>
                    </div>
                    <div v-if="preview || image" class="result-preview"><p v-if="multiple">Preview of the first result; all results appear in Output.</p><iframe v-if="preview" title="Tool preview" sandbox="" referrerpolicy="no-referrer" :srcdoc="srcdoc" /><img v-else :src="image" alt="Generated or decoded image"></div>
                    <p v-if="error" class="error" role="alert">{{ error }}</p><p v-else class="status" role="status">{{ status || 'Run to preview the result, then choose where to put it.' }}</p>
                    <footer><button class="primary" v-if="!busy" @click="run">Run · ⌘/Ctrl Enter</button><button v-else @click="cancel">Cancel</button><button :disabled="!results.length || busy || !store.snapshot" @click="apply('replace')">Replace selection / block</button><button :disabled="!results.length || busy || !store.snapshot" @click="apply('new-block')">Insert new block</button><button :disabled="!results.length || busy" @click="copy">Copy</button><button :disabled="!results.length || busy" @click="download()">Save text</button><button v-if="image" @click="download(true)">Save image</button></footer>
                </main>
            </div>
        </section>
    </div>
</template>

<style scoped lang="sass">
.tools-backdrop
    position: fixed
    inset: 0
    z-index: 900
    background: #0008
    display: flex
    align-items: center
    justify-content: center
.developer-tools
    --tool-bg: #fff
    --tool-fg: #222
    --tool-border: #d4d8dd
    --tool-muted: #59616a
    background: #f4f5f7
    color: var(--tool-fg)
    width: min(1400px, 96vw)
    height: 92vh
    border-radius: 10px
    box-shadow: 0 12px 60px #0006
    display: flex
    flex-direction: column
    font-size: 13px
    +dark-mode
        --tool-bg: #20242a
        --tool-fg: #e6e8ec
        --tool-border: #444a54
        --tool-muted: #b0b7c2
        background: #171a20
    button, input, textarea, select
        font: inherit
        color: var(--tool-fg)
        border: 1px solid var(--tool-border)
        background: var(--tool-bg)
        border-radius: 5px
        padding: 7px 9px
        box-sizing: border-box
        &:focus-visible
            outline: 2px solid #48b57e
            outline-offset: 1px
    button
        cursor: pointer
        &:disabled
            opacity: .45
            cursor: default
    header
        display: flex
        align-items: center
        justify-content: space-between
        padding: 15px 20px
        border-bottom: 1px solid var(--tool-border)
        h1
            font-size: 18px
            margin: 0 0 4px
        span
            color: var(--tool-muted)
    .tools-body
        display: flex
        flex: 1
        min-height: 0
    aside
        width: 250px
        flex-shrink: 0
        padding: 12px
        border-right: 1px solid var(--tool-border)
        display: flex
        flex-direction: column
        gap: 10px
        nav
            overflow: auto
            flex: 1
        small
            color: var(--tool-muted)
    .favorite-filter
        display: flex
        align-items: center
        gap: 6px
    .tool-row
        display: flex
        margin-bottom: 5px
        border-radius: 5px
        &.selected
            outline: 2px solid #48b57e
        button
            border: 0
            background: transparent
        .tool-choice
            flex: 1
            text-align: left
            small
                display: block
                font-size: 10px
                margin-bottom: 3px
        .star
            padding: 5px
            font-size: 19px
        .suggested
            display: block
            color: #278655
            font-size: 10px
    main
        padding: 18px
        flex: 1
        min-width: 0
        overflow: auto
        display: flex
        flex-direction: column
        gap: 12px
        h2
            margin: 0 0 5px
            font-size: 19px
        p
            margin: 0
    .tool-heading p, .status, .sensitive-options-note, .tool-options small
        color: var(--tool-muted)
    .sensitive-options-note, .tool-options small
        font-size: 11px
    .tool-options
        display: flex
        flex-wrap: wrap
        gap: 10px
        label
            display: flex
            flex-direction: column
            gap: 4px
            flex: 1 1 160px
            min-width: 0
            input[type=checkbox]
                align-self: start
    .io-grid
        display: flex
        gap: 12px
        flex: 1
        min-height: 210px
    .io-column
        display: flex
        flex-direction: column
        flex: 1
        min-width: 0
        textarea
            flex: 1
            width: 100%
            min-height: 160px
            font: 12px/1.6 monospace
            resize: vertical
            tab-size: 2
    .io-label
        display: flex
        align-items: center
        justify-content: space-between
        min-height: 37px
        gap: 5px
        span
            font-size: 10px
            color: var(--tool-muted)
        button, .file-button
            font-size: 11px
            padding: 4px 6px
        .file-button
            cursor: pointer
            input
                width: 1px
                height: 1px
                padding: 0
                opacity: 0
    footer
        display: flex
        flex-wrap: wrap
        gap: 6px
        .primary
            background: #277b50
            color: white
    .error
        color: #d84a43
    .result-preview
        min-height: 180px
        flex-shrink: 0
        background: white
        border: 1px solid var(--tool-border)
        iframe
            width: 100%
            height: 230px
            border: 0
        img
            max-height: 250px
            max-width: 100%
    @media (max-width: 800px)
        aside
            width: 170px
        .io-grid
            flex-direction: column
            flex: none
</style>
