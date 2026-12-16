# Compare: text, code, files, and JSON

Compare opens a separate workspace for two sources. It works locally, does not execute compared code, and does not automatically change your note or overwrite an opened file.

## Open a comparison

1. Select text or place the cursor inside a note block.
2. Press **Cmd+B** on macOS or **Ctrl+B** on Windows/Linux.
3. Search for **Compare** and press **Enter**.
4. The selected text or current block appears on the left. Paste or load a file on the right; differences update automatically.

Two selected ranges can populate both sides. The command palette also exposes Compare. In Windows/Linux Emacs mode, use the command palette or assign a custom shortcut because Ctrl+B retains its cursor-navigation behavior.

Start with a disposable note. Keep a copy of its original content and verify it is unchanged after each comparison.

## Text and code checks

Use these small sources first:

Left:

```javascript
const user = "Ada";
const count = 1;
console.log(user, count);
```

Right:

```javascript
const user = "Ada";
const count = 2;
console.log(user, count);
```

| Check | Steps | Expected result |
| --- | --- | --- |
| Selection entry | Select only one word in a block, then open Compare through quick tools | The left source contains only that selection. The right source is ready for input. |
| Block entry | Open Compare with an empty selection | The left source contains the current block without Heynote delimiters or neighboring blocks. |
| Two selections | Select two disjoint ranges, then open Compare | The two ranges populate the left and right sources. |
| Code highlighting | Load the sample pair and select JavaScript | Keywords, strings, and numbers are colored; the changed number is highlighted within the changed line. |
| Live updates | Edit `2` back to `1` | The comparison reports no differences. Edit it again; the highlight and count return. |
| Navigation | Make two changes separated by several unchanged lines; use Previous/Next change | Focus/scroll moves to the selected change in either direction, and the current change indicator updates. |
| Collapse unchanged | Use 30 identical lines with a change in the middle; enable Collapse unchanged | Long unchanged sections fold. Expand a section and confirm its content is readable. |
| Split/unified | Switch Diff layout between Side by side and Unified | Both layouts show the same differences. Switching back retains the source contents. |
| Wrapping and scrolling | Compare long lines and differently sized changed regions | Wrap lines remains usable. With Sync scrolling enabled, corresponding content stays aligned while scrolling. |
| Search | Focus a source, press Cmd/Ctrl+F, search for `count`, then press Escape | The editor search works; closing its search panel does not unexpectedly close Compare. |
| Search continuity | Keep a search panel open, toggle Wrap lines, then edit a source while the search panel stays open | The query remains intact after layout changes and recalculation; focus does not unexpectedly jump to another control. |
| Swap | Click Swap sides | Source labels and contents exchange sides; additions/removals reverse. |
| Unicode | Compare `Hello 🌍 — café — ሰላም` against `Hello 🌎 — cafe — ሰላም` | Both changes are readable and copied/exported Unicode remains intact. |
| Inert markup | Compare literal `<script>alert(1)</script>` or `<img src=x onerror=alert(1)>` | Markup is displayed as text. No script runs and no image request occurs. |

## Formatting and comparison options

Use JavaScript `const value={count:1};` on one side and a spaced/indented form of the same declaration on the other.

- [ ] Select JavaScript and enable **Format before comparing**. Formatting-only differences disappear in the preview.
- [ ] Disable formatting. Both original source texts return exactly, including their original spacing. Formatting does not rewrite the note or loaded files.
- [ ] Use malformed JavaScript, enable formatting, and check that the error identifies the problem. Fix it and confirm the comparison recovers.
- [ ] Compare `alpha beta` with `alpha\tbeta` using a literal tab. **Ignore spaces and tabs** suppresses this whitespace difference. Turn it off and confirm the difference returns.
- [ ] Compare a CRLF file with the same text saved using LF. **Ignore line endings** suppresses the newline-style difference. Turn it off and confirm it returns.
- [ ] Compare a file ending in a newline with one without it. Check the exact result in raw mode and in the exported patch.
- [ ] Apply an option that suppresses differences, then change meaningful text. Meaningful differences must remain visible.

Ignoring whitespace is a text-comparison option: spaces inside strings can be significant to a program. Use the raw comparison when deciding which source to keep.

## Structural JSON

Choose **JSON structure** from Comparison mode. Object-key order is ignored; array order remains meaningful. JSON values are compared without rounding large numbers.

Left:

```json
{"user":{"active":true},"timeout":30,"large":9007199254740993,"items":[1,2],"nullable":null}
```

Right:

```json
{"items":[2,1],"large":9007199254740994,"user":{"active":false,"email":"ada@example.test"},"timeout":"30"}
```

| Check | Expected result |
| --- | --- |
| Boolean | `$.user.active` changes from `true` to `false`. |
| Addition | `$.user.email` is added with its string value. |
| Type | `$.timeout` changes from number `30` to string `"30"`. |
| Precision | `$.large` shows both complete integer values without rounding. |
| Missing versus null | `$.nullable` is removed; missing is not treated as equal to `null`. |
| Arrays | The changed order in `$.items` is reported. Array objects are compared by position; no inferred `id` matching or move detection is promised. |
| Object order only | Compare `{"a":1,"b":2}` with `{"b":2,"a":1}`: no structural changes. |
| Filter | Enter a changed path or value in Filter JSON changes and confirm the matching rows remain visible; clear it to restore all rows. |
| Prototype-named keys | Compare `{"__proto__":{"active":false},"constructor":1}` with `{"__proto__":{"active":true},"constructor":2}`: both changes are reported as ordinary data. |
| Invalid input | Incomplete JSON, trailing commas, and duplicate object keys produce readable errors. Fix the source and confirm a new result replaces the error. |
| Scalar values | Compare `null` with `false`, or `1` with `"1"`: a root-level type change is reported. |
| Literal markup | A JSON string containing `<img>` or `<script>` remains literal text in the change table. |

## Editing, files, and exports

- [ ] Use **Load left file** and **Load right file** with two disposable UTF-8 files. Check the file labels and complete contents. Repeat by dragging one file onto each side.
- [ ] Load UTF-8 files containing a byte-order mark (BOM), Unicode, and CRLF line endings. Save each original side and verify the output retains all three. Try invalid UTF-8 bytes: a readable error must appear without replacing the previous source. UTF-16 and legacy encodings need conversion to UTF-8 before loading.
- [ ] Load `.js`, `.ts`, `.json`, `.sql`, and `.txt` examples; verify the selected language and use the language control when needed.
- [ ] Use Paste left/right. Clipboard denial should display a readable error; direct keyboard paste must still work.
- [ ] In raw Side by side mode, select a change and use **Copy change to right**. Only that change is copied. Use **Undo right** to restore it, then repeat in the opposite direction.
- [ ] Type several changes, wait for recalculation, then undo. Recalculation must preserve editor undo history.
- [ ] On macOS desktop, use **Edit → Undo** and **Edit → Select All** while a comparison editor is focused. They must operate on that comparison editor, leaving the underlying note untouched.
- [ ] While Compare is open, try the note's **Move block**, **Delete block**, **Switch buffer**, and Settings menu shortcuts. They must not open hidden dialogs, steal comparison focus, or change the underlying note. Use Compare's **Save** buttons to export comparison text.
- [ ] Copy or save either side and compare its contents with the visible source. Saving creates an export instead of silently overwriting the imported file.
- [ ] Export a patch and apply it to a copy of the original left source with a standard patch tool. It must produce the original right source. A patch always represents exact source texts, even when the visible comparison has formatting or ignore options enabled.
- [ ] Close Compare and reopen it. Previously compared text must not be written into stored preferences or silently inserted into the note.

## Keyboard, appearance, and recovery

- [ ] Tab/Shift+Tab stay within Compare, including both editors and toolbar controls.
- [ ] Escape closes Compare and returns focus to the note, except while an editor search panel is handling Escape.
- [ ] Check light and dark themes, a smaller window, and long filenames. Text, added/removed indicators, controls, and focus outlines remain readable.
- [ ] Try an oversized source and a deeply nested JSON document. A readable error appears; the workspace remains usable and a smaller comparison succeeds afterward.
- [ ] Edit quickly during computation. An older result must not replace the newest comparison.
- [ ] Close during computation and immediately reopen. The old result must not appear in the new workspace.

## Supported limits

Each original source is limited to **2 MiB of UTF-8 text**. A formatted preview can contain up to **4 MiB per side**. Comparisons run in a worker with an **8-second timeout**; text diff and patch calculations also have shorter internal bounds. If character-level comparison is too expensive, a warning explains that larger sections are highlighted instead. A comparison with too many line edits is rejected rather than showing a partial result.

Structural JSON supports nesting up to **128 levels**, at most **100,000 visited values**, and **5,000 reported changes**. It treats numerically equivalent JSON numbers such as `1` and `1.0` as equal while preserving exact values for larger numbers. Arrays are compared by index. These limits are intended for source files and development payloads, not multi-gigabyte logs or directory comparisons.

## Automated checks

```sh
nvm use
npm run test:main -- --run tests/main/compare.test.js
HEYNOTE_TEST_PORT=3348 npx playwright test tests/playwright/compare.spec.js --project=chromium --workers=1
```

For installed Google Chrome, add `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` before `npx`. Choose another free `HEYNOTE_TEST_PORT` if needed. The test server refuses to silently reuse an unrelated service already listening on that port.
