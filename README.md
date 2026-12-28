# overleaf-overlay

A browser extension that marks grammar and writing mistakes in the
[Overleaf](https://www.overleaf.com) editor. It checks English with
[Harper](https://github.com/Automattic/harper), which runs inside the browser,
so your text never leaves your computer.

- Red underline: spelling
- Blue underline: grammar and punctuation
- Orange underline: style

LaTeX commands, formulas, citations, comments, code and tables are not checked.
Only the marks exist so far. Clicking a mark to apply or ignore a suggestion is
the next step.

## Install (Chrome or Edge)

1. Get the `dist` folder, either by unpacking a release zip or with
   `npm install && npm run build`.
2. Open `chrome://extensions` or `edge://extensions` and turn on
   **Developer mode**.
3. Click **Load unpacked** and choose the folder.
4. Reload your Overleaf project.

Overleaf's own spell checker underlines words too. To see only these marks, set
**Spell check** to **Off** in Overleaf's settings.

## Develop

```sh
npm install
npm run typecheck
npm test               # LaTeX handling
npm run test:browser   # the built extension in Chromium, with a stand-in editor
```

`npm run test:browser` needs `npx playwright install chromium`, or
`CHROMIUM_PATH` set to a Chromium binary.

| File | Job |
| --- | --- |
| `src/editor.ts` | Adds the marks to Overleaf's editor. The only file that depends on Overleaf. |
| `src/latex.ts` | Turns LaTeX into plain text and maps mistakes back to the source. |
| `src/checker.ts` | Sends changed paragraphs to the checker and remembers the results. |
| `src/bridge.ts` | Connects the page to the extension's background script. |
| `src/background.ts` | Runs Harper. |

The extension uses Overleaf's `UNSTABLE_editor:extensions` event, which
Overleaf does not officially support. If marks disappear after an Overleaf
update, start with `src/editor.ts`.
