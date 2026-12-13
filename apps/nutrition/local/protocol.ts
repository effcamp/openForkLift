// What the page and the worker say to each other.
export interface LocalRequest {
  id: number
  method: string
  /** path and query, as the page would have asked a server: /api/v1/me?x=1 */
  url: string
  headers: [string, string][]
  body: ArrayBuffer | null
}

export interface LocalResponse {
  id: number
  status: number
  headers: [string, string][]
  body: ArrayBuffer | null
}

export type FromWorker = { type: 'response'; res: LocalResponse } | { type: 'boot'; step: string } | { type: 'boot-error'; message: string }
export type ToWorker = { type: 'request'; req: LocalRequest } | { type: 'abort'; id: number }
