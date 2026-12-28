/** One mistake, with offsets into the text that was checked. */
export interface Finding {
  from: number
  to: number
  kind: string
  message: string
  suggestions: Suggestion[]
}

export interface Suggestion {
  action: 'replace' | 'remove' | 'insertAfter'
  text: string
}

/** What the editor script can ask the background script to do. */
export interface Actions {
  /** The result has one entry per text. */
  check: { input: string[]; output: Finding[][] }
  loadIgnored: { input: null; output: string[] }
  ignore: { input: string; output: null }
  unignore: { input: string; output: null }
}

export type Request = {
  [A in keyof Actions]: { action: A; input: Actions[A]['input'] }
}[keyof Actions]

export type Answer = { output: unknown } | { error: string }

export type RequestMessage = {
  type: 'overleaf-overlay:request'
  id: number
  request: Request
}

export type AnswerMessage = {
  type: 'overleaf-overlay:answer'
  id: number
  answer: Answer
}
