// The ForkLift logo: the mark (the app icon's forklift pressing a barbell, src/lib/brand-glyph.ts,
// drawn from resources/icon.svg) and the lockup (mark, then "Fork" plus "Lift" in brand green).
// Brand colours, not the accent: the accent is the user's, the logo is not. Never mirrored in RTL.
import { useId } from 'react'
import { BRAND_BOX as BOX, BRAND_GLYPH } from '../lib/brand-glyph.ts'

const VIEWBOX = BOX.join(' ')

const shape = ({ tag: Tag, cut, ...a }, fill, i) => {
  const stroked = Tag === 'polyline' || Tag === 'line'
  const attrs = Object.fromEntries(Object.entries(a).map(([k, v]) => [k.replace(/-(\w)/g, (_, c) => c.toUpperCase()), v]))
  return <Tag key={i} {...attrs} {...(stroked ? { fill: 'none', stroke: fill } : { fill })} />
}

/** The picture: the lime shapes, with the background-coloured ones cut out of them. */
function Glyph({ color }) {
  const id = useId()
  return (
    <>
      <mask id={id} maskUnits="userSpaceOnUse" x={BOX[0]} y={BOX[1]} width={BOX[2]} height={BOX[3]}>
        {BRAND_GLYPH.map((s, i) => shape(s, s.cut ? '#000' : '#fff', i))}
      </mask>
      <rect x={BOX[0]} y={BOX[1]} width={BOX[2]} height={BOX[3]} fill={color} mask={`url(#${id})`} />
    </>
  )
}

/** The mark alone, `height` px high (width follows). `color` only for a one-colour use. */
export function BrandMark({ height = 24, color = '#a3e635', className, style }) {
  return (
    <svg className={className} viewBox={VIEWBOX} width={height * BOX[2] / BOX[3]} height={height}
      aria-hidden="true" focusable="false" style={{ flex: 'none', ...style }}>
      <Glyph color={color} />
    </svg>
  )
}

/**
 * The lockup at `size` px type: the mark 1.3× the type high, a gap of 0.2×, sitting on the
 * baseline's descent (index.css .brand-lockup). "Fork" follows the theme.
 */
export default function BrandLogo({ size = 34, as: Tag = 'span', className = '', style }) {
  return (
    <Tag className={('brand-lockup ' + className).trim()} dir="ltr" style={{ fontSize: size, ...style }}>
      <svg className="brand-lockup-mark" viewBox={VIEWBOX} aria-hidden="true" focusable="false">
        <Glyph color="currentColor" />
      </svg>
      <span className="brand-lockup-open">Fork</span><span className="brand-lockup-gym">Lift</span>
    </Tag>
  )
}
