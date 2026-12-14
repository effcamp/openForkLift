/* A request the caller got wrong, or one the server cannot answer right now: the status, the message
   and the machine-readable `code` a client switches on, plus any other fields of the answer (`extra`)
   and headers (Retry-After, WWW-Authenticate). The REST catch-all in server.ts answers it as
   `{ error, code, ...extra }` with that status and does not log it; the tRPC layer (trpc/init.ts)
   turns it into the matching tRPC error, with `code` and `extra` in the error's data. Anything else
   that escapes a handler is a real 500 and is logged. */
export class HttpError extends Error {
  status: number
  code: string | undefined
  extra: Record<string, unknown> | undefined
  headers: Record<string, string> | undefined
  constructor(
    status: number,
    message: string,
    opts: { code?: string; extra?: Record<string, unknown>; headers?: Record<string, string> } = {}
  ) {
    super(message)
    this.status = status
    this.code = opts.code
    this.extra = opts.extra
    this.headers = opts.headers
  }
  /** The REST answer's body, in the order the routes always wrote it. */
  body(): Record<string, unknown> {
    return { error: this.message, ...(this.code ? { code: this.code } : {}), ...this.extra }
  }
}
