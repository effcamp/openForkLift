import { ProviderError } from './types'

/** fetch with a timeout and provider-typed errors. */
export async function fetchJson(
  provider: string,
  url: string,
  init: RequestInit & { timeoutMs: number }
): Promise<{ status: number; data: unknown }> {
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

/** A client-side token bucket so we stay inside a provider's published request limits. */
export class ProviderThrottle {
  private stamps: number[] = []
  constructor(
    private provider: string,
    private max: number,
    private windowMs: number
  ) {}
  take() {
    const now = Date.now()
    this.stamps = this.stamps.filter(t => now - t < this.windowMs)
    if (this.stamps.length >= this.max)
      throw new ProviderError(
        this.provider,
        'rate_limited',
        `${this.provider} request budget used up, try again in a minute`
      )
    this.stamps.push(now)
  }
}
