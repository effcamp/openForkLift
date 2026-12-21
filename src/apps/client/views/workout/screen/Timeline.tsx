// The header's progress bar as a video player's timeline (#478): the time so far, the bar, and on the right
// the minutes left and the time you will be done. Only the clock's text renders every second; the rest
// changes when what it says does. The estimate is core/time-left.ts.
import { liveRows } from '@forklift/core/cut-sets'
import { fmtClock } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { timelineOf, type Timeline as Line } from '@forklift/core/time-left'
import { isPaused } from '@forklift/core/workout-pause'
import { useEffect, useRef, useState } from 'react'
import Elapsed from '../../../components/Elapsed.tsx'
import { timeLeft } from '../../../lib/time-left.ts'
import { useCircuit } from '../../../store/useCircuit.ts'
import type { Active, Live } from '../types.ts'
import type { Session } from './session.ts'

/** What stands on the timeline: a new object only when one of these changes. */
interface Shown {
  min: number | null
  end: string | null
  /** The bar, in percent. */
  bar: number
}

// The sets the workout asks for. When they change, the finish moves at once instead of staying steady.
const planOf = (A: Active): string => A.entries.map(e => `${e.id}:${liveRows(e).length}`).join(' ')

function shownOf(A: Active, line: Line | null): Shown {
  // Nothing left: a full bar, or an empty one in a workout with nothing in it yet.
  if (!line) return { min: null, end: null, bar: A.entries.some(e => liveRows(e).length) ? 100 : 0 }
  return { min: line.min, end: line.end === null ? null : fmtClock(line.end), bar: Math.round(line.done * 100) }
}

const same = (a: Shown, b: Shown): boolean => a.min === b.min && a.end === b.end && a.bar === b.bar

function useTimeline(S: Live, A: Active): Shown {
  // A circuit's clock, when one is on: it knows best what it has left.
  const run = useCircuit(c => c.run)
  const steady = useRef<{ plan: string; total: number } | null>(null)
  const [shown, setShown] = useState<Shown>(() => shownOf(A, timelineOf(A, timeLeft(S, A, { run }))))
  useEffect(() => {
    const plan = A.id + ' ' + planOf(A)
    const read = () => {
      const now = Date.now()
      const kept = steady.current?.plan === plan ? steady.current.total : null
      const line = timelineOf(A, timeLeft(S, A, { now, run }), { now, shown: kept })
      steady.current = line && { plan, total: line.total }
      const next = shownOf(A, line)
      setShown(was => (same(was, next) ? was : next))
    }
    read()
    if (isPaused(A)) return undefined
    const onTick = () => {
      if (!document.hidden) read()
    }
    const iv = setInterval(onTick, 1000)
    document.addEventListener('visibilitychange', onTick)
    return () => {
      clearInterval(iv)
      document.removeEventListener('visibilitychange', onTick)
    }
  }, [S, A, run])
  return shown
}

function spoken(min: number | null, end: string | null): string {
  if (min === null) return t('Paused')
  if (end === null) return t('About {0} minutes left, paused', min)
  return t('About {0} minutes left, done around {1}', min, end)
}

/** Whole minutes left and the finish time. Where both don't fit, the minutes go (index.css .wtime). */
function Left({ min, end, paused }: Pick<Shown, 'min' | 'end'> & { paused: boolean }) {
  if (min === null && !paused) return null
  return (
    <>
      <span className="vh" data-time-said>
        {spoken(min, end)}
      </span>
      <span className="wtime-left" aria-hidden="true" data-time-left>
        {min !== null && <span className="wtime-min">{t('−{0} min', min)}</span>}
        {min !== null && (paused || end) && <span className="wtime-min"> · </span>}
        {paused ? <span className="whdr-paused">{t('Paused')}</span> : end}
      </span>
    </>
  )
}

export function Timeline({ S, A, paused }: Session) {
  const { min, end, bar } = useTimeline(S, A)
  return (
    <div className="wtime-box">
      <div className="wtime">
        <span className="wtime-so-far">
          <Elapsed start={A.start ?? 0} pausedAt={A.pausedAt} />
        </span>
        <div className="wprog">
          <i style={{ width: bar + '%' }} />
        </div>
        <Left min={min} end={end} paused={paused} />
      </div>
    </div>
  )
}
