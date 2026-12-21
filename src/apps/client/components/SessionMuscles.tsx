import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { isWarmupRow } from '@forklift/core/workout-model'
import { sessionLoad, sessionLevels, MUSCLES, MUSCLE_NAME } from '@forklift/core/muscles'
import BodyMap from './BodyMap.tsx'
import { Button } from './ui.tsx'
import type { Entry } from '@forklift/core/model'

/** Effective sets per muscle: ticked so far, and in the whole plan (core/muscles.ts sessionLoad). */
interface SessionLoad {
  done: Record<string, number | undefined>
  planned: Record<string, number | undefined>
}
const NAMES: Record<string, string | undefined> = MUSCLE_NAME

// What the running session hits (#670): a tiny body in the workout header that lights up as sets
// are ticked, and a sheet behind it with the full map and done/planned sets per muscle. The
// header re-renders on every keystroke in a set row, so the load is worked out again only when
// the exercises or their ticks change, not when a weight is typed.
const tickKey = (entries: readonly Entry[] | null | undefined) =>
  (entries ?? [])
    .map(
      e =>
        e.id + (e.skipped ? '-' : ':') + (e.sets || []).map(s => (isWarmupRow(s) ? 'w' : s.done ? '1' : '0')).join('')
    )
    .join('|')

export function useSessionLoad(entries: readonly Entry[] | null | undefined): SessionLoad {
  const key = tickKey(entries)
  // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- the key changes when a set is ticked
  return useMemo(() => sessionLoad(entries), [key])
}

const any = (load: Record<string, number | undefined>) => MUSCLES.some(m => (load[m] || 0) > 0)

/** The header button. Nothing at all until the session has a working set to show. */
export function SessionMapButton({ entries, body }: { entries: readonly Entry[] | null | undefined; body?: string }) {
  const load = useSessionLoad(entries)
  const levels = useMemo(() => sessionLevels(load) as Record<string, number>, [load])
  if (!any(load.planned)) return null
  return (
    <button
      type="button"
      className="iconbtn whdr-map"
      data-session-map
      aria-label={t('What this session hits')}
      title={t('What this session hits')}
      onClick={sessionMusclesSheet}
    >
      <BodyMap className="bm-mini bm-session" levels={levels} body={body} />
    </button>
  )
}

// A secondary muscle counts as part of a set (bench is 0.4 of a set for the shoulders), which is
// right for the bar but reads odd as "1/11.2". The numbers say whole sets; a little that would
// round to nothing says "<1", so a muscle on the list never reads as 0 planned.
const sets = (v: number) => (v > 0 && v < 0.5 ? '<1' : fmtNum(Math.round(v)))
const ROWS = 6

// The sheet reads the live session itself, so a set ticked behind it (the watch, another tab)
// shows up while it is open.
export function SessionMuscles({ close }: { close: () => void }) {
  const entries = useStore(s => s.S.active?.entries)
  const body = useStore(s => s.S.body)
  const load = useSessionLoad(entries)
  const levels = useMemo(() => sessionLevels(load) as Record<string, number>, [load])
  const [all, setAll] = useState(false)
  const { done, planned } = load
  const muscles = MUSCLES.filter(m => (planned[m] || 0) > 0).sort(
    (a, b) =>
      (done[b] || 0) - (done[a] || 0) ||
      (planned[b] ?? 0) - (planned[a] ?? 0) ||
      MUSCLES.indexOf(a) - MUSCLES.indexOf(b)
  )
  return (
    <div className="sm-sheet">
      <div className="row between" style={{ marginBottom: 8 }}>
        <h3 style={{ margin: 0 }}>{t('What this session hits')}</h3>
        <Button size="sm" variant="ghost" onClick={close}>
          {t('Done')}
        </Button>
      </div>
      <BodyMap className="bm-session" levels={levels} body={body} hits={muscles} />
      <div className="hm-legend sm-legend">
        <span className="hm-c l4" />
        {t('Already worked')}
        <span className="hm-c l1" />
        {t('Still to come')}
      </div>
      {(all ? muscles : muscles.slice(0, ROWS)).map(m => {
        const d = done[m] || 0
        const p = planned[m] ?? 0
        return (
          <div className="mrow" key={m} data-muscle-session={m}>
            <span className="nm">{t(NAMES[m] ?? m)}</span>
            <span className="bar">
              <i style={{ width: Math.round(Math.min(d / p, 1) * 100) + '%' }} />
            </span>
            <span
              className="v sess"
              aria-label={`${t('Completed')} ${t('{0} sets', sets(d))} · ${t('Planned')} ${t('{0} sets', sets(p))}`}
            >
              {sets(d)}/{sets(p)}
            </span>
          </div>
        )
      })}
      {muscles.length > ROWS && (
        <>
          <div style={{ height: 8 }} />
          <Button trailingIcon={all ? 'chevronUp' : 'chevronDown'} aria-expanded={all} onClick={() => setAll(v => !v)}>
            {t(all ? 'Show less' : 'Show more')}
          </Button>
        </>
      )}
    </div>
  )
}

/** Opens the session's muscle sheet from the workout header. */
export function sessionMusclesSheet() {
  return useUI.getState().openSheet((close: () => void) => <SessionMuscles close={close} />)
}
