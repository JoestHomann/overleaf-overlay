/**
 * Turns LaTeX source into paragraphs of plain text for the grammar checker,
 * and keeps track of where every character came from.
 *
 * Math, citations and other things that act as a word in the sentence become
 * PLACEHOLDER, so that the sentence around them still reads as a sentence.
 */
import type { Finding } from './messages.ts'

export const PLACEHOLDER = 'Smith'

export interface Paragraph {
  text: string
  /** Source range of each UTF-16 unit of `text`. */
  from: number[]
  to: number[]
  /** Marks the units of `text` that stand in for something else. */
  standIn: boolean[]
}

const words = (list: string) => new Set(list.trim().split(/\s+/))

/** Environments whose content is not prose. */
const SKIPPED_ENVIRONMENTS = words(`
  verbatim Verbatim lstlisting minted comment filecontents tikzpicture
  pgfpicture tabular tabularx tabulary longtable array thebibliography
  algorithm algorithmic algorithm2e
`)

const MATH_ENVIRONMENTS = words(`
  equation align gather multline eqnarray displaymath math alignat flalign
  dmath IEEEeqnarray
`)

/** Commands that vanish from the text together with their arguments. */
const DROPPED = words(`
  label index input include includeonly includegraphics bibliography
  bibliographystyle addbibresource printbibliography usepackage documentclass
  vspace hspace vskip hskip setlength addtolength setcounter addtocounter
  newcommand renewcommand providecommand newenvironment renewenvironment
  newtheorem DeclareMathOperator def let color pagecolor definecolor
  colorlet pagestyle thispagestyle pagenumbering graphicspath hypersetup
  usetikzlibrary geometry nocite rule fontsize selectlanguage
  captionsetup setstretch linespread stepcounter refstepcounter phantom
  hphantom vphantom addcontentsline markboth markright cline cmidrule
  tikzset pgfplotsset lstset newacronym newglossaryentry
  bigskip medskip smallskip
`)

/** Commands that read as a noun, whatever their arguments are. */
const NOUNS = words(`
  ref eqref autoref cref Cref vref pageref nameref verb lstinline
  mintinline SI si qty num unit ang gls Gls glspl Glspl ac acs acl acf acp
  acrshort acrlong acrfull ensuremath citet citeauthor textcite Textcite
  Citet LaTeX TeX LaTeXe BibTeX today
`)

/** Commands without a visible effect on the words. Arguments stay text. */
const TRANSPARENT = words(`
  textbf textit texttt textsc textsf textrm textmd textup textsl textnormal
  emph underline uline mbox hbox makebox text enquote foreignlanguage
  bfseries itshape ttfamily scshape sffamily rmfamily mdseries upshape
  normalfont em bf it tt sc sf rm tiny scriptsize footnotesize small
  normalsize large Large LARGE huge Huge centering raggedright raggedleft
  noindent indent protect relax left right hfill vfill hrule hline toprule
  midrule bottomrule maketitle tableofcontents listoffigures listoftables
  appendix frontmatter mainmatter backmatter newpage clearpage
  cleardoublepage pagebreak nopagebreak linebreak nolinebreak sloppy
  textquotesingle null strut allowbreak textcolor colorbox href
  begingroup endgroup bgroup egroup onehalfspacing doublespacing
  singlespacing flushbottom raggedbottom makeatletter makeatother
`)

/** Transparent commands whose first argument is not text. */
const FIRST_ARGUMENT_IS_NOT_TEXT = words(`
  textcolor colorbox href foreignlanguage
`)

/** Commands whose argument stands on its own, apart from the text around it. */
const HEADINGS = words(`
  part chapter section subsection subsubsection paragraph subparagraph title
  subtitle frametitle framesubtitle
`)

/** Same, but these can sit in the middle of a sentence. */
const ASIDES = words(`
  footnote footnotetext caption subcaption captionof marginpar todo thanks
  marginnote sidenote
`)

const BREAKS = words('par item bibitem and')
const SPACES = words('quad qquad enspace thinspace space newline')

const SYMBOLS: Record<string, string> = {
  ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', o: 'ø', O: 'Ø', aa: 'å',
  AA: 'Å', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ', dots: '…', ldots: '…',
  textellipsis: '…', textendash: '–', textemdash: '—', textbackslash: '\\',
  textasciitilde: '~', textquoteright: '’', textquoteleft: '‘', slash: '/',
}

const ACCENTS: Record<string, string> = {
  '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303',
  '=': '\u0304', '.': '\u0307', c: '\u0327', v: '\u030c', u: '\u0306',
  H: '\u030b', r: '\u030a', k: '\u0328', d: '\u0323', b: '\u0331',
}

/** After these words a citation is part of the sentence ("as shown in [3]"). */
const EXPECTS_NOUN =
  /(?:^|\s)(?:in|by|see|of|from|to|with|and|or|e\.g\.,?|cf\.|for|than|on|at|through|via|like|following|under|both)\s*$/i

export function extractParagraphs(source: string): Paragraph[] {
  return new Extractor(source).run()
}

class Extractor {
  private readonly source: string
  private pos = 0
  private readonly done: Paragraph[] = []
  private current = emptyParagraph()

  constructor(source: string) {
    this.source = source
  }

  run(): Paragraph[] {
    const [bodyStart, bodyEnd] = this.findBody()
    if (bodyStart > 0) this.readTitles(bodyStart)
    this.pos = bodyStart
    this.read(bodyEnd)
    this.finishParagraph()
    return this.done
  }

  private findBody(): [number, number] {
    const blanked = blankComments(this.source)
    const begin = blanked.indexOf('\\begin{document}')
    const end = blanked.indexOf('\\end{document}', Math.max(begin, 0))
    let start = 0
    if (begin >= 0) start = begin + '\\begin{document}'.length
    // A file with \documentclass but no body is all setup.
    else if (/\\documentclass\b/.test(blanked)) start = this.source.length
    return [start, end >= 0 ? end : this.source.length]
  }

  /** The preamble holds no prose, except for the title. */
  private readTitles(bodyStart: number) {
    const preamble = blankComments(this.source.slice(0, bodyStart))
    for (const match of preamble.matchAll(/\\(?:sub)?title\s*(?=[[{])/g)) {
      this.pos = match.index + match[0].length
      this.skipOptional()
      this.readArgument(bodyStart)
      this.finishParagraph()
    }
  }

  /** Reads text up to `end`. */
  private read(end: number) {
    const { source } = this
    while (this.pos < end) {
      const start = this.pos
      const char = source[start]!
      if (/\s/.test(char)) this.readWhitespace(end)
      else if (char === '\\') this.readCommand(end)
      else if (char === '%') this.skipComment()
      else if (char === '$') this.readDollarMath()
      else if (char === '{' || char === '}') this.pos++
      else if (char === '~') this.advance(' ', 1)
      else if (char === '&') {
        this.pos++
        this.finishParagraph()
      } else if (source.startsWith('---', start)) this.advance('—', 3)
      else if (source.startsWith('--', start)) this.advance('–', 2)
      else if (source.startsWith('``', start)) this.advance('“', 2)
      else if (source.startsWith("''", start)) this.advance('”', 2)
      else if (char === '`') this.advance('‘', 1)
      else this.advance(char, 1)
    }
    this.pos = Math.max(this.pos, end)
  }

  private readWhitespace(end: number) {
    const start = this.pos
    while (this.pos < end && /\s/.test(this.source[this.pos]!)) this.pos++
    const blankLine = /\n[^\S\n]*\n/.test(this.source.slice(start, this.pos))
    if (blankLine) this.finishParagraph()
    else this.push(' ', start, this.pos)
  }

  /** A comment also swallows its line break and the next line's indentation. */
  private skipComment() {
    const newline = this.source.indexOf('\n', this.pos)
    this.pos = newline < 0 ? this.source.length : newline + 1
    while (/[ \t]/.test(this.source[this.pos] ?? '')) this.pos++
    if (this.source[this.pos] === '\n') this.finishParagraph()
  }

  private readDollarMath() {
    const start = this.pos
    const fence = this.source.startsWith('$$', start) ? '$$' : '$'
    this.pos += fence.length
    this.finishMath(start, fence)
  }

  /** Skips to `closing` and leaves a placeholder for what was skipped. */
  private finishMath(start: number, closing: string) {
    const contentStart = this.pos
    const end = this.find(closing)
    this.pos = Math.min(end + closing.length, this.source.length)
    this.pushPlaceholder(start, this.pos)
    // Punctuation at the end of a formula belongs to the sentence.
    const content = this.source
      .slice(contentStart, end)
      .replace(/\\(?:label|tag)\s*\{[^}]*\}|\\(?:nonumber|notag)\b/g, '')
      .trimEnd()
    const last = content.at(-1)
    if (last && /[.,;]/.test(last) && content.at(-2) !== '\\') {
      this.push(last, start, this.pos, true)
    }
  }

  /** Position of the next unescaped `needle`, or the end of the source. */
  private find(needle: string): number {
    for (let i = this.pos; i < this.source.length; i++) {
      if (this.source.startsWith(needle, i)) return i
      if (this.source[i] === '\\') i++
    }
    return this.source.length
  }

  private readCommand(end: number) {
    const { source } = this
    const start = this.pos
    const next = source[start + 1] ?? ''

    if (!/[a-zA-Z@]/.test(next)) {
      this.pos = Math.min(start + 2, source.length)
      if (next === '(') this.finishMath(start, '\\)')
      else if (next === '[') this.finishMath(start, '\\]')
      else if (next === '\\') {
        if (source[this.pos] === '*') this.pos++
        this.skipOptional()
        this.push(' ', start, this.pos)
      } else if (next in ACCENTS) this.readAccent(start, ACCENTS[next]!)
      else if (/[%&_#$\{\}]/.test(next)) this.push(next, start, this.pos)
      else if (/[\s,;:]/.test(next)) this.push(' ', start, this.pos)
      return
    }

    const name = /^[a-zA-Z@]+/.exec(source.slice(start + 1, start + 65))![0]
    this.pos = start + 1 + name.length

    if (name === 'begin') return this.readEnvironment(start)
    if (name === 'end') {
      this.skipGroup()
      return this.finishParagraph()
    }
    if (name === 'verb' || name === 'lstinline' || name === 'mintinline') {
      return this.readVerbatimCommand(start, name)
    }
    if (name.length === 1 && name in ACCENTS && /^\s*\{/.test(source.slice(this.pos, this.pos + 9))) {
      return this.readAccent(start, ACCENTS[name]!)
    }
    if (source[this.pos] === '*') this.pos++

    // Many documents define their own variants, such as \indexdef.
    if (DROPPED.has(name) || name.startsWith('index')) return this.skipArguments()
    if (name === 'url' || name === 'path') {
      this.skipGroup(false)
      return this.pushPlaceholder(start, this.pos)
    }
    if (NOUNS.has(name)) {
      this.skipArguments()
      return this.pushPlaceholder(start, this.pos)
    }
    if (/cite/i.test(name)) return this.readCitation(start)
    if (Object.hasOwn(SYMBOLS, name)) {
      this.skipCommandEnd()
      return this.push(SYMBOLS[name]!, start, this.pos)
    }
    if (SPACES.has(name)) return this.push(' ', start, this.pos)
    if (BREAKS.has(name)) {
      this.finishParagraph()
      this.skipOptional()
      return
    }
    if (HEADINGS.has(name)) {
      this.finishParagraph()
      this.skipOptional()
      this.readArgument(end)
      return this.finishParagraph()
    }
    if (ASIDES.has(name)) return this.readAside(name, end)
    if (TRANSPARENT.has(name)) {
      this.skipOptional()
      // A % in a link is part of the address.
      if (FIRST_ARGUMENT_IS_NOT_TEXT.has(name)) this.skipGroup(name !== 'href')
      this.skipCommandEnd()
      return
    }
    this.readUnknown(start)
  }

  /** `\"{o}`, `\"o` or `\c{c}`. */
  private readAccent(start: number, accent: string) {
    const match = /^\s*(?:\{\s*(\\?[a-zA-Z]?)\s*\}|(\\?[a-zA-Z]))/.exec(
      this.source.slice(this.pos, this.pos + 16)
    )
    if (!match) return
    this.pos += match[0].length
    const letter = (match[1] ?? match[2] ?? '').replace('\\', '')
    this.push((letter + accent).normalize('NFC'), start, this.pos)
  }

  private readVerbatimCommand(start: number, name: string) {
    if (this.source[this.pos] === '*') this.pos++
    this.skipOptional()
    if (name === 'mintinline') this.skipGroup()
    if (this.source[this.pos] === '{') this.skipGroup()
    else {
      const closing = this.source.indexOf(
        this.source[this.pos] ?? '',
        this.pos + 1
      )
      this.pos = closing < 0 ? this.source.length : closing + 1
    }
    this.pushPlaceholder(start, this.pos)
  }

  private readCitation(start: number) {
    this.skipArguments()
    if (EXPECTS_NOUN.test(this.current.text)) {
      this.pushPlaceholder(start, this.pos)
      return
    }
    // "as shown before~\cite{x}." should read "as shown before."
    if (this.current.text.endsWith(' ')) truncate(this.current, -1)
  }

  private readAside(name: string, end: number) {
    this.skipOptional()
    if (name === 'captionof') this.skipGroup()
    const surrounding = this.current
    this.current = emptyParagraph()
    this.readArgument(end)
    this.finishParagraph()
    this.current = surrounding
  }

  /** A macro we know nothing about: prose arguments stay, the rest is a noun. */
  private readUnknown(start: number) {
    const nameEnd = this.pos
    this.skipOptional()
    const argumentStart = this.pos
    if (this.source[argumentStart] === '{') {
      this.skipGroup()
      const argument = this.source.slice(argumentStart + 1, this.pos - 1)
      if (/[a-zA-Z]{2,}[,;:]?\s+[a-zA-Z]/.test(argument)) {
        this.pos = argumentStart
        return
      }
    } else this.pos = nameEnd
    this.skipArguments()
    this.skipCommandEnd()
    this.pushPlaceholder(start, this.pos)
  }

  private readEnvironment(start: number) {
    const match = /^\s*\{([^}]*)\}/.exec(
      this.source.slice(this.pos, this.pos + 80)
    )
    if (!match) return
    this.pos += match[0].length
    const fullName = match[1]!
    const name = fullName.replace(/\*$/, '')
    const closing = `\\end{${fullName}}`
    if (MATH_ENVIRONMENTS.has(name)) {
      const end = this.source.indexOf(closing, this.pos)
      if (end < 0) this.pos = this.source.length
      else this.finishMath(start, closing)
    } else if (SKIPPED_ENVIRONMENTS.has(name)) {
      this.finishParagraph()
      const end = this.source.indexOf(closing, this.pos)
      this.pos = end < 0 ? this.source.length : end + closing.length
    } else {
      this.finishParagraph()
      this.skipArguments()
    }
  }

  private readArgument(end: number) {
    this.skipSpaces()
    if (this.source[this.pos] !== '{') return
    const start = this.pos
    this.skipGroup()
    const groupEnd = Math.min(this.pos, end)
    this.pos = start + 1
    this.read(Math.max(groupEnd - 1, start + 1))
    this.pos = groupEnd
  }

  /** Skips every `[...]` and `{...}` that follows directly. */
  private skipArguments() {
    for (;;) {
      const before = this.pos
      this.skipOptional()
      if (this.source[this.pos] === '{') this.skipGroup()
      if (this.pos === before) return
    }
  }

  private skipOptional() {
    if (this.source[this.pos] !== '[') return
    const start = this.pos
    let depth = 0
    for (let i = start; i < this.source.length; i++) {
      const char = this.source[i]
      if (char === '\\') i++
      else if (char === '{') depth++
      else if (char === '}') depth--
      else if (char === ']' && depth === 0) {
        this.pos = i + 1
        return
      } else if (char === '\n' && this.source[i + 1] === '\n') return
      if (depth < 0) return
    }
  }

  private skipGroup(hasComments = true) {
    this.skipSpaces()
    if (this.source[this.pos] !== '{') return
    let depth = 0
    for (; this.pos < this.source.length; this.pos++) {
      const char = this.source[this.pos]
      if (char === '\\') this.pos++
      else if (char === '%' && hasComments) {
        const newline = this.source.indexOf('\n', this.pos)
        this.pos = newline < 0 ? this.source.length : newline
      } else if (char === '{') depth++
      else if (char === '}' && --depth === 0) {
        this.pos++
        return
      }
    }
    this.pos = this.source.length
  }

  private skipSpaces() {
    while (/[ \t]/.test(this.source[this.pos] ?? '')) this.pos++
  }

  /** TeX ignores blanks after a command word; `{}` ends one explicitly. */
  private skipCommandEnd() {
    if (this.source.startsWith('{}', this.pos)) this.pos += 2
  }

  private advance(text: string, length: number) {
    this.push(text, this.pos, this.pos + length)
    this.pos += length
  }

  private pushPlaceholder(from: number, to: number) {
    // "$n$th" and "\alpha-stable" are one word to the reader.
    this.push(PLACEHOLDER, from, to, true)
  }

  private push(text: string, from: number, to: number, standIn = false) {
    const { current } = this
    if (text === ' ' && (!current.text || current.text.endsWith(' '))) return
    current.text += text
    for (let i = 0; i < text.length; i++) {
      current.from.push(from)
      current.to.push(to)
      current.standIn.push(standIn)
    }
  }

  private finishParagraph() {
    if (this.current.text.endsWith(' ')) truncate(this.current, -1)
    if (/\p{L}/u.test(this.current.text)) this.done.push(this.current)
    this.current = emptyParagraph()
  }
}

function emptyParagraph(): Paragraph {
  return { text: '', from: [], to: [], standIn: [] }
}

function truncate(paragraph: Paragraph, by: number) {
  paragraph.text = paragraph.text.slice(0, by)
  paragraph.from.splice(by)
  paragraph.to.splice(by)
  paragraph.standIn.splice(by)
}

/** Overwrites comments with spaces, so that offsets stay the same. */
function blankComments(source: string): string {
  return source.replace(
    /(\\[^\n])|%[^\n]*/g,
    (match, escaped) => escaped ?? ' '.repeat(match.length)
  )
}

/**
 * Finds where a mistake is in the source. Returns null when the mistake
 * touches LaTeX that the checker did not see, because it is then most likely
 * a false alarm and could not be replaced safely.
 *
 * `from` and `to` leave out spaces at the ends of the mistake. `editFrom` and
 * `editTo` include them, for suggestions that change the spacing.
 */
export function locate(
  source: string,
  paragraph: Paragraph,
  finding: Pick<Finding, 'from' | 'to'>
): { from: number; to: number; editFrom: number; editTo: number } | null {
  const { text, standIn } = paragraph
  let { from, to } = finding
  while (from < to && text[from] === ' ') from++
  while (to > from && text[to - 1] === ' ') to--
  if (from >= to || to > text.length) return null

  // A single word right next to a placeholder is judged by it ("an $x$").
  let first = from
  let last = to - 1
  if (!text.slice(from, to).includes(' ')) {
    first = text[from - 1] === ' ' ? from - 2 : from - 1
    last = text[to] === ' ' ? to + 1 : to
  }
  for (let i = Math.max(first, 0); i <= last; i++) {
    if (standIn[i]) return null
  }

  const sourceRange = (first: number, end: number) => {
    const range = { from: paragraph.from[first]!, to: paragraph.to[end - 1]! }
    const original = source.slice(range.from, range.to).replace(/[\s~]+/g, ' ')
    return original === text.slice(first, end) ? range : null
  }
  const marked = sourceRange(from, to)
  if (!marked) return null
  const edited = sourceRange(finding.from, finding.to) ?? marked
  return { ...marked, editFrom: edited.from, editTo: edited.to }
}
