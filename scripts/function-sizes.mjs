// The limit on how big a function may get (docs/LINTING.md#function-size). Oxlint says which
// functions are over it; `oxlint-baseline.json` keeps, per file and rule, how big the ones the code
// already had were, largest first. So a new function has to stay under the limit, and an old one
// over it can only shrink. Sizes are compared by rank and not by name, so a rename or a move inside
// the file changes nothing.

/** The rules that measure a function, and how far an old one may grow past its baseline. A few lines
 * let a small fix land in a large component; the baseline itself never goes up, so they add up to
 * no more than that. */
export const SIZE_RULES = {
  'eslint(complexity)': { slack: 0, unit: 'branches' },
  'eslint(max-lines-per-function)': { slack: 10, unit: 'lines' }
}

/** How big the function in a diagnostic is, or null when its message has no number. */
export function sizeOf(message) {
  const m = /complexity of (\d+)|too many lines \((\d+)\)/.exec(message)
  return m ? Number(m[1] ?? m[2]) : null
}

const largestFirst = sizes => [...sizes].sort((a, b) => b - a)

/** The sizes that are too big: what each is, and what its place in the baseline allows (0: nothing, it is new). */
export function tooBig(sizes, baseline = [], slack = 0) {
  const known = largestFirst(baseline)
  return largestFirst(sizes).flatMap((size, i) => (known[i] != null && size <= known[i] + slack ? [] : [{ size, allowed: known[i] ?? 0 }]))
}

/** The baseline after some functions got smaller: never longer, never higher. */
export function shrunk(sizes, baseline = []) {
  const now = largestFirst(sizes)
  return largestFirst(baseline).slice(0, now.length).map((known, i) => Math.min(known, now[i]))
}
