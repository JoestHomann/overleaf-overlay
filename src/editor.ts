/**
 * Runs inside Overleaf's page and adds an extension to its CodeMirror editor.
 *
 * Everything that depends on Overleaf is in this file. Overleaf fires
 * `UNSTABLE_editor:extensions` when it creates an editor, and hands over its
 * own CodeMirror objects. It calls this hook unsupported, so if marks stop
 * appearing after an Overleaf update, look here first.
 */
import type { syntaxTree } from '@codemirror/language'
import type { EditorState, Extension, Range, StateEffect, StateField } from '@codemirror/state'
import type {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view'
import type { isolateHistory } from '@codemirror/commands'
import { createBackgroundClient } from './background-client.ts'
import { createChecker } from './checker.ts'
import { extractParagraphs } from './latex.ts'
import { isSpelling, placeMarks, toEdit, type Mark } from './marks.ts'
import type { Finding, Suggestion } from './messages.ts'
import { Popup, type Place } from './popup.ts'

interface OverleafCodeMirror {
  Decoration: typeof Decoration
  EditorView: typeof EditorView
  StateEffect: typeof StateEffect
  StateField: typeof StateField
  ViewPlugin: typeof ViewPlugin
  syntaxTree: typeof syntaxTree
  /** Missing in older versions of Overleaf. */
  isolateHistory?: typeof isolateHistory
}

const CHECK_DELAY = 600

const callBackground = createBackgroundClient()
const check = createChecker(callBackground)

const ignored = new Set<string>()
const ignoredLoaded = callBackground('loadIgnored', null).then(
  keys => keys.forEach(key => ignored.add(key)),
  warn
)

function warn(error: unknown) {
  console.warn('[Overleaf Overlay]', error)
}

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
      await ignoredLoaded
      const paragraphs = extractParagraphs(source)

      const show = (results: Finding[][]) => {
        // If the text changed in the meantime, another check is already due.
        if (destroyed || !view.state.doc.eq(doc)) return
        const marks = placeMarks(source, paragraphs, results, ignored)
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
        run().catch(warn)
      }, CHECK_DELAY)
    }

    /** The mark that the popup is about. */
    let open: Mark | undefined
    const popup = new Popup(() => (open = undefined))

    function openPopup(mark: Mark) {
      const place = placeOf(view, mark)
      if (!place) return
      popup.showMark(mark, place, {
        canEdit: !view.state.readOnly,
        apply: suggestion => open && apply(open, suggestion),
        ignore: () => open && ignore(open),
      })
      open = mark
    }

    function apply(mark: Mark, suggestion: Suggestion) {
      popup.close()
      const changes = toEdit(mark, suggestion)
      view.dispatch({
        changes,
        selection: { anchor: changes.from + changes.insert.length },
        userEvent: 'input.complete',
        // Makes one undo step out of it.
        annotations: cm.isolateHistory?.of('full'),
      })
      view.focus()
    }

    function ignore(mark: Mark) {
      const place = placeOf(view, mark)
      popup.close()
      setIgnored(mark, true)
      if (place) {
        popup.showIgnored(mark, place, () => {
          popup.close()
          setIgnored(mark, false)
        })
      }
    }

    function setIgnored({ ignoreKey }: Mark, isIgnored: boolean) {
      if (isIgnored) ignored.add(ignoreKey)
      else ignored.delete(ignoreKey)
      callBackground(isIgnored ? 'ignore' : 'unignore', ignoreKey).catch(warn)
      run().catch(warn) // answered from memory, so this is quick
    }

    /** Other people can edit while the popup is open, so it follows its mark. */
    function followMark(update: ViewUpdate) {
      if (!open) return
      const from = update.changes.mapPos(open.from, 1)
      const { ignoreKey } = open
      const current = marksAt(update.state, from).find(
        mark => mark.from === from && mark.ignoreKey === ignoreKey
      )
      if (current) {
        open = current
        movePopup()
      } else popup.close()
    }

    function movePopup() {
      view.requestMeasure({
        key: popup,
        read: () => open && placeOf(view, open),
        write: place => {
          if (place) popup.move(place)
          else popup.close()
        },
      })
    }

    function onClick(event: MouseEvent) {
      if (event.button !== 0 || !view.state.selection.main.empty) return
      if (!(event.target as Element).closest?.('.oo-mark')) return
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos === null) return
      // Marks can overlap. The shortest one is the most specific.
      const [mark] = marksAt(view.state, pos).sort(
        (a, b) => a.to - a.from - (b.to - b.from)
      )
      if (mark) openPopup(mark)
    }

    view.contentDOM.addEventListener('click', onClick)
    view.scrollDOM.addEventListener('scroll', movePopup)
    schedule()
    return {
      update(update: ViewUpdate) {
        if (update.docChanged) schedule()
        if (update.docChanged || update.transactions.length) followMark(update)
        else if (update.geometryChanged) movePopup()
      },
      destroy() {
        destroyed = true
        clearTimeout(timer)
        popup.close()
        view.contentDOM.removeEventListener('click', onClick)
        view.scrollDOM.removeEventListener('scroll', movePopup)
      },
    }
  })

  /** The marks at a position, with their current offsets. */
  function marksAt(state: EditorState, pos: number): Mark[] {
    const found: Mark[] = []
    state.field(marksField).between(pos, pos, (from, to, decoration) => {
      found.push({ ...(decoration.spec.mark as Mark), from, to })
    })
    return found
  }

  const theme = cm.EditorView.baseTheme({
    '.oo-mark': {
      textDecoration: 'underline 2px',
      textUnderlineOffset: '3px',
      textDecorationSkipInk: 'none',
      cursor: 'pointer',
    },
    '.oo-spelling': { textDecorationColor: '#d93025' },
    '.oo-grammar': { textDecorationColor: '#1a73e8' },
    '.oo-style': { textDecorationColor: '#c77700' },
  })

  return [marksField, watcher, theme]
}

/** Where a mark is on the screen, or null when it is scrolled out of view. */
function placeOf(view: EditorView, mark: Mark): Place | null {
  const coords = view.coordsAtPos(mark.from, 1)
  const editor = view.scrollDOM.getBoundingClientRect()
  if (!coords || coords.bottom < editor.top || coords.top > editor.bottom) {
    return null
  }
  return coords
}

/** The tree is still unnamed while Overleaf loads the language. */
function isLatex(language: string, source: string): boolean {
  if (language) return language === 'LaTeX'
  return /\\(?:begin|section|chapter|documentclass)\b/.test(source)
}

function category(kind: string): 'spelling' | 'grammar' | 'style' {
  if (isSpelling(kind)) return 'spelling'
  switch (kind) {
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
