import {
  createBinaryModuleFromUrl,
  Dialect,
  LocalLinter,
  SuggestionKind,
} from 'harper.js'
import type { Answer, Finding, Request, Suggestion } from './messages.ts'

const ACTIONS: Record<SuggestionKind, Suggestion['action']> = {
  [SuggestionKind.Replace]: 'replace',
  [SuggestionKind.Remove]: 'remove',
  [SuggestionKind.InsertAfter]: 'insertAfter',
}

/** Rules that mark whole sentences instead of a mistake in them. */
const DISABLED_RULES = ['LongSentences']

let linter: Promise<LocalLinter> | undefined

function getLinter(): Promise<LocalLinter> {
  linter ??= createLinter().catch(error => {
    linter = undefined // let the next check try again
    throw error
  })
  return linter
}

async function createLinter(): Promise<LocalLinter> {
  const instance = new LocalLinter({
    binary: createBinaryModuleFromUrl(
      chrome.runtime.getURL('harper.wasm'),
      'slim'
    ),
    dialect: Dialect.American,
  })
  await instance.setup()
  const config = await instance.getLintConfig()
  for (const rule of DISABLED_RULES) config[rule] = false
  await instance.setLintConfig(config)
  return instance
}

async function check(text: string): Promise<Finding[]> {
  const lints = await (await getLinter()).lint(text, { language: 'plaintext' })
  return lints.map(lint => {
    const span = lint.span()
    const finding: Finding = {
      from: span.start,
      to: span.end,
      kind: lint.lint_kind(),
      message: lint.message(),
      suggestions: lint.suggestions().map(suggestion => ({
        action: ACTIONS[suggestion.kind()],
        text: suggestion.get_replacement_text(),
      })),
    }
    lint.free()
    return finding
  })
}

/** Every ignored mistake has its own entry, so tabs cannot undo each other. */
const IGNORED_PREFIX = 'ignored:'

async function handle(request: Request): Promise<unknown> {
  switch (request.action) {
    case 'check': {
      const results: Finding[][] = []
      for (const text of request.input) results.push(await check(text))
      return results
    }
    case 'loadIgnored':
      return Object.keys(await chrome.storage.local.get(null))
        .filter(key => key.startsWith(IGNORED_PREFIX))
        .map(key => key.slice(IGNORED_PREFIX.length))
    case 'ignore':
      await chrome.storage.local.set({ [IGNORED_PREFIX + request.input]: true })
      return null
    case 'unignore':
      await chrome.storage.local.remove(IGNORED_PREFIX + request.input)
      return null
  }
}

chrome.runtime.onMessage.addListener(
  (request: Request, _sender, respond: (answer: Answer) => void) => {
    handle(request).then(
      output => respond({ output }),
      error => respond({ error: String(error) })
    )
    return true // the answer is sent asynchronously
  }
)
