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

export interface CheckRequest {
  type: 'overleaf-overlay:check'
  id: number
  texts: string[]
}

/** `results` has one entry per text in the request. */
export interface CheckResponse {
  type: 'overleaf-overlay:result'
  id: number
  results?: Finding[][]
  error?: string
}
