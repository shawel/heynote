import { EditorView } from '@codemirror/view'

export const comparisonEditorTheme = EditorView.theme({
    '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--compare-editor)', color: 'var(--compare-fg)' },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--compare-font)', lineHeight: '1.65' },
    '.cm-content': { padding: '12px 0', minHeight: '100%' },
    '.cm-line': { padding: '0 12px' },
    '.cm-gutters': { backgroundColor: 'var(--compare-editor)', color: 'var(--compare-muted)', borderRight: '1px solid var(--compare-border)' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px', minWidth: '28px' },
    '.cm-changedLine': { backgroundColor: 'var(--compare-added-bg)' },
    '&.cm-merge-a .cm-changedLine': { backgroundColor: 'var(--compare-removed-bg)' },
    '.cm-deletedChunk': { backgroundColor: 'var(--compare-removed-bg)' },
    '.cm-insertedText': { backgroundColor: 'var(--compare-added-text)', backgroundImage: 'none', textDecoration: 'none' },
    '.cm-deletedText': { backgroundColor: 'var(--compare-removed-text)', backgroundImage: 'none', textDecoration: 'none' },
    '&.cm-merge-a .cm-changedText': { backgroundColor: 'var(--compare-removed-text)', backgroundImage: 'none' },
    '&.cm-merge-b .cm-changedText': { backgroundColor: 'var(--compare-added-text)', backgroundImage: 'none' },
    '.cm-changedLineGutter': { backgroundColor: 'var(--compare-added)', width: '4px' },
    '&.cm-merge-a .cm-changedLineGutter': { backgroundColor: 'var(--compare-removed)' },
    '.cm-collapsedLines': { padding: '7px 12px', backgroundColor: 'var(--compare-subtle)', color: 'var(--compare-muted)', cursor: 'pointer' },
    '.cm-panels': { backgroundColor: 'var(--compare-subtle)', color: 'var(--compare-fg)', borderColor: 'var(--compare-border)' },
    '.cm-panel.cm-search': { padding: '6px', fontSize: '12px' },
    '.cm-selectionMatch': { backgroundColor: '#80a8ef40' },
})
