import type { CheckRequest, CheckResponse, Finding } from './messages.ts'

/** How many paragraphs go into one request to the background checker. */
const BATCH_SIZE = 40
const CACHE_LIMIT = 5000

/**
 * Returns a function that checks paragraphs. Paragraphs that were checked
 * before are answered from memory, so typing only rechecks what changed.
 */
export function createChecker() {
  const cache = new Map<string, Finding[]>()
  const pending = new Map<number, (response: CheckResponse) => void>()
  let lastId = 0

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin) return
    const response = event.data as CheckResponse | undefined
    if (response?.type !== 'overleaf-overlay:result') return
    pending.get(response.id)?.(response)
    pending.delete(response.id)
  })

  function request(texts: string[]): Promise<Finding[][]> {
    return new Promise((resolve, reject) => {
      const id = ++lastId
      pending.set(id, ({ results, error }) =>
        results ? resolve(results) : reject(new Error(error ?? 'No answer'))
      )
      const message: CheckRequest = { type: 'overleaf-overlay:check', id, texts }
      window.postMessage(message, location.origin)
    })
  }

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
      const results = await request(batch)
      batch.forEach((text, j) => cache.set(text, results[j] ?? []))
      onProgress(collect(texts))
    }
    return collect(texts)
  }
}
