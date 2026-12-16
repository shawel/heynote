<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import fuzzysort from 'fuzzysort'
import { quickTools, contextualFormatTool } from '../../tools/quick-actions.js'
import { suggestedTools } from '../../tools/registry.js'
import { useQuickToolsStore } from '../../stores/quick-tools-store.js'
import { useToolsStore } from '../../stores/tools-store.js'

const store = useQuickToolsStore()
const preferences = useToolsStore()
const dialog = ref(null)
const searchInput = ref(null)
const actionsList = ref(null)
const query = ref('')
const selectedIndex = ref(0)
const formatAction = {
    id: 'format',
    name: 'Format selection / block',
    category: 'Format',
    description: 'Use the block language, or recognize JSON, to choose a formatter.',
}
const compareAction = {
    id: 'compare', name: 'Compare files / text / JSON', category: 'Compare',
    description: 'Open a live comparison using your selection or block. Paste or load the other side.',
}

const formatIds = computed(() => {
    const ids = []
    for (let index = 0; index < (store.snapshot?.inputs.length || 0); index++) {
        try {
            const id = contextualFormatTool(store.snapshot.inputs[index], store.snapshot.targets[index]?.language)
            if (id) ids.push(id)
        } catch { /* The action reports unsupported input when it is run. */ }
    }
    return new Set(ids)
})
const suggestedIds = computed(() => new Set(suggestedTools(store.snapshot?.inputs[0] || '')))
const scope = computed(() => {
    const count = store.snapshot?.inputs.length || 0
    if (count > 1) return `${count} selected ranges`
    return store.snapshot?.hasSelection ? 'Selected text' : 'Current block'
})

function rank(tool) {
    if (tool.id === formatAction.id) return 1000
    if (tool.id === compareAction.id) return 900
    const recentIndex = preferences.recent.indexOf(tool.id)
    return (formatIds.value.has(tool.id) ? 80 : 0)
        + (suggestedIds.value.has(tool.id) ? 60 : 0)
        + (preferences.favorites.includes(tool.id) ? 40 : 0)
        + (recentIndex < 0 ? 0 : Math.max(1, 20 - recentIndex))
}
const ordered = computed(() => [formatAction, compareAction, ...quickTools].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name)))
const filtered = computed(() => {
    const value = query.value.trim()
    if (!value) return ordered.value
    return fuzzysort.go(value, ordered.value, { keys: ['name', 'id', 'category'] })
        .sort((a, b) => b.score - a.score || rank(b.obj) - rank(a.obj))
        .map(result => result.obj)
})
const selected = computed(() => filtered.value[selectedIndex.value])
const activeId = computed(() => selected.value ? `quick-action-${selected.value.id}` : undefined)
const isCompare = computed(() => selected.value?.id === compareAction.id)
const defaultHint = computed(() => isCompare.value ? 'Enter to open Compare · your note stays unchanged' : selected.value?.options?.length ? 'Default options · Shift+Enter to customize' : 'Shift+Enter to open in full tools')

watch(query, async () => {
    selectedIndex.value = 0
    await nextTick()
    if (actionsList.value) actionsList.value.scrollTop = 0
})
watch(filtered, values => { selectedIndex.value = Math.min(selectedIndex.value, Math.max(0, values.length - 1)) })

function apply(tool = selected.value) {
    if (!tool || store.busy) return
    selectedIndex.value = filtered.value.findIndex(item => item.id === tool.id)
    searchInput.value?.focus()
    if (tool.id === compareAction.id) store.openCompare()
    else if (tool.id === formatAction.id) store.runFormat()
    else store.run(tool.id)
}
function openFull() {
    if (!store.busy) isCompare.value ? store.openCompare() : store.openFull(selected.value?.id)
}
async function moveSelection(delta) {
    if (!filtered.value.length) return
    selectedIndex.value = (selectedIndex.value + delta + filtered.value.length) % filtered.value.length
    await nextTick()
    dialog.value?.querySelector(`[id="${activeId.value}"]`)?.scrollIntoView({ block: 'nearest' })
}
function keydown(event) {
    if (event.isComposing) return
    if (event.key === 'Escape') {
        event.preventDefault()
        store.close()
        return
    }
    if (event.key === 'Tab') {
        const elements = [...dialog.value.querySelectorAll('input, button:not([disabled])')]
            .filter(element => element.offsetParent !== null)
        const first = elements[0], last = elements[elements.length - 1]
        if (!elements.includes(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
        else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        return
    }
    if (event.target !== searchInput.value || store.busy) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        moveSelection(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
        event.preventDefault()
        event.shiftKey ? openFull() : apply()
    }
}

onMounted(async () => { await nextTick(); searchInput.value?.focus() })
</script>

<template>
    <div class="quick-tools-backdrop" @pointerdown.self="store.close()">
        <section class="quick-tools" ref="dialog" tabindex="-1" role="dialog" aria-modal="true" aria-label="Quick tools" @keydown.stop="keydown">
            <header>
                <div><h1>Quick tools</h1><span>{{ scope }} · {{ isCompare ? 'open a comparison' : 'changes apply immediately' }}</span></div>
                <button type="button" class="dismiss" aria-label="Close quick tools" @click="store.close()">Esc</button>
            </header>
            <input
                ref="searchInput"
                v-model="query"
                class="quick-search"
                type="text"
                role="combobox"
                aria-label="Search quick tools"
                aria-autocomplete="list"
                aria-expanded="true"
                aria-controls="quick-actions"
                :aria-activedescendant="activeId"
                :readonly="store.busy"
                placeholder="Search actions…"
                spellcheck="false"
                autocomplete="off"
            >
            <ul ref="actionsList" id="quick-actions" role="listbox" aria-label="Quick actions" :aria-busy="store.busy" class="quick-actions">
                <li
                    v-for="(tool, index) in filtered"
                    :key="tool.id"
                    :id="`quick-action-${tool.id}`"
                    role="option"
                    :aria-label="tool.name"
                    :aria-selected="index === selectedIndex"
                    :aria-disabled="store.busy"
                    :class="{ selected: index === selectedIndex }"
                    @pointerdown.prevent
                    @click="apply(tool)"
                >
                    <span class="action-name">{{ tool.name }}</span>
                    <span class="action-meta"><span v-if="preferences.favorites.includes(tool.id)" aria-label="Favorite">★</span>{{ tool.category }}</span>
                </li>
                <li v-if="!filtered.length" class="empty" role="presentation">No matching quick actions. Open full tools for more options.</li>
            </ul>
            <div class="action-detail">
                <p v-if="store.error" class="error" role="alert">{{ store.error }}</p>
                <p v-else-if="store.busy" class="progress" role="status"><span class="spinner" aria-hidden="true"></span>Applying… Esc to cancel</p>
                <template v-else><p>{{ selected?.description || 'Choose a text transformation.' }}</p><small>{{ defaultHint }}</small></template>
            </div>
            <footer><span>↑↓ choose · Enter {{ isCompare ? 'open' : 'apply' }} · Esc cancel</span><button type="button" :disabled="store.busy" @click="openFull">{{ isCompare ? 'Open Compare' : 'Open full tools' }}</button></footer>
        </section>
    </div>
</template>

<style scoped lang="sass">
.quick-tools-backdrop
    position: fixed
    inset: 0
    z-index: 950
    background: #0001
    display: flex
    align-items: flex-start
    justify-content: center
    padding: min(12vh, 90px) 16px 16px
    box-sizing: border-box

.quick-tools
    --quick-bg: #fff
    --quick-fg: #20242a
    --quick-muted: #5b6570
    --quick-border: #d8dde2
    --quick-selected: #e5f3eb
    --quick-selected-fg: #175d3b
    background: var(--quick-bg)
    color: var(--quick-fg)
    width: 570px
    max-width: 100%
    max-height: min(610px, 80vh)
    display: flex
    flex-direction: column
    border: 1px solid var(--quick-border)
    border-radius: 8px
    box-shadow: 0 12px 50px #0005
    overflow: hidden
    font-size: 13px
    +dark-mode
        --quick-bg: #20242a
        --quick-fg: #e7ebef
        --quick-muted: #aeb9c4
        --quick-border: #424a54
        --quick-selected: #1b5139
        --quick-selected-fg: #effff6

    header
        display: flex
        align-items: center
        justify-content: space-between
        padding: 12px 14px 9px
        gap: 8px
        h1
            margin: 0 0 4px
            font-size: 14px
            font-weight: 600
        span
            font-size: 11px
            color: var(--quick-muted)

    button, input
        font: inherit
        color: var(--quick-fg)
        border: 1px solid var(--quick-border)
        background: var(--quick-bg)
        border-radius: 4px
        box-sizing: border-box
        &:focus-visible
            outline: 2px solid #48b57e
            outline-offset: 1px
    button
        padding: 5px 8px
        cursor: pointer
        &:disabled
            opacity: .5
            cursor: default
    .dismiss
        font-size: 11px
        color: var(--quick-muted)
    .quick-search
        margin: 0 12px 8px
        width: calc(100% - 24px)
        padding: 9px 10px
        flex-shrink: 0

    .quick-actions
        list-style: none
        margin: 0
        padding: 0 6px 6px
        overflow-y: auto
        min-height: 0
        max-height: 330px
        li
            display: flex
            align-items: center
            justify-content: space-between
            padding: 9px 9px
            gap: 12px
            border-radius: 4px
            cursor: pointer
            &.selected
                background: var(--quick-selected)
                color: var(--quick-selected-fg)
            &:hover
                background: var(--quick-selected)
            &[aria-disabled=true]
                cursor: wait
            .action-name
                min-width: 0
                overflow-wrap: anywhere
            .action-meta
                display: flex
                align-items: center
                gap: 6px
                flex-shrink: 0
                font-size: 10px
                color: var(--quick-muted)
            &.empty
                color: var(--quick-muted)
                cursor: default
                line-height: 1.5
                padding: 16px 9px

    .action-detail
        padding: 10px 14px
        border-top: 1px solid var(--quick-border)
        line-height: 1.45
        p
            margin: 0
            font-size: 12px
            overflow-wrap: anywhere
        small
            display: block
            margin-top: 3px
            font-size: 10px
            color: var(--quick-muted)
        .error
            color: #c23a32
            +dark-mode
                color: #ff9b92
        .progress
            display: flex
            align-items: center
            gap: 8px
        .spinner
            width: 10px
            height: 10px
            border-radius: 50%
            border: 2px solid var(--quick-border)
            border-top-color: #48b57e
            animation: quick-spin 0.8s linear infinite

    footer
        display: flex
        align-items: center
        justify-content: space-between
        flex-wrap: wrap
        gap: 8px
        padding: 9px 12px
        border-top: 1px solid var(--quick-border)
        span
            color: var(--quick-muted)
            font-size: 10px
        button
            font-size: 11px

@keyframes quick-spin
    to
        transform: rotate(360deg)

@media (prefers-reduced-motion: reduce)
    .quick-tools .spinner
        animation: none
</style>
