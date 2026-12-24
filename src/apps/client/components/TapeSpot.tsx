import type { ReactNode } from 'react'
import { INERT, MUSCLES } from '@forklift/core/muscles'
import { t } from '@forklift/core/i18n'
import { useBodyPaths } from './BodyMap.tsx'

// Where the tape goes, for one spot of the guided round (views/MeasureRound.tsx): a piece of the app's own body map with a
// tape drawn around it. The bent arm is drawn here, since the map's arms hang down. The words beside the picture say the
// same, so a screen reader passes over it.

/** A tape from one edge of the body to the other, in the map's own coordinates, on the side the map has first. */
interface Tape {
  view: 'front' | 'back'
  /** The two edges, x then y. */
  from: [number, number]
  to: [number, number]
}
type Body = 'male' | 'female'
/** The middle of each view, which the other side is mirrored at. */
const MIDDLE = { male: { front: 363.5, back: 1081.5 }, female: { front: 320.5, back: 1143 } }

const TAPES: Record<string, Record<Body, Tape>> = {
  neck: {
    male: { view: 'front', from: [327, 286], to: [400, 286] },
    female: { view: 'front', from: [290, 280], to: [351, 280] }
  },
  chest: {
    male: { view: 'front', from: [250, 390], to: [477, 390] },
    female: { view: 'front', from: [214, 392], to: [427, 392] }
  },
  waist: {
    male: { view: 'front', from: [266, 582], to: [461, 582] },
    female: { view: 'front', from: [238, 556], to: [403, 556] }
  },
  hips: {
    male: { view: 'back', from: [984, 705], to: [1200, 705] },
    female: { view: 'back', from: [1015, 712], to: [1271, 712] }
  },
  forearm: {
    male: { view: 'front', from: [145, 546], to: [212, 566] },
    female: { view: 'front', from: [112, 552], to: [174, 580] }
  },
  upperArm: {
    male: { view: 'front', from: [182, 446], to: [237, 462] },
    female: { view: 'front', from: [153, 438], to: [206, 456] }
  },
  thigh: {
    male: { view: 'front', from: [241, 770], to: [350, 770] },
    female: { view: 'front', from: [197, 770], to: [302, 770] }
  },
  calf: {
    male: { view: 'back', from: [980, 1085], to: [1054, 1085] },
    female: { view: 'back', from: [1050, 1160], to: [1128, 1160] }
  }
}
/** How much of the body is shown around the tape: a part of a limb needs less than the trunk. */
const WIDE = 480
const CLOSE = 330
const RATIO = 0.62

/** The tape itself: what one sees of it from here, sagging a little, with its marks. */
function Band({ from: [x1, y1], to: [x2, y2] }: Pick<Tape, 'from' | 'to'>) {
  const across = Math.hypot(x2 - x1, y2 - y1)
  const sag = 0.16 * across
  // The curve bends away at a right angle to the tape.
  const [cx, cy] = [(x1 + x2) / 2 - ((y2 - y1) / across) * sag, (y1 + y2) / 2 + ((x2 - x1) / across) * sag]
  const d = `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}`
  const w = across > 120 ? 15 : 12
  return (
    <g className="tape">
      <path className="tape-edge" d={d} strokeWidth={w + 6} />
      <path className="tape-band" d={d} strokeWidth={w} />
      <path className="tape-marks" d={d} strokeWidth={w * 0.55} strokeDasharray="1.6 7" />
    </g>
  )
}

/** The arm on the left of the picture, bent and tensed: chest and shoulder, the upper arm's two sides, forearm and fist. */
const BENT = [
  'M420 132C396 126 372 134 356 150C344 176 346 214 362 238C382 252 404 252 420 248Z',
  'M352 132C326 104 288 104 272 128C262 150 268 178 282 200C300 220 334 218 344 196C336 172 340 150 352 132Z',
  'M264 136C240 100 196 88 168 104C146 116 130 134 120 156C150 168 206 170 262 160Z',
  'M266 170C222 180 160 180 116 168C108 184 112 200 126 208C168 226 232 224 272 204C268 194 266 182 266 170Z',
  'M112 152C122 122 126 94 118 62L98 60C92 92 92 124 100 164Z',
  'M92 166C74 134 74 92 90 60L74 62C52 92 50 152 78 196C88 204 98 202 104 194C98 186 94 178 92 166Z'
]
const FIST = 'M72 54C62 40 64 22 76 16C92 8 116 10 124 22C130 34 128 48 120 54C104 58 86 58 72 54Z'
function BentArm() {
  return (
    <g>
      {BENT.map(d => (
        <path key={d} className="bm-m l0" d={d} />
      ))}
      <path className="bm-sil" d={FIST} />
      <Band from={[186, 94]} to={[190, 222]} />
    </g>
  )
}

const Frame = ({ vb, behind = false, children }: { vb: string; behind?: boolean; children?: ReactNode }) => (
  <div className="tape-spot" aria-hidden="true">
    <svg viewBox={vb}>{children}</svg>
    {behind && <span>{t('From behind')}</span>}
  </div>
)

/** `spot`: a key of TAPES, or 'flexed'. `side`: the person's own left or right; none for the trunk. */
export default function TapeSpot({ spot, side, body }: { spot: string; side: 'left' | 'right' | null; body?: string }) {
  const paths = useBodyPaths()
  if (spot === 'flexed')
    return (
      <Frame vb="0 0 420 260">
        <g transform={side === 'left' ? 'translate(420 0) scale(-1 1)' : undefined}>
          <BentArm />
        </g>
      </Frame>
    )
  const kind: Body = body === 'female' ? 'female' : 'male'
  const tape = TAPES[spot]?.[kind]
  const view = tape && paths?.[kind]?.[tape.view]
  if (!view) return <Frame vb={`0 0 ${WIDE} ${WIDE * RATIO}`} />
  // The first side of the front view is the person's right, that of the back view their left.
  const mirrored = !!side && (tape.view === 'front') === (side === 'left')
  const m = 2 * MIDDLE[kind][tape.view]
  const at = ([x, y]: [number, number]): [number, number] => [mirrored ? m - x : x, y]
  const [a, b] = mirrored ? [at(tape.to), at(tape.from)] : [tape.from, tape.to]
  const w = side ? CLOSE : WIDE
  // A limb is shown with the trunk beside it, so that one sees which it is.
  const middle = side ? (a[0] + b[0]) / 2 + (MIDDLE[kind][tape.view] - (a[0] + b[0]) / 2) * 0.35 : m / 2
  return (
    <Frame
      behind={tape.view === 'back'}
      vb={`${middle - w / 2} ${(a[1] + b[1]) / 2 - (w * RATIO) / 2} ${w} ${w * RATIO}`}
    >
      {[...INERT, ...MUSCLES].flatMap(slug =>
        (view.p[slug] ?? []).map((d, i) => (
          <path key={slug + i} className={INERT.includes(slug) ? 'bm-sil' : 'bm-m l0'} d={d} />
        ))
      )}
      <Band from={a} to={b} />
    </Frame>
  )
}
