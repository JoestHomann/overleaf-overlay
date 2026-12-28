import { locate, type Paragraph } from './latex.ts'
import type { Finding, Suggestion } from './messages.ts'

/** A mistake at its position in the document. */
export interface Mark {
  from: number
  to: number
  kind: string
  message: string
  suggestions: Suggestion[]
  /** The marked source text. */
  original: string
  /** Spaces around the mark that suggestions replace as well. */
  before: string
  after: string
  /** Identifies this mistake in the list of ignored ones. */
  ignoreKey: string
}

export interface Edit {
  from: number
  to: number
  insert: string
}

export function placeMarks(
  source: string,
  paragraphs: Paragraph[],
  results: Finding[][],
  ignored: ReadonlySet<string>
): Mark[] {
  const marks: Mark[] = []
  paragraphs.forEach((paragraph, i) => {
    for (const finding of results[i] ?? []) {
      // List items and text after a formula often start in lower case.
      if (finding.kind === 'Capitalization' && finding.from === 0) continue
      const place = locate(source, paragraph, finding)
      if (!place) continue
      const ignoreKey = getIgnoreKey(paragraph.text, finding)
      if (ignored.has(ignoreKey)) continue
      const { from, to, editFrom, editTo } = place
      marks.push({
        ...finding,
        from,
        to,
        original: source.slice(from, to),
        before: source.slice(editFrom, from),
        after: source.slice(to, editTo),
        ignoreKey,
      })
    }
  })
  return marks
}

/** Whether ignoring this mistake ignores the word in every document. */
export function isWord({ kind, original }: Pick<Mark, 'kind' | 'original'>) {
  return isSpelling(kind) && !/\s/.test(original.trim())
}

export function isSpelling(kind: string): boolean {
  return kind === 'Spelling' || kind === 'Typo'
}

/**
 * An ignored word stays ignored everywhere. Any other mistake is ignored only
 * between the same words, because ignoring "an" once must not hide the next
 * wrong "an".
 */
export function getIgnoreKey(text: string, finding: Finding): string {
  const { from, to, kind, message } = finding
  const original = text.slice(from, to).trim()
  if (isWord({ kind, original })) return `word:${original.toLowerCase()}`
  const before = text.slice(0, from).trim().split(' ').slice(-2).join(' ')
  const after = text.slice(to).trim().split(' ').slice(0, 2).join(' ')
  return `place:${JSON.stringify([message, before, original, after])}`
}

/** The change that applies a suggestion to a mark at its current position. */
export function toEdit(mark: Mark, suggestion: Suggestion): Edit {
  const from = mark.from - mark.before.length
  const to = mark.to + mark.after.length
  const text = suggestion.text.replace(/[%&#$_]/g, '\\$&')
  switch (suggestion.action) {
    case 'replace':
      return { from, to, insert: text }
    case 'remove':
      return { from, to, insert: '' }
    case 'insertAfter':
      return { from: to, to, insert: text }
  }
}

/** The marked text as it would read with the suggestion. */
export function preview(mark: Mark, suggestion: Suggestion): string {
  if (suggestion.action === 'remove') return ''
  const { original, before, after } = mark
  const text =
    suggestion.action === 'replace'
      ? suggestion.text
      : before + original + after + suggestion.text
  return text.trim()
}
