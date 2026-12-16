# Quick tools: inline transformations

Quick tools provide the short path for everyday transformations:

1. Highlight text, or place the cursor in the block to transform.
2. Press **Cmd+B** on macOS or **Ctrl+B** on Windows/Linux.
3. Type a tool name, such as `base64 encode`, `format json`, `uppercase`, or its ID such as `base64-encode`.
4. Press **Enter**. The result replaces the selected text immediately, the picker closes, and editor focus returns.

Clicking a tool has the same effect. **Escape** dismisses the picker or cancels a pending run. **Cmd/Ctrl+Shift+B** repeats the last successful quick action on the current selection or block.

The **Compare files / text / JSON** entry opens the [Compare workspace](testing-compare.md) with the selection or block prefilled. It does not replace note text or become the last repeatable transformation.

In Emacs mode on Windows/Linux, **Ctrl+B** and **Ctrl+Shift+B** retain their cursor-navigation behavior. Use the command palette's **Apply a quick transformation…** / **Repeat last quick transformation** commands, or assign another shortcut in Settings → Key Bindings. macOS still uses Cmd+B for quick tools.

The full **Developer Tools** dialog remains available through Cmd/Ctrl+Shift+P. From the quick picker, use **Shift+Enter** for the highlighted tool or **Open full tools** when you need options, preview, a second input, or a different output destination. This does not immediately modify the note.

Quick actions use their documented default options. Reports, previews, and tools that need extra input are available in the full dialog. The existing [tool-family guides](testing-developer-tools.md#detailed-tool-cases) list transformation examples and output expectations.

## Core acceptance checks

Use a disposable note containing two blocks: `before hello after` and `Keep this block`.

| Check | Steps | Expected result |
| --- | --- | --- |
| Selected text | Select only `hello`; Cmd/Ctrl+B; choose Base64 Encode; Enter | First block becomes `before aGVsbG8= after`. Other text stays unchanged. No Run/Replace step or full dialog appears. |
| Selection retention | Immediately reopen quick tools and choose Base64 Decode | Only `aGVsbG8=` is decoded back to `hello`, because the transformed output remains selected. |
| Single-step undo | Encode again, then Undo once | Original selected text and surrounding content are restored. Redo reapplies the transformation. |
| Current-block fallback | Clear the selection, place the cursor in `hello`, and encode | The current block is encoded; the neighboring block remains unchanged. |
| Repeat | Uppercase a selection in the first block; select `Keep` in the second; Cmd/Ctrl+Shift+B | The second selection becomes `KEEP`; the first block is not processed again. |
| Direct shortcut | Assign a custom key binding to a `Quick tools` action such as Base64 Encode | Pressing the shortcut transforms the selection without searching the picker. |
| Generic formatting | Put `{"z":1,"n":9007199254740993}` in a plain-text block; open quick tools, type `format`, then Enter | **Format selection / block** is highlighted first. JSON is indented and the large number retains every digit. |
| Language-aware formatting | Use a JavaScript/JSX, TypeScript/TSX, JSON, HTML, CSS/SCSS/LESS, XML, SQL, YAML, or Markdown block; choose **Format selection / block** | The appropriate formatter runs on the selection/current block. Choose an explicit formatter if the block's language does not describe the selected text. |
| Explicit formatter | Select `{"a":1}` inside ordinary text; choose **Format JSON** | Only that JSON selection is formatted. |
| Search and keyboard navigation | Search `base64`; use Up/Down; press Enter | The highlighted action runs. A search with no matches cannot apply anything. |
| Escape | Open the picker, search, and press Escape | The note and selection remain unchanged; editor focus returns. |
| Advanced options | Highlight Base64 Encode and press Shift+Enter | The full dialog opens with the same source selection. Nothing has run or changed yet. |

For the newly added formatters, set the block's language and use `format` → Enter with these examples. Also try their explicit formatter names on selected text inside a plain-text block.

| Language | Input | Check |
| --- | --- | --- |
| JavaScript | `const greet=(name)=>{return {message:"Hello "+name}}` | **Format JavaScript / JSX** spaces and indents the code while preserving the string and expression. JSX input is supported too. |
| TypeScript | `type User={name:string};const user:User={name:"Ada"}` | **Format TypeScript / TSX** retains the type annotation and formats both declarations. TSX input is supported too. |
| YAML | `person: {name: Ada, active: true}` | **Format YAML** normalizes spacing while keeping the mapping, string, and boolean values. |
| Markdown | `*   first item` followed by a new line containing `*   second item` | **Format Markdown** makes list spacing consistent and retains both items. |

## Multiple selections and safety

- [ ] Select text spanning two blocks and uppercase it. Each block's selected content changes independently; their boundaries, languages, and metadata remain intact.
- [ ] Select `hello` and `Keep` separately with multiple cursors. Base64 Encode produces `aGVsbG8=` and `S2VlcA==`, and both output ranges remain selected. Undo restores both in one step.
- [ ] Make the second selection the primary selection and select it backward. After a length-changing transformation, it remains the primary selection with the same direction.
- [ ] Use different input lengths in multiple selections. Later selections must still target the original correct text after earlier replacements grow or shrink.
- [ ] Decode malformed Base64 (`%%%`). A readable error stays in the quick picker and the note is unchanged. Escape, fix the input, and retry.
- [ ] If one of several selected ranges is invalid, none of the ranges is replaced.
- [ ] Select a valid JSON block (`{"a":1}`) and an invalid JavaScript block (`const value = ;`) together. Generic **Format selection / block** reports the JavaScript error and leaves both blocks unchanged.
- [ ] Format malformed JSON. No partial formatting or accidental deletion occurs.
- [ ] Output cannot create a reserved Heynote block delimiter, including by combining transformed text with surrounding unselected text.
- [ ] Change the note externally while the picker is open. Applying the old captured selection is rejected rather than overwriting newer text; close and reopen quick tools to retry.
- [ ] Cancel a slower transformation with Escape. The picker closes immediately and its result cannot appear later. The next quick action still works.
- [ ] Switch to another buffer during an asynchronous run. The action must not overwrite a different note or apply an obsolete result.
- [ ] Read-only buffers cannot be modified.
- [ ] Try Unicode input such as `Hello 🌍 — café — ሰላም`; encoding then decoding retains the exact text.
- [ ] Scroll to the last quick action, then search `format`. The list returns to the top and highlights **Format selection / block**. Tab and Shift+Tab stay within the picker.
- [ ] Click **Format JSON** on invalid JSON. Its error remains visible, and pressing Enter retries that same action.

The existing full tools' worker limits still apply: at most 100 ranges, 2 MB of input including options, 8 MB of output, and a 15-second execution limit. No new background clipboard monitoring or network processing is introduced.

## Automated checks

```sh
nvm use
npx playwright test tests/playwright/quick-tools.spec.js --project=chromium --workers=2
```

For installed Google Chrome, prefix the test command with `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome`. These tests cover real keyboard invocation, immediate application, selection preservation, undo, repeat, generic formatting, multiple ranges, invalid/stale input, cancellation, and access to the full dialog.
