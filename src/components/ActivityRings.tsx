// Nested progress rings in the Apple Fitness style: one ring per goal, outside in. A ring
// closes at 100 %; past that it keeps going for a second lap, with a soft shadow on its head so
// the overlap reads. A ring without a goal shows only its track.
import { useId, type CSSProperties } from 'react'

export interface RingSpec {
  value: number | undefined
  goal: number | undefined | null
  color: string
}

export function ringProgress(value: number | undefined, goal: number | undefined | null): number {
  if (!goal || goal <= 0 || value === undefined) return 0
  return Math.max(0, value / goal)
}

export function ActivityRings({
  rings,
  size = 120,
  stroke,
  gap,
  label,
  animate = true,
  draw = false,
  style,
}: {
  rings: RingSpec[]
  size?: number
  stroke?: number
  gap?: number
  label?: string
  animate?: boolean
  /** draw the rings in from zero when they mount */
  draw?: boolean
  style?: CSSProperties
}) {
  // thickness follows the ring count, so one to four rings all fill the same disc
  const n = Math.max(1, rings.length)
  const sw = stroke ?? Math.max(1.5, Math.min(size * 0.12, (size * 0.36) / (n * 1.18)))
  const g = gap ?? Math.max(1, sw * 0.18)
  const c = size / 2
  const shadow = size >= 60
  // a soft gradient along each ring (deeper at the start, full colour at the head) gives depth;
  // tiny rings stay flat
  const uid = useId().replace(/:/g, '')
  const grad = size >= 24
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ transform: 'rotate(-90deg)', flex: 'none', overflow: 'visible', pointerEvents: 'none', ...style }}
    >
      {grad && (
        <defs>
          {rings.map((rg, i) => (
            <linearGradient key={i} id={`${uid}g${i}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" style={{ stopColor: `color-mix(in srgb, ${rg.color} 76%, #000)` }} />
              <stop offset="1" style={{ stopColor: rg.color }} />
            </linearGradient>
          ))}
        </defs>
      )}
      {rings.map((rg, i) => {
        const r = c - sw / 2 - i * (sw + g)
        const paint = grad ? `url(#${uid}g${i})` : rg.color
        if (r <= sw / 2) return null
        const circ = 2 * Math.PI * r
        const p = ringProgress(rg.value, rg.goal)
        const first = Math.min(1, p)
        const over = Math.min(1, Math.max(0, p - 1))
        const tr = animate ? 'stroke-dasharray 700ms cubic-bezier(0.32,0.72,0,1)' : undefined
        return (
          <g key={i}>
            <circle cx={c} cy={c} r={r} fill="none" stroke={rg.color} strokeOpacity={0.2} strokeWidth={sw} />
            {first > 0 && (
              <circle
                cx={c}
                cy={c}
                r={r}
                fill="none"
                stroke={paint}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeDasharray={`${Math.max(0.001, first * circ)} ${circ}`}
                className={draw ? 'ring-draw' : undefined}
                style={{ transition: tr, '--circ': `${circ}px`, animationDelay: draw ? `${i * 120}ms` : undefined } as CSSProperties}
              />
            )}
            {over > 0 && (
              <circle
                cx={c}
                cy={c}
                r={r}
                fill="none"
                stroke={paint}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeDasharray={`${over * circ} ${circ}`}
                className={draw ? 'ring-draw late' : undefined}
                style={{ transition: tr, filter: shadow ? 'drop-shadow(0 0 2px rgba(0,0,0,.6))' : undefined, '--circ': `${circ}px` } as CSSProperties}
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}
