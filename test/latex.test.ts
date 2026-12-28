import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractParagraphs, locate, PLACEHOLDER as X } from '../src/latex.ts'

const texts = (source: string) => extractParagraphs(source).map(p => p.text)

const cases: [string, string, string[]][] = [
  ['inline math', 'The value $x^2$ is \\(y\\) big.', [`The value ${X} is ${X} big.`]],
  ['escaped dollar', 'It costs 5\\$ and 10\\% more.', ['It costs 5$ and 10% more.']],
  ['formatting', 'A \\textbf{very \\emph{bold}} word.', ['A very bold word.']],
  ['comments', 'One % two $ {\n  three.', ['One three.']],
  ['paragraphs', 'One.\n\nTwo\nlines.', ['One.', 'Two lines.']],
  ['trailing citation', 'As shown before~\\cite[p.~3]{a,b}. Next.', ['As shown before. Next.']],
  ['citation as noun', 'As shown in~\\cite{a} we go.', [`As shown in ${X} we go.`]],
  ['reference', 'See Figure~\\ref{fig:a}.', [`See Figure ${X}.`]],
  ['heading', '\\section{The Start}\\label{s}\nText here.', ['The Start', 'Text here.']],
  ['footnote', 'We go\\footnote{An aside.} home.', ['An aside.', 'We go home.']],
  ['display math', 'We get\n\\begin{equation}\\label{e}\n a = b,\n\\end{equation}\nwhere it ends.', [`We get ${X}, where it ends.`]],
  ['align star', 'So \\begin{align*} a &= b \\\\ c &= d. \\end{align*}', [`So ${X}.`]],
  ['verbatim', 'Before.\n\\begin{verbatim}\nteh $ code\n\\end{verbatim}\nAfter.', ['Before.', 'After.']],
  ['list', '\\begin{itemize}\n\\item One thing\n\\item[b] Two things\n\\end{itemize}', ['One thing', 'Two things']],
  ['figure', '\\begin{figure}[ht]\n\\includegraphics[width=1cm]{a.png}\n\\caption{A nice cat.}\n\\end{figure}', ['A nice cat.']],
  ['accents', 'Schr\\"odinger met Fran\\c{c}ois and \\"{O}ye.', ['Schrödinger met François and Öye.']],
  ['quotes and dashes', "``Yes''---he said.", ['“Yes”—he said.']],
  ['unknown macro', 'We use \\ours{} and \\foo{bar} here.', [`We use ${X} and ${X} here.`]],
  ['unknown macro with prose', '\\change{this is prose} here.', ['this is prose here.']],
  ['verb', 'Call \\verb|a % b| now.', [`Call ${X} now.`]],
  ['href', 'Visit \\href{http://a.b/%20c}{our page} now.', ['Visit our page now.']],
  ['index variants', 'A type\\indexdef{type!of thing} is here.', ['A type is here.']],
  ['url', 'Visit \\url{http://a.b/%20c} now.', [`Visit ${X} now.`]],
  ['preamble', '\\documentclass{article}\n\\newcommand{\\a}{teh}\n\\title{My Title}\n\\begin{document}\nHello there.\n\\end{document}\nteh', ['My Title', 'Hello there.']],
  ['setup-only file', '\\documentclass{article}\nteh thing', []],
  ['unclosed math', 'Hello there $x + ', [`Hello there ${X}`]],
  ['unclosed group', 'Hello \\textbf{there', ['Hello there']],
]

for (const [name, source, expected] of cases) {
  test(name, () => assert.deepEqual(texts(source), expected))
}

test('plain words map back to their place in the source', () => {
  const source = '\\section{A}\nThe \\textbf{bold} cat $x$ text\n  wraps teh line~here.'
  for (const word of ['bold', 'teh', 'line here', 'text wraps', 'text']) {
    const paragraph = extractParagraphs(source)[1]!
    const from = paragraph.text.indexOf(word)
    const place = locate(source, paragraph, { from, to: from + word.length })
    if (word === 'text') assert.equal(place, null, 'next to math')
    else {
      assert.ok(place, word)
      assert.equal(source.slice(place.from, place.to).replace(/[\s~]+/g, ' '), word)
    }
  }
})

test('mistakes that span hidden LaTeX are not located', () => {
  const source = 'We saw it before~\\cite{a} and and left.'
  const paragraph = extractParagraphs(source)[0]!
  const at = (word: string) => {
    const from = paragraph.text.indexOf(word)
    return locate(source, paragraph, { from, to: from + word.length })
  }
  assert.equal(at('before and'), null)
  assert.ok(at('and and'))
})

test('every cut-off document can be read', () => {
  const source = cases.map(([, text]) => text).join('\n')
  for (let i = 0; i <= source.length; i++) {
    for (const p of extractParagraphs(source.slice(0, i))) {
      assert.equal(p.from.length, p.text.length)
    }
  }
})
