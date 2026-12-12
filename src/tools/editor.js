import { EditorSelection } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import { getBlocks, getActiveNoteBlock } from '../editor/block/block.js'
import { getBlockDelimiter, BLOCK_DELIMITER_REGEX } from '../editor/block/block-parsing.js'
import { LANGUAGES } from '../editor/languages.js'

export function captureToolInput(view) {
    const state = view.state
    const blocks = getBlocks(state)
    const selections = state.selection.ranges.filter(range => !range.empty)
    let targets = []
    if (selections.length) {
        for (const range of selections) {
            for (const block of blocks) {
                const from = Math.max(range.from, block.content.from)
                const to = Math.min(range.to, block.content.to)
                if (from < to) targets.push({ from, to, language: block.language.name, reversed: range.anchor > range.head, primary: range === state.selection.main })
            }
        }
    } else {
        const block = getActiveNoteBlock(state)
        if (block) targets = [{ ...block.content, language: block.language.name }]
    }
    targets.sort((a, b) => a.from - b.from)
    targets = targets.filter((target, index) => !index || target.from !== targets[index - 1].from || target.to !== targets[index - 1].to)
    if (!targets.length) throw new Error('Place the cursor inside a block or select its text')
    // A selection crossing block boundaries becomes several independent targets.
    // Keep the target nearest its original head as the primary selection.
    const hasPrimaryTarget = targets.some(target => target.primary)
    let mainTargetIndex = 0, nearestDistance = Infinity
    targets.forEach((target, index) => {
        if (hasPrimaryTarget && !target.primary) return
        const head = state.selection.main.head
        const distance = Math.max(target.from - head, head - target.to, 0)
        if (distance < nearestDistance) {
            mainTargetIndex = index
            nearestDistance = distance
        }
    })
    return { view, doc: state.doc, targets, mainTargetIndex, hasSelection: selections.length > 0, insertAt: getActiveNoteBlock(state)?.content.to, inputs: targets.map(({ from, to }) => state.sliceDoc(from, to)) }
}

export function applyToolResults(snapshot, results, destination = 'replace', { selectResults = false } = {}) {
    const { view, doc, targets } = snapshot
    if (view.state.readOnly) throw new Error('This buffer is read-only')
    if (view.state.doc !== doc) throw new Error('The note changed. Close and reopen the tool before applying a result.')
    if (results.some(result => /(?:^|\n)∞∞∞/.test(result.text))) throw new Error('Output contains a reserved Heynote block delimiter. Copy or save the result instead.')
    let changes
    if (destination === 'new-block') {
        const insert = results.map(result => {
            const language = LANGUAGES.some(item => item.token === result.language) ? result.language : 'text'
            return getBlockDelimiter(language, false) + result.text
        }).join('')
        changes = [{ from: snapshot.insertAt, insert }]
    } else {
        if (targets.length !== results.length) throw new Error('Result count does not match the selected ranges')
        changes = targets.map(({ from, to }, index) => ({ from, to, insert: results[index].text }))
    }
    const changeSet = view.state.changes(changes)
    const before = [...doc.toString().matchAll(BLOCK_DELIMITER_REGEX)]
    const after = [...changeSet.apply(doc).toString().matchAll(BLOCK_DELIMITER_REGEX)]
    if (after.length !== before.length + (destination === 'new-block' ? results.length : 0)) {
        throw new Error('Output would change Heynote block delimiters. Copy or save the result instead.')
    }
    const last = changes[changes.length - 1]
    const selection = selectResults && destination === 'replace'
        ? EditorSelection.create(changes.map((change, index) => {
            const from = changeSet.mapPos(change.from, -1)
            const to = from + change.insert.length
            return targets[index].reversed ? EditorSelection.range(to, from) : EditorSelection.range(from, to)
        }), snapshot.mainTargetIndex ?? 0)
        : EditorSelection.cursor(changeSet.mapPos(last.to ?? last.from, 1))
    view.dispatch({
        changes: changeSet,
        selection,
        annotations: isolateHistory.of('full'),
        userEvent: 'input',
        scrollIntoView: true,
    })
}
