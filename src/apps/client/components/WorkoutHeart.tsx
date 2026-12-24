// The heart rate over a finished workout with its sets marked (issue #603): in its sheet, above the exercises. Without a
// watch there is nothing here.
import { useMemo } from 'react'
import { capWords, exerciseNameText, fmtAgo } from '@forklift/core/format'
import { EXIDX } from '@forklift/core/exercises'
import { HEART_ZONES } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import type { Workout } from '@forklift/core/model'
import { MOBILE } from '../lib/mobile.ts'
import { closeThenNav } from '../lib/nav.ts'
import { isTimed, sanitizeHr, setWindows } from '../lib/heart-rate.ts'
import { stretchOf, useHeartLine, type Stretch } from '../lib/heart-line.ts'
import { useHeartZones, zoneColor, zoneName } from '../lib/heart-zones.ts'
import { setName } from '../lib/set-name.ts'
import { useHealthUpload } from '../lib/use-health-upload.ts'
import { useStore } from '../store/useStore.ts'
import HeartGraph, { type GraphMark } from './HeartGraph.tsx'
import { ChartLegend } from './StatBars.tsx'
import { Button } from './ui.tsx'
import '../views/heart-rate.css'

const MINUTE = 60_000
// The marks of the sets have the same colour as a workout has in the graph of a day.
const SET_COLOR = 'var(--acc)'
// What comes later than this after a set is no rest after it.
const REST_MOST = 5 * MINUTE
const TICKS_MIN = [1, 2, 5, 10, 15, 20, 30, 60, 120, 240, 480]

const minutesIn = (min: number) => (min && min % 60 === 0 ? t('{0} h', min / 60) : t('{0} min', min))
/** How far into the workout: at most five of them. */
function ticksOf({ from, to }: Stretch) {
  const min = (to - from) / MINUTE
  const every = TICKS_MIN.find(m => min / m < 5) ?? 480
  return Array.from({ length: Math.floor(min / every) + 1 }, (_, i) => ({
    at: from + i * every * MINUTE,
    label: minutesIn(i * every)
  }))
}

interface SetMark extends GraphMark {
  name: string
}
/** The sets that say when they were done, and what each is called. */
function marksOf(w: Workout, { from, to }: Stretch): SetMark[] {
  return setWindows(w, from, to)
    .filter(isTimed)
    .flatMap(x => {
      const [entry, set] = x.key.split(':').map(Number) as [number, number]
      const e = w.entries[entry]
      const [start, end] = [Math.max(from, x.from), Math.min(to, x.tick)]
      if (!e || end <= start) return []
      const ex = EXIDX[e.id]
      const name = setName(e, set) + ', ' + (ex ? exerciseNameText(ex) : capWords(e.n || e.id))
      return [{ key: x.key, start, end, color: SET_COLOR, name }]
    })
}

/** The set at that time, or the one it is the rest after: a bar is narrower than a finger. */
function setAt(at: number, marks: readonly SetMark[]): string {
  const set = marks.findLast(m => m.start <= at)
  if (!set || at - set.end > REST_MOST) return ''
  return at < set.end ? set.name : t('After {0}', set.name)
}
/** How far into the workout. */
function sayAt(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return t('{0} min {1} s', Math.floor(s / 60), s % 60)
}

/** Whether a watch measured during it, by what the workout says itself. */
const watched = (w: Workout): boolean => !!sanitizeHr(w.hr) || w.entries.some(e => e.sets.some(s => sanitizeHr(s.hr)))

function Line({ w, stretch, close }: { w: Workout; stretch: Stretch; close: () => void }) {
  const { zones, about } = useHeartZones()
  const q = useHeartLine(stretch)
  const marks = useMemo(() => marksOf(w, stretch), [w, stretch])
  const ticks = useMemo(() => ticksOf(stretch), [stretch])
  const line = q.data
  if (!line || line.at.length < 2) {
    if (!watched(w)) return null
    return q.isPending ? (
      <p className="muted small">{t('Loading your heart rate…')}</p>
    ) : (
      <Missing close={close} failed={q.isError} until={stretch.to} lastUpload={about.data?.lastUpload ?? null} />
    )
  }
  const { from, to } = stretch
  const { limits } = zones
  const said = t('Average {0}, highest {1}', line.average ?? '–', line.highest ?? '–')
  return (
    <>
      <div className="hz-head">
        <h4>{t('Heart rate')}</h4>
        <span className="muted small">{said}</span>
      </div>
      {q.isError && (
        <output className="muted small hz-note">
          {t('Your server did not answer. This was read {0}.', fmtAgo(q.dataUpdatedAt))}
        </output>
      )}
      <HeartGraph
        start={from}
        end={to}
        at={line.at}
        step={line.step}
        bpm={line.bpm}
        marks={marks}
        ticks={ticks}
        hole={MINUTE}
        low={100}
        limits={limits}
        hint={t('Touch the line to read it.')}
        say={at => sayAt(at - from)}
        more={marks.length ? { hint: t('Each bar is a set.'), say: at => setAt(at + line.step / 2, marks) } : undefined}
        ariaLabel={
          marks.length
            ? t('Heart rate over the workout, with {0} sets marked. {1}', marks.length, said)
            : t('Heart rate over the workout. {0}', said)
        }
      />
      {limits && (
        <ChartLegend
          items={[
            { color: 'var(--grey)', label: t('Below') },
            ...HEART_ZONES.map(z => ({ color: zoneColor(z), label: zoneName(z) }))
          ]}
        />
      )}
    </>
  )
}

/** Why a workout a watch measured has no line. */
function Missing({
  failed,
  until,
  lastUpload,
  close
}: {
  failed: boolean
  until: number
  lastUpload: number | null
  close: () => void
}) {
  const upload = useHealthUpload()
  if (failed) return <p className="muted small">{t('Your server did not answer, so the line is missing here.')}</p>
  if (upload === false)
    return (
      <>
        <p className="muted small">
          {t(
            'The heart rate of this workout can no longer be drawn. Send your health data to your server, and your workouts keep theirs.'
          )}
        </p>
        <Button size="sm" variant="tinted" onClick={() => closeThenNav(close, '/settings/health-connect')}>
          {t('Open Health Connect settings')}
        </Button>
      </>
    )
  return lastUpload !== null && lastUpload < until ? (
    <p className="muted small">{t('Nothing here yet. Last sent from your phone: {0}', fmtAgo(lastUpload))}</p>
  ) : null
}

export default function WorkoutHeart({ w, close }: { w: Workout; close: () => void }) {
  const signedIn = useStore(s => !!s.user)
  const stretch = useMemo(() => stretchOf(w), [w])
  // A browser nobody is signed in to has nobody to ask.
  if (!stretch || !(MOBILE || signedIn)) return null
  return (
    <div className="wd-heart">
      <Line w={w} stretch={stretch} close={close} />
    </div>
  )
}
