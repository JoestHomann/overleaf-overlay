/**
 * The editor script runs inside Overleaf's page, where extension APIs are not
 * available. This script passes its requests on to the background checker.
 */
import type { CheckRequest, CheckResponse } from './messages.ts'

window.addEventListener('message', async (event: MessageEvent) => {
  if (event.source !== window || event.origin !== location.origin) return
  const request = event.data as CheckRequest | undefined
  if (request?.type !== 'overleaf-overlay:check') return

  let answer: Pick<CheckResponse, 'results' | 'error'>
  try {
    answer = await chrome.runtime.sendMessage(request)
  } catch (error) {
    answer = { error: String(error) }
  }
  const response: CheckResponse = {
    type: 'overleaf-overlay:result',
    id: request.id,
    ...answer,
  }
  window.postMessage(response, location.origin)
})
