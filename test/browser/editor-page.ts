/**
 * A stand-in for Overleaf's editor. It creates a CodeMirror 6 editor and
 * offers it to extensions the same way Overleaf does (see
 * extensions/third-party-extensions.ts in Overleaf's source).
 */
import { history, isolateHistory, undo } from '@codemirror/commands'
import { EditorState, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'

const language = new URLSearchParams(location.search).get('language')
const syntaxTree = () => ({ type: { name: language ?? 'LaTeX' } })

const extensions: Extension[] = []
window.dispatchEvent(
  new CustomEvent('UNSTABLE_editor:extensions', {
    detail: {
      CodeMirror: { Decoration, EditorView, StateEffect, StateField, ViewPlugin, isolateHistory, syntaxTree },
      extensions,
    },
  })
)

const view = new EditorView({
  parent: document.body,
  state: EditorState.create({
    doc: document.querySelector('#source')!.textContent!,
    extensions: [EditorView.lineWrapping, history(), extensions],
  }),
})
Object.assign(window, { view, undo: () => undo(view) })
