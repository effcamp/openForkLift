// In-memory fixed-window rate limiter. openNutrition is deployed as one process (see
// docs/architecture.md); behind several replicas this would move to Postgres or Redis.

interface Window {
  count: number
  resetAt: number
}
const buckets = new Map<string, Window>()

export interface Limit {
  max: number
  windowMs: number
}

export const LIMITS = {
  externalLookup: { max: 60, windowMs: 60_000 },
  externalSearch: { max: 10, windowMs: 60_000 },
  export: { max: 10, windowMs: 60 * 60_000 },
} satisfies Record<string, Limit>

/** Returns seconds until retry when the limit is exceeded, else 0. */
export function hit(name: string, key: string, limit: Limit, now = Date.now()): number {
  const id = `${name}:${key}`
  let w = buckets.get(id)
  if (!w || w.resetAt <= now) {
    w = { count: 0, resetAt: now + limit.windowMs }
    buckets.set(id, w)
  }
  w.count++
  if (buckets.size > 50_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k)
  return w.count > limit.max ? Math.ceil((w.resetAt - now) / 1000) : 0
}

export function resetRateLimits() {
  buckets.clear()
}
