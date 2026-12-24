// A small line beside a number: only its course, no scale, no dots.
const W = 64
const H = 24
/** More points than this can't be told apart at that size. */
const MOST = 48

/** `least` is the smallest span that fills the height, so that next to nothing is drawn nearly flat. */
export default function Sparkline({ ys, least, label }: { ys: readonly number[]; least: number; label: string }) {
  if (ys.length < 2) return <span className="spark" aria-hidden="true" />
  const step = Math.max(1, (ys.length - 1) / (MOST - 1))
  const picked = Array.from({ length: Math.min(ys.length, MOST) }, (_, i) => ys[Math.round(i * step)] ?? 0)
  const lo = Math.min(...picked)
  const hi = Math.max(...picked)
  const span = Math.max(hi - lo, least)
  const mid = (lo + hi) / 2
  const at = picked.map((y, i) => {
    const x = 2 + (i / (picked.length - 1)) * (W - 4)
    return `${x.toFixed(1)},${(H / 2 - ((y - mid) / span) * (H - 6)).toFixed(1)}`
  })
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <polyline
        points={at.join(' ')}
        fill="none"
        stroke="var(--acc)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}
