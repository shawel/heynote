# Developer Tools: manual acceptance tests

This release implements the difficulty 1–3 tools from the roadmap, plus JWT signing and verification. Other higher-difficulty features remain outside this release: executable JavaScript/HTML, plugins and Boop script compatibility, saved tool chains, ICU regex compatibility, QR reading, PHP runtime tools, code generation, and external app integrations.

For everyday transformations, select text and press **Cmd/Ctrl+B**, find an action, and press **Enter** to apply it immediately. The [Quick tools test guide](testing-quick-tools.md) covers this shorter workflow, its 115 actions, repeat shortcuts, and selection behavior. The full panel below remains available for options and previews.

## Start and open the tools

Use Node 24 (`nvm use` reads the repository's `.nvmrc`). Install dependencies with `npm install`, then start the desktop app with `npm run dev`. The browser version is available through `npm run webapp:dev`.

1. Put some text in a disposable Heynote block.
2. Open the command palette with **Cmd+Shift+P** on macOS or **Ctrl+Shift+P** on Windows/Linux.
3. Search for **Open developer tools** or an individual tool, such as **Base64 Encode**.
4. Review Input and the tool options. Press **Run**, or **Cmd/Ctrl+Enter**.
5. Review Output. Running a tool does not modify the note.
6. Choose **Replace selection / block**, **Insert new block**, **Copy**, or **Save text**. Image tools also offer **Save image**.

Assign shortcuts to any tool in Settings → Key Bindings. **Repeat last developer tool** opens and runs the last tool on the new selection/block with its last options from this session. Results still require an explicit apply action. JWT signing and verification reopen without running and require the key to be entered again. After restarting, the remembered tool opens with default options.

## Detailed tool cases

Each guide contains copyable examples and expected output. The tables cover every registered command, including the variants grouped into families.

There are **144 tools** in the full panel. You can paste a Tool ID from a table (for example, `json-sort-keys`) into the panel's search field to find the exact tool.

- [Text, encodings, hashes, generators and small utilities](testing-tools-text.md)
- [JSON, YAML, CSV, markup, code, dates, colors and structured conversions](testing-tools-data.md)
- [JWT, regex, diff, previews, cron, QR, images and certificates](testing-tools-inspect.md)
- [JWT signing, verification, claims, and key handling](testing-jwt-tools.md)
- [Compare workspace: files, code, structural JSON, merging, and patches](testing-compare.md)

Use the following checklist for the shared editor workflow. Record failures with the tool name, input, options, operating system, and actual versus expected output. Use disposable sample data in reports.

## First smoke test

- [ ] In a text block containing `hello`, run **Base64 Encode**. Output is `aGVsbG8=`; the note still contains `hello`.
- [ ] Click **Replace selection / block**. Only that block changes. One Undo restores `hello`; Redo reapplies the result.
- [ ] Run **Base64 Decode**, then **Insert new block**. A new block contains `hello`; the original encoded block remains.
- [ ] Run **SHA-256 Hash** on `abc`. Expected: `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
- [ ] Run **Preview Markdown / export HTML** on `# Hello`. A heading is visible and HTML appears in Output.
- [ ] Run **Compare text** with Input `cat` and Compare with `car`, choosing Characters. The changed character appears as removed/added in the preview.

## Selection, blocks, and undo

- [ ] With no text selected, only the current block is used. Other blocks, languages, and creation dates stay intact.
- [ ] Select `hello` inside `before hello after`. Run Uppercase and replace. Result: `before HELLO after`.
- [ ] Select text across two blocks. The panel reports multiple ranges and makes Input read-only. Each block's selected content is processed separately; hidden delimiters never become input.
- [ ] Make two separate selections with multiple cursors. Each nonempty selection is transformed once. One Undo restores all of them.
- [ ] With multiple empty cursors and no selected text, the main cursor's block is the input.
- [ ] A multi-range conversion fails atomically: if one range has invalid input, no result is applied to any range.
- [ ] Use **Insert new block** with multiple results. Each result gets a separate block with its output language where supplied.
- [ ] Unicode survives a Base64 round trip: `Hello 🌍 — café — ሰላም`.
- [ ] Leading/trailing whitespace is preserved by encoding tools; trimming happens only when explicitly selected or documented for the parser.
- [ ] An empty block works with generators. Invalid empty input in parsers produces a visible error.
- [ ] Output containing a reserved `∞∞∞` block marker cannot be applied to the note; Copy/Save remain available.
- [ ] Partial replacements cannot create a hidden delimiter. Put `prefix`, `∞∞∞TEXT`, `suffix` on separate lines, select only `TEXT`, lowercase it, and try Replace. Applying is rejected and the block count stays unchanged.
- [ ] If the underlying note changes while the panel is open, applying an old result is rejected. Close and reopen tools to capture fresh input.
- [ ] Read-only buffers cannot be modified through Apply actions.

## Errors, cancellation, and previews

- [ ] Decode malformed Base64 (`%%%`) and format malformed JSON (`{"a":}`). A readable error appears; Apply is disabled; the note remains unchanged.
- [ ] Fix the input and run again. The previous error clears and valid output becomes available.
- [ ] Changing input, tool, or options clears old output so it cannot be applied accidentally.
- [ ] Run a pathological regex `(a+)+$` against many `a` characters followed by `!`. The app remains responsive; Cancel stops it. Leaving it running stops after approximately 15 seconds.
- [ ] Closing the panel cancels an active run. Reopening and running a simple tool still works.
- [ ] Input including options is limited to 2 MB per run; output to 8 MB. Oversized requests produce errors. At most 100 selected ranges are accepted.
- [ ] Previews run without scripts, navigation, forms, or remote resource loading. Follow the hostile HTML example in the inspector guide.
- [ ] With multiple results, the visual preview is labeled as showing the first result; all textual results appear in Output and can be applied together.
- [ ] Decode JWT output clearly says **UNVERIFIED**. Verify JWT reports signature validity separately from claim checks; expired tokens must not show an overall valid result. Certificate inspection makes no claim that a certificate is trusted.

## Finding tools and working with files

- [ ] Search by name/category; the list filters correctly. Keyboard Tab navigation stays in the dialog. Escape closes it and restores editor focus.
- [ ] On desktop, Cmd/Ctrl+A selects the focused tool input's text, and Undo/Redo edit that field without changing the underlying note.
- [ ] Favorite a tool, filter Favorites only, close/reopen, then restart the app. The favorite remains.
- [ ] Recently used tools rise in the list. Valid JSON, URLs, Base64, timestamps, JWTs, colors, image data URLs, and PEM certificates suggest relevant tools without executing them.
- [ ] Repeat last tool uses the new note input, not an old input. Non-sensitive options survive closing the panel within the session; JWT keys never do. Repeating a JWT signing/verification tool waits for a new key and an explicit Run.
- [ ] Paste reads clipboard text only when pressed. Copy copies output only when pressed.
- [ ] Load a UTF-8 text file. Its contents appear in Input without changing the note.
- [ ] Load SVG into SVG conversion tools as text. Load a raster image into **Image ↔ Base64 / data URL** and verify preview, Base64/data URL/CSS output, and image download.
- [ ] Save a text result and reopen it; content matches Output. JSON/HTML/Markdown and other known output languages receive useful extensions. QR output can be saved as SVG with Save image.
- [ ] Test a narrow window and both light/dark themes. Options, input/output, preview, errors, and actions remain usable.
- [ ] Run tools with the network disconnected. All transformations use bundled local code. Existing Heynote features such as currency-rate updates retain their own behavior.

Tool preferences persist only favorite/recent/last tool IDs. Tool input, output, and option values are not saved in those preferences. Sensitive options such as JWT keys are excluded from in-memory repeat options as well. Explicitly applying output to a note uses Heynote's normal persistent note storage.

## Automated validation

```sh
nvm use
npm run test:main -- --run
npx vue-tsc --noEmit
npm run webapp:build
npx playwright test tests/playwright/developer-tools.spec.js --project=chromium --workers=2
npx playwright test tests/playwright/quick-tools.spec.js --project=chromium --workers=2
npx playwright test tests/playwright/jwt-tools.spec.js --project=chromium --workers=1
npx playwright test tests/playwright/developer-tools-e2e.spec.js --project=electron --workers=1
```

If using an installed Google Chrome instead of Playwright's downloaded Chromium, prefix the Chromium command with `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome`. Other browser projects can be tested after `npx playwright install firefox webkit`. The browser integration tests exercise real workers, editor changes/undo, errors, cancellation, favorites, new blocks, and preview isolation.

## Validation completed for this implementation

Checked on macOS with Node 24.13.0 and installed Google Chrome:

| Check | Result |
| --- | --- |
| Full Vitest suite | 225 tests passed across 11 files |
| Browser integration and keyboard regressions | 36 cases passed: 9 JWT, 13 quick-tools, 9 full developer-tools, and 5 custom key binding tests. The combined serial run passed 35; the remaining case passed its focused rerun after an ambiguous Output option label was renamed Output format. |
| Production Electron integration | Passed, using a temporary notes library; includes worker loading, previews, native Undo/Select All, insertion, Cmd+B application, selection retention, the four new formatters, and signing/verification of all 13 JWT algorithms with independent Node crypto checks |
| Real worker checks | All 138 original tools executed successfully in Chrome; the four additional formatters and both JWT tools passed in production Electron workers |
| Type checking | Passed |
| Web and desktop Vite production builds | Passed |

The broader 241-test Chromium run reported 236 passes, two failures, and three stalled clipboard cases before it was stopped. The affected date-insertion and clipboard tests passed in isolated single-worker reruns; the two failures also passed against unchanged repository HEAD. The full five-test clipboard file passed serially. The cause of the parallel-run interference is not confirmed. Firefox, WebKit, Windows, and Linux were not exercised in this session and remain useful manual/cross-platform checks.
