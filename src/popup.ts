import { isWord, preview, type Mark } from './marks.ts'
import type { Suggestion } from './messages.ts'

const MAX_SUGGESTIONS = 5
const UNDO_TIME = 6000
const GAP = 6

const CSS = `
  :host { all: initial; position: fixed; z-index: 10000; }
  .box {
    box-sizing: border-box; width: max-content; max-width: 340px;
    padding: 12px; border: 1px solid #c9ced6; border-radius: 6px;
    background: #fff; color: #1b222c; box-shadow: 0 4px 14px rgb(0 0 0 / 18%);
    font: 14px/1.4 "Noto Sans", system-ui, sans-serif;
  }
  p { margin: 0 0 10px; overflow-wrap: anywhere; }
  .options { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
  .actions { display: flex; gap: 8px; }
  button {
    padding: 4px 10px; border: 1px solid #8d96a5; border-radius: 4px;
    background: #fff; color: inherit; font: inherit; cursor: pointer;
    overflow-wrap: anywhere; text-align: left;
  }
  button:hover { background: #f1f3f6; }
  button:focus-visible { outline: 2px solid #1a73e8; outline-offset: 1px; }
  button:disabled { opacity: .5; cursor: default; }
  .options button[aria-pressed="true"] {
    border-color: #0b6b3a; background: #e6f4ec; font-weight: 600;
  }
  .apply { border-color: #0b6b3a; background: #0b6b3a; color: #fff; }
  .apply:hover { background: #095730; }
  .notice { display: flex; align-items: center; gap: 12px; }
  .notice p { margin: 0; }
`

export interface Place {
  left: number
  top: number
  bottom: number
}

export interface PopupActions {
  canEdit: boolean
  apply(suggestion: Suggestion): void
  ignore(): void
}

/** The box that shows a mistake with its suggestions. */
export class Popup {
  private readonly host = document.createElement('div')
  private readonly box = document.createElement('div')
  private timer: number | undefined
  private readonly onClose: () => void

  constructor(onClose: () => void) {
    this.onClose = onClose
    this.host.className = 'oo-popup'
    // A shadow root keeps Overleaf's styles out, and a constructed style
    // sheet is not affected by the page's content security policy.
    const root = this.host.attachShadow({ mode: 'open' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(CSS)
    root.adoptedStyleSheets = [sheet]
    this.box.className = 'box'
    root.append(this.box)
    // Clicking the box must not take the cursor out of the editor.
    this.box.addEventListener('mousedown', event => event.preventDefault())
  }

  get isOpen() {
    return this.host.isConnected
  }

  showMark(mark: Mark, place: Place, actions: PopupActions) {
    const suggestions = mark.suggestions
      .filter(s => preview(mark, s) !== mark.original)
      .slice(0, MAX_SUGGESTIONS)
    let chosen = suggestions[0]

    const message = document.createElement('p')
    message.textContent = mark.message.replace(/`([^`]*)`/g, '“$1”')

    const options = document.createElement('div')
    options.className = 'options'
    const optionButtons = suggestions.map(suggestion => {
      const text = preview(mark, suggestion)
      const option = button(text || `Remove “${mark.original}”`, () => {
        chosen = suggestion
        updateOptions()
      })
      options.append(option)
      return option
    })
    const updateOptions = () =>
      optionButtons.forEach((option, i) =>
        option.setAttribute('aria-pressed', String(suggestions[i] === chosen))
      )
    updateOptions()

    const buttons = document.createElement('div')
    buttons.className = 'actions'
    if (chosen) {
      const apply = button('Apply', () => chosen && actions.apply(chosen))
      apply.className = 'apply'
      apply.disabled = !actions.canEdit
      if (!actions.canEdit) apply.title = 'You cannot edit this document'
      buttons.append(apply)
    } else {
      options.textContent = 'No suggestion available.'
    }
    const ignore = button('Ignore', actions.ignore)
    ignore.title = isWord(mark)
      ? 'Ignore this word in all documents'
      : 'Ignore this mistake here'
    buttons.append(ignore)

    this.open([message, options, buttons], place, 'dialog')
  }

  /** Tells that a mistake is ignored, with a way back. */
  showIgnored(mark: Mark, place: Place, undo: () => void) {
    const notice = document.createElement('div')
    notice.className = 'notice'
    const text = document.createElement('p')
    text.textContent = isWord(mark)
      ? `“${mark.original}” is now ignored everywhere.`
      : 'Ignored here.'
    notice.append(text, button('Undo', undo))
    this.open([notice], place, 'status')
    this.timer = window.setTimeout(() => this.close(), UNDO_TIME)
  }

  move({ left, top, bottom }: Place) {
    const { width, height } = this.box.getBoundingClientRect()
    const fitsBelow = bottom + GAP + height <= window.innerHeight
    const y = fitsBelow ? bottom + GAP : Math.max(top - GAP - height, GAP)
    const x = Math.max(Math.min(left, window.innerWidth - width - GAP), GAP)
    this.host.style.left = `${x}px`
    this.host.style.top = `${y}px`
  }

  close() {
    clearTimeout(this.timer)
    if (!this.isOpen) return
    this.host.remove()
    document.removeEventListener('mousedown', this.closeOnOutsideClick, true)
    document.removeEventListener('keydown', this.closeOnEscape, true)
    this.onClose()
  }

  private open(content: Node[], place: Place, role: string) {
    this.close()
    this.box.replaceChildren(...content)
    this.box.setAttribute('role', role)
    this.box.setAttribute('aria-label', 'Writing suggestion')
    document.body.append(this.host)
    this.move(place)
    document.addEventListener('mousedown', this.closeOnOutsideClick, true)
    document.addEventListener('keydown', this.closeOnEscape, true)
  }

  private closeOnOutsideClick = (event: MouseEvent) => {
    if (!event.composedPath().includes(this.host)) this.close()
  }

  private closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    this.close()
  }
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.textContent = label
  element.addEventListener('click', onClick)
  return element
}
