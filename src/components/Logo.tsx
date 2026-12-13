// The openNutrition mark: a kiwi cut in half that looks up and to the right, in openGym's lime on
// the same dark ground. The drawing lives in assets/logo/build.mjs; these are the same shapes.
import { useId } from 'react'

const SEEDS: [number, number, number][] = Array.from({ length: 12 }, (_, i) => {
  const t = (i / 12) * Math.PI * 2
  const x = 158 * Math.cos(t)
  const y = 222 * Math.sin(t)
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(((Math.atan2(-x, y) * 180) / Math.PI) * 10) / 10]
})

export function Mark({ size = 40, rounded = true }: { size?: number; rounded?: boolean }) {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 1024 1024" role="img" aria-label="openNutrition">
      {rounded && <rect width="1024" height="1024" rx="228" fill="#0c0e12" />}
      <defs>
        <mask id={id} maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800">
          <rect x="-400" y="-400" width="800" height="800" fill="#fff" />
          <ellipse cx="72" rx="275" ry="341" fill="#000" />
        </mask>
      </defs>
      <g transform="translate(512 512) rotate(-42)" fill="#a3e635">
        <circle r="345" mask={`url(#${id})`} />
        <g transform="translate(72 0)">
          <ellipse rx="60" ry="130" />
          {SEEDS.map(([x, y, r]) => (
            <path key={`${x},${y}`} transform={`translate(${x} ${y}) rotate(${r}) scale(1.15)`} d="M0-36C15-12 21 6 21 15a21 21 0 1 1-42 0C-21 6-15-12 0-36Z" />
          ))}
        </g>
      </g>
    </svg>
  )
}
