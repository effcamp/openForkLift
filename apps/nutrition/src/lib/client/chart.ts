// Pure helpers for LineChart, kept apart so they can be unit tested without a DOM.

export interface OpenPoint {
  open?: boolean
}

/**
 * Splits a series into the settled part and its open tail. Trailing points flagged `open` (today,
 * still being logged) are drawn dashed from the last settled point, so a half-eaten day reads as
 * "so far" instead of a cliff. The tail starts with that last settled point to keep the line joined.
 */
export function splitOpenTail<P extends OpenPoint>(points: P[]): { closed: P[]; tail: P[] } {
  let i = points.length
  while (i > 0 && points[i - 1].open) i--
  if (i === points.length) return { closed: points, tail: [] }
  if (i === 0) return { closed: [], tail: points }
  return { closed: points.slice(0, i), tail: points.slice(i - 1) }
}
