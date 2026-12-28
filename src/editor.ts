/**
 * Runs inside Overleaf's page and adds an extension to its CodeMirror editor.
 *
 * Everything that depends on Overleaf is in this file. Overleaf fires
 * `UNSTABLE_editor:extensions` when it creates an editor, and hands over its
 * own CodeMirror objects. It calls this hook unsupported, so if marks stop
 * appearing after an Overleaf update, look here first.
 */
import type { syntaxTree } from '@codemirror/language'
import type { Extension, Range, StateEffect, StateField } from '@codemirror/state'
import type {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view'
import { createChecker } from './checker.ts'
import { extractParagraphs, locate, type Paragraph } from './latex.ts'
import type { Finding } from './messages.ts'

interface OverleafCodeMirror {
  Decoration: typeof Decoration
  EditorView: typeof EditorView
  StateEffect: typeof StateEffect
  StateField: typeof StateField
  ViewPlugin: typeof ViewPlugin
  syntaxTree: typeof syntaxTree
}

/** A mistake at its position in the document. */
type Mark = Finding

const CHECK_DELAY = 600

const check = createChecker()

window.addEventListener('UNSTABLE_editor:extensions', event => {
  const { CodeMirror, extensions } = (
    event as CustomEvent<{
      CodeMirror: OverleafCodeMirror
      extensions: Extension[]
    }>
  ).detail
  extensions.push(createExtension(CodeMirror))
})

function createExtension(cm: OverleafCodeMirror): Extension {
  const setMarks = cm.StateEffect.define<Mark[]>()

  const marksField = cm.StateField.define<DecorationSet>({
    create: () => cm.Decoration.none,
    update(marks, transaction) {
      if (transaction.docChanged) {
        // A mark whose words are being edited is out of date.
        transaction.changes.iterChangedRanges((from, to) => {
          marks = marks.update({
            filterFrom: from,
            filterTo: to,
            filter: () => false,
          })
        })
        marks = marks.map(transaction.changes)
      }
      for (const effect of transaction.effects) {
        if (effect.is(setMarks)) {
          marks = cm.Decoration.set(effect.value.map(toDecoration), true)
        }
      }
      return marks
    },
    provide: field => cm.EditorView.decorations.from(field),
  })

  function toDecoration(mark: Mark): Range<Decoration> {
    return cm.Decoration.mark({
      class: `oo-mark oo-${category(mark.kind)}`,
      mark,
    }).range(mark.from, mark.to)
  }

  const watcher = cm.ViewPlugin.define(view => {
    let timer: number | undefined
    let destroyed = false
    let firstCheck = true

    async function run() {
      const { doc } = view.state
      const source = doc.toString()
      if (!isLatex(cm.syntaxTree(view.state).type.name, source)) return
      const paragraphs = extractParagraphs(source)

      const show = (results: Finding[][]) => {
        // If the text changed in the meantime, another check is already due.
        if (destroyed || !view.state.doc.eq(doc)) return
        const marks = placeMarks(source, paragraphs, results)
        view.dispatch({ effects: setMarks.of(marks) })
      }
      // The first check of a long document takes a few seconds, so show marks
      // as they come in. Later on, partial results would hide existing marks.
      const isFirst = firstCheck
      firstCheck = false
      show(
        await check(
          paragraphs.map(paragraph => paragraph.text),
          results => isFirst && show(results)
        )
      )
    }

    function schedule() {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        run().catch(error => console.warn('[Overleaf Overlay]', error))
      }, CHECK_DELAY)
    }

    schedule()
    return {
      update(update: ViewUpdate) {
        if (update.docChanged) schedule()
      },
      destroy() {
        destroyed = true
        clearTimeout(timer)
      },
    }
  })

  const theme = cm.EditorView.baseTheme({
    '.oo-mark': {
      textDecoration: 'underline 2px',
      textUnderlineOffset: '3px',
      textDecorationSkipInk: 'none',
    },
    '.oo-spelling': { textDecorationColor: '#d93025' },
    '.oo-grammar': { textDecorationColor: '#1a73e8' },
    '.oo-style': { textDecorationColor: '#c77700' },
  })

  return [marksField, watcher, theme]
}

function placeMarks(
  source: string,
  paragraphs: Paragraph[],
  results: Finding[][]
): Mark[] {
  const marks: Mark[] = []
  paragraphs.forEach((paragraph, i) => {
    for (const finding of results[i] ?? []) {
      // List items and text after a formula often start in lower case.
      if (finding.kind === 'Capitalization' && finding.from === 0) continue
      const place = locate(source, paragraph, finding)
      if (place) marks.push({ ...finding, ...place })
    }
  })
  return marks
}

/** The tree is still unnamed while Overleaf loads the language. */
function isLatex(language: string, source: string): boolean {
  if (language) return language === 'LaTeX'
  return /\\(?:begin|section|chapter|documentclass)\b/.test(source)
}

function category(kind: string): 'spelling' | 'grammar' | 'style' {
  switch (kind) {
    case 'Spelling':
    case 'Typo':
      return 'spelling'
    case 'Enhancement':
    case 'Formatting':
    case 'Readability':
    case 'Redundancy':
    case 'Regionalism':
    case 'Style':
    case 'WordChoice':
      return 'style'
    default:
      return 'grammar'
  }
}
