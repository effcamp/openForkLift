import { ProviderError } from './types'

/** fetch with a timeout and provider-typed errors. */
export async function fetchJson(provider: string, url: string, init: RequestInit & { timeoutMs: number }): Promise<{ status: number; data: unknown }> {
  const timeout = AbortSignal.timeout(init.timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  let res: Response
  try {
    res = await fetch(url, { ...init, signal })
  } catch (e) {
    if (timeout.aborted) throw new ProviderError(provider, 'timeout', `${provider} did not answer in time`)
    throw new ProviderError(provider, 'network', `${provider} is unreachable: ${(e as Error).message}`)
  }
  if (res.status === 429) throw new ProviderError(provider, 'rate_limited', `${provider} rate limit reached`)
  if (res.status === 404) return { status: 404, data: null }
  if (!res.ok) throw new ProviderError(provider, 'http', `${provider} answered HTTP ${res.status}`)
  try {
    return { status: res.status, data: await res.json() }
  } catch {
    throw new ProviderError(provider, 'invalid_response', `${provider} sent an invalid response`)
  }
}

/** The longest a request waits for its turn. The phone gives a lookup 20 seconds, the provider's own answer included. */
const LONGEST_WAIT_MS = 6_000
/** Requests don't take equally long to arrive, so the provider can see two closer together than they were sent. */
const MARGIN_MS = 1_000

/**
 * Keeps this server inside a provider's published limit: `max` requests in any `windowMs`. One too many waits
 * for its turn when that is seconds away, and is refused as `rate_limited` when it is not.
 */
export class ProviderThrottle {
  /** when each request went, or will go, in order */
  private turns: number[] = []
  constructor(
    private provider: string,
    private max: number,
    private windowMs: number,
  ) {}
  async take(): Promise<void> {
    const now = Date.now()
    const window = this.windowMs + MARGIN_MS
    this.turns = this.turns.filter((t) => now - t < window)
    const before = this.turns.at(-this.max)
    const turn = before === undefined ? now : before + window
    if (turn - now > LONGEST_WAIT_MS) throw new ProviderError(this.provider, 'rate_limited', `Too many requests to ${this.provider} in the last minute, try again in a minute`)
    this.turns.push(turn)
    if (turn > now) await new Promise((r) => setTimeout(r, turn - now))
  }
}
