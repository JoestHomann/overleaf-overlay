/**
 * The editor script runs inside Overleaf's page, where extension APIs are not
 * available. This script passes its requests on to the background script.
 */
import type { Answer, AnswerMessage, RequestMessage } from './messages.ts'

window.addEventListener('message', async (event: MessageEvent) => {
  if (event.source !== window || event.origin !== location.origin) return
  const message = event.data as RequestMessage | undefined
  if (message?.type !== 'overleaf-overlay:request') return

  let answer: Answer
  try {
    answer = await chrome.runtime.sendMessage(message.request)
  } catch (error) {
    answer = { error: String(error) }
  }
  const reply: AnswerMessage = {
    type: 'overleaf-overlay:answer',
    id: message.id,
    answer,
  }
  window.postMessage(reply, location.origin)
})
