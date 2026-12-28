import type { CallBackground } from './background-client.ts'
import type { Finding } from './messages.ts'

/** How many paragraphs go into one request to the background script. */
const BATCH_SIZE = 40
const CACHE_LIMIT = 5000

/**
 * Returns a function that checks paragraphs. Paragraphs that were checked
 * before are answered from memory, so typing only rechecks what changed.
 */
export function createChecker(callBackground: CallBackground) {
  const cache = new Map<string, Finding[]>()

  function collect(texts: string[]): Finding[][] {
    return texts.map(text => cache.get(text) ?? [])
  }

  return async function check(
    texts: string[],
    onProgress: (results: Finding[][]) => void
  ): Promise<Finding[][]> {
    const missing = [...new Set(texts)].filter(text => !cache.has(text))
    if (cache.size + missing.length > CACHE_LIMIT) {
      cache.clear()
      return check(texts.slice(0, CACHE_LIMIT), onProgress)
    }
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      const batch = missing.slice(i, i + BATCH_SIZE)
      const results = await callBackground('check', batch)
      batch.forEach((text, j) => cache.set(text, results[j] ?? []))
      onProgress(collect(texts))
    }
    return collect(texts)
  }
}
