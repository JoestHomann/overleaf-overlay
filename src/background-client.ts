import type { Actions, AnswerMessage, Request, RequestMessage } from './messages.ts'

/** Lets the editor script call the background script, by way of the bridge. */
export function createBackgroundClient() {
  const pending = new Map<number, (message: AnswerMessage) => void>()
  let lastId = 0

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin) return
    const message = event.data as AnswerMessage | undefined
    if (message?.type !== 'overleaf-overlay:answer') return
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  })

  return function call<A extends keyof Actions>(
    action: A,
    input: Actions[A]['input']
  ): Promise<Actions[A]['output']> {
    return new Promise((resolve, reject) => {
      const id = ++lastId
      pending.set(id, ({ answer }) => {
        if ('error' in answer) reject(new Error(answer.error))
        else resolve(answer.output as Actions[A]['output'])
      })
      const message: RequestMessage = {
        type: 'overleaf-overlay:request',
        id,
        request: { action, input } as Request,
      }
      window.postMessage(message, location.origin)
    })
  }
}

export type CallBackground = ReturnType<typeof createBackgroundClient>
