import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractParagraphs } from '../src/latex.ts'
import { placeMarks, preview, toEdit } from '../src/marks.ts'
import type { Finding, Suggestion } from '../src/messages.ts'

function mark(
  source: string,
  original: string,
  suggestion: Suggestion,
  { kind = 'Grammar', ignored = [] as string[] } = {}
) {
  const paragraphs = extractParagraphs(source)
  const results = paragraphs.map(({ text }): Finding[] => {
    const from = text.indexOf(original)
    if (from < 0) return []
    const to = from + original.length
    return [{ from, to, kind, message: 'Wrong.', suggestions: [suggestion] }]
  })
  return placeMarks(source, paragraphs, results, new Set(ignored))
}

function apply(source: string, original: string, suggestion: Suggestion) {
  const [found] = mark(source, original, suggestion)
  assert.ok(found)
  const { from, to, insert } = toEdit(found, suggestion)
  return source.slice(0, from) + insert + source.slice(to)
}

test('replaces, removes and inserts', () => {
  const replace = (text: string) => ({ action: 'replace' as const, text })
  assert.equal(apply('A \\emph{teh} cat.', 'teh', replace('the')), 'A \\emph{the} cat.')
  assert.equal(apply('It is is on.', ' is', { action: 'remove', text: '' }), 'It is on.')
  assert.equal(apply('Well I go.', 'Well', { action: 'insertAfter', text: ',' }), 'Well, I go.')
  assert.equal(apply('One , two.', ' ,', replace(',')), 'One, two.')
  assert.equal(apply('Tom and co.', 'and', replace('&')), 'Tom \\& co.')
})

test('marks leave out spaces at the ends', () => {
  const [found] = mark('One , two.', ' ,', { action: 'replace', text: ',' })
  assert.equal(found?.original, ',')
  assert.equal(preview(found!, found!.suggestions[0]!), ',')
})

test('an ignored word is ignored everywhere, in any case', () => {
  const suggestion: Suggestion = { action: 'replace', text: 'x' }
  const options = { kind: 'Spelling' }
  const [found] = mark('Some homotopy here.', 'homotopy', suggestion, options)
  const ignored = [found!.ignoreKey]
  assert.deepEqual(mark('Homotopy.', 'Homotopy', suggestion, { ...options, ignored }), [])
})

test('another mistake is ignored only between the same words', () => {
  const suggestion: Suggestion = { action: 'replace', text: 'a' }
  const [found] = mark('It is an cat.', 'an', suggestion)
  const ignored = [found!.ignoreKey]
  assert.equal(mark('It is an cat.', 'an', suggestion, { ignored }).length, 0)
  assert.equal(mark('It is an dog.', 'an', suggestion, { ignored }).length, 1)
})
