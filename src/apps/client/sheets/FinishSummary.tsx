import { CircuitResults } from '../components/CircuitCard.tsx'
import { useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { exUnitOf, viewRow, shownWeight } from '@forklift/core/ex-unit'
import { EXIDX } from '@forklift/core/exercises'
import { fmtNum, exerciseNameText, fmtVol, fmtDur, setsWorkCount } from '@forklift/core/format'
import { fmtMetres, fmtSec, sessionVolume, setsDone, setLabel, workSetsDone } from '@forklift/core/history'
import { t, tn, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { closeThenNav } from '../lib/nav.ts'
import WorkoutMediaSection from '../components/WorkoutMedia.tsx'
import Icon from '../components/Icon.tsx'
import { bandText } from '@forklift/core/bands'
import { Button } from '../components/ui.tsx'
import BodyMap from '../components/BodyMap.tsx'
import { loadOfWorkouts, rankOf } from '@forklift/core/muscles'
import { speedUnitOf } from '@forklift/core/speed'
import type { E1rmPr } from '@forklift/core/finish-workout'
import { type routineAdditions, addToRoutine } from '../lib/session-routines.ts'
import {
  finishCompare,
  finishCardio,
  type CarrySet,
  type HoldSet,
  type Trend,
  type WorkSet
} from '../lib/finish-compare.ts'
import { hrLabel } from '../lib/heart-rate.ts'
import type { Workout, State } from '@forklift/core/model'
import { AutoEndedNote } from './AutoEndedNote.tsx'
import { ui } from './shared.ts'

// "60 kg × 5, 5, 4", or "60×5 · 62.5×5" when the weight changed between sets; a bodyweight lift
// without load is just its reps. A set taken to failure keeps its "F", as it does in the history,
// and a band set its colours, "12 × Red".
export function setsLine(sets: readonly WorkSet[], unit: string) {
  const ws = new Set(sets.map(s => s.w))
  const reps = (s: WorkSet) => s.r + (s.bands?.length ? ' × ' + bandText(s.bands) : '') + (s.f ? ' ' + t('F') : '')
  if (ws.size === 1) {
    const w0 = sets[0]!.w
    return (w0 > 0 ? fmtNum(w0) + ' ' + unit + ' × ' : '') + sets.map(reps).join(', ')
  }
  return sets.map(s => (s.w > 0 ? fmtNum(s.w) + '×' : '') + reps(s)).join(' · ')
}
// The holds of a session the same way: "0:45, 0:45, 0:45", "10 kg × 1:00, 1:00" with weight added,
// and a per-side hold side by side, "L 0:30, 0:30  ·  R 0:30, 0:25".
export function holdsLine(sets: readonly HoldSet[], unit: string) {
  const time = (s: HoldSet) => fmtSec(s.sec) + (s.f ? ' ' + t('F') : '')
  const one = (list: readonly HoldSet[]) => {
    if (new Set(list.map(s => s.w)).size === 1)
      return (list[0]!.w > 0 ? fmtNum(list[0]!.w) + ' ' + unit + ' × ' : '') + list.map(time).join(', ')
    return list.map(s => (s.w > 0 ? fmtNum(s.w) + '×' : '') + time(s)).join(' · ')
  }
  const groups = (
    [
      ['', sets.filter(s => !s.side)],
      ['L', sets.filter(s => s.side === 'L')],
      ['R', sets.filter(s => s.side === 'R')]
    ] as const
  ).filter(g => g[1].length)
  return groups.map(([k, list]) => (k ? t(k) + ' ' : '') + one(list)).join('  ·  ')
}
// Carries and sleds the same way: "32 kg × 40 m, 40 m", or "32×40 m · 36×20 m" when the load changed.
export function carriesLine(sets: readonly CarrySet[], unit: string) {
  const far = (s: CarrySet) => fmtMetres(s.m) + (s.f ? ' ' + t('F') : '')
  const w0 = sets[0]?.w ?? 0
  if (sets.every(s => s.w === w0)) return (w0 > 0 ? fmtNum(w0) + ' ' + unit + ' × ' : '') + sets.map(far).join(', ')
  return sets.map(s => (s.w > 0 ? fmtNum(s.w) + '×' : '') + far(s)).join(' · ')
}
/** Which exercise of its routine each of the workout's was (finishCompare). */
type Places = Parameters<typeof finishCompare>[2]
const TREND: Record<Trend, readonly [icon: string, color: string]> = {
  1: ['arrowUp', 'var(--green)'],
  0: ['minus', 'var(--text-2)'],
  [-1]: ['arrowDown', 'var(--orange)']
}
function LastAndNext({ st, w, places }: { st: State; w: Workout; places?: Places | undefined }) {
  const rows = finishCompare(st, w, places)
  if (!rows.length) return null
  const nextWord: Partial<Record<string, string>> = {
    up: t('step up'),
    hold: t('same again'),
    down: t('lighter'),
    deload: t('deload'),
    shorter: t('shorter')
  }
  const nextStep = (easy: true | undefined, kind: string) => (easy ? '' : ' · ' + (nextWord[kind] ?? ''))
  // One line for what was lifted and what was held: an exercise done both ways shows both.
  const line = (
    id: string,
    sets: readonly WorkSet[] | null | undefined,
    holds: readonly HoldSet[] | null | undefined,
    carries: readonly CarrySet[] | null | undefined
  ) =>
    [
      sets?.length
        ? setsLine(
            sets.map(x => viewRow(st, id, x)),
            exUnitOf(st, id)
          )
        : '',
      holds?.length
        ? holdsLine(
            holds.map(x => viewRow(st, id, x)),
            exUnitOf(st, id)
          )
        : '',
      carries?.length
        ? carriesLine(
            carries.map(x => viewRow(st, id, x)),
            exUnitOf(st, id)
          )
        : ''
    ]
      .filter(Boolean)
      .join('  ·  ')
  return (
    <div style={{ textAlign: 'start', marginBottom: 14 }}>
      <h4 className="sec">{t('Last time and next time')}</h4>
      <div className="list">
        {rows.map(row => {
          const ex = EXIDX[row.id]
          const tr = row.trend == null ? null : TREND[row.trend]
          return (
            <div key={row.id} className="item" style={{ display: 'block' }}>
              <div className="row between" style={{ gap: 8 }}>
                <span className={'tt ' + exerciseNameClass(ex)} style={{ fontWeight: 600 }}>
                  {ex ? exerciseNameFor(ex) : row.id}
                </span>
                {tr ? (
                  <span
                    style={{ color: tr[1], display: 'inline-flex' }}
                    aria-label={
                      row.trend! > 0
                        ? t('Up on last time')
                        : row.trend! < 0
                          ? t('Down on last time')
                          : t('Same as last time')
                    }
                  >
                    <Icon name={tr[0]} />
                  </span>
                ) : (
                  <span className="tag nocap">{row.easy ? t('Easy') : t('First time')}</span>
                )}
              </div>
              <div className="small">
                {t('Today')}: {line(row.id, row.today, row.holds, row.carries)}
              </div>
              {(row.last ?? row.lastHolds ?? row.lastCarries) && (
                <div className="small dim">
                  {t('Last time')}: {line(row.id, row.last, row.lastHolds, row.lastCarries)}
                </div>
              )}
              {row.next && (
                <div className="small accent">
                  {t('Next time')}:{' '}
                  {(row.next.w != null
                    ? fmtNum(shownWeight(st, row.id, row.next.w)) + ' ' + exUnitOf(st, row.id)
                    : '') +
                    (row.next.w != null && row.next.r != null ? ' × ' : '') +
                    (row.next.r != null ? row.next.r : '') +
                    (row.next.bands ? ' × ' + bandText(row.next.bands) : '')}
                  {nextStep(row.easy, row.next.kind)}
                </div>
              )}
              {row.nextHold && (
                <div className="small accent">
                  {t('Next time')}:{' '}
                  {(row.nextHold.w != null
                    ? fmtNum(shownWeight(st, row.id, row.nextHold.w)) + ' ' + exUnitOf(st, row.id) + ' × '
                    : '') + fmtSec(row.nextHold.sec)}
                  {row.nextHold.side ? ' · ' + t('per side') : ''}
                  {nextStep(row.easy, row.nextHold.kind)}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// The cardio of the session, which "Last time and next time" leaves out: minutes, speed and the
// treadmill's incline as they were logged.
function CardioDone({ st, w }: { st: State; w: Workout }) {
  const rows = finishCardio(w)
  if (!rows.length) return null
  return (
    <div style={{ textAlign: 'start', marginBottom: 14 }}>
      <h4 className="sec">{t('Cardio')}</h4>
      <div className="list">
        {rows.map((row, i) => {
          const ex = EXIDX[row.id]
          return (
            <div key={i} className="item" style={{ display: 'block' }}>
              <span className={'tt ' + exerciseNameClass(ex)} style={{ fontWeight: 600 }}>
                {ex ? exerciseNameFor(ex) : row.id}
              </span>
              <div className="small">
                {row.sets.map(x => setLabel(row.id, x, row.target, speedUnitOf(st)) + hrLabel(x)).join('  ·  ')}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Exercises added during a routine's session, offered to that routine for next time (#592). One
// tap adds them with today's setup; leaving the summary without it changes nothing.
type Addition = ReturnType<typeof routineAdditions>[number]
function KeepInRoutine({ additions }: { additions: Addition[] }) {
  const [added, setAdded] = useState<Record<string, boolean>>({})
  if (!additions?.length) return null
  const keep = (a: Addition) => {
    let n = 0
    editGymRecords(s => {
      n = addToRoutine(
        s.routines.find(r => r.id === a.routineId),
        a.ex
      )
    })
    setAdded(x => ({ ...x, [a.routineId]: true }))
    if (n) ui().toast(t('Routine updated'))
  }
  return (
    <div style={{ textAlign: 'start', marginBottom: 14 }} data-keep-in-routine>
      <h4 className="sec">{t('New in this workout')}</h4>
      {additions.map(a => (
        <div key={a.routineId} style={{ marginBottom: 8 }}>
          <div className="small dim" style={{ marginBottom: 6 }}>
            {a.ex.map(cfg => (EXIDX[cfg.id] ? exerciseNameText(EXIDX[cfg.id]) : cfg.id)).join(', ')}
          </div>
          {added[a.routineId] ? (
            <div className="small accent row" style={{ gap: 6 }}>
              <Icon name="checkCircle" />
              <span>{t('Added to “{0}”', a.name)}</span>
            </div>
          ) : (
            <Button icon="plusCircle" onClick={() => keep(a)}>
              {tn('Add it to “{1}”', 'Add them to “{1}”', a.ex.length, a.name)}
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

export function FinishSummary({
  w,
  prs,
  e1prs = [],
  additions = [],
  places,
  close
}: {
  w: Workout
  prs: string[]
  e1prs?: E1rmPr[]
  additions?: Addition[]
  places?: Places
  close: () => void
}) {
  const st = useStore(s => s.S)
  const trained = loadOfWorkouts([w])
  return (
    <div style={{ textAlign: 'center', padding: '8px 0' }}>
      {/* Sticky, so the summary can be left from the top however far it has been scrolled. */}
      <div className="fin-x">
        <button type="button" className="iconbtn" aria-label={t('Close')} onClick={() => closeThenNav(close, '/home')}>
          <Icon name="xmark" />
        </button>
      </div>
      <div
        style={{
          fontSize: '2.75rem',
          display: 'flex',
          justifyContent: 'center',
          color: 'var(--acc-ink)',
          position: 'relative'
        }}
      >
        <Icon name="trophy" />
      </div>
      <h3 style={{ margin: '8px 0' }}>{t('Workout complete!')}</h3>
      <AutoEndedNote w={w} />
      <div className="tiles fin" style={{ textAlign: 'start' }}>
        <div className="tile">
          <div className="l">{t('Duration')}</div>
          <div className="v v-sm">{fmtDur(w.end! - w.start!)}</div>
        </div>
        <div className="tile">
          <div className="l">{t('Volume')}</div>
          <div className="v v-sm">{fmtVol(sessionVolume(w, st), st.unit)}</div>
        </div>
        <div className="tile wide">
          <div className="l">{t('Sets')}</div>
          <div className="v v-sm">{setsWorkCount(setsDone(w), workSetsDone(w))}</div>
        </div>
        <div className="tile narrow">
          <div className="l">{t('PRs')}</div>
          <div className="v v-sm">{prs.length || '–'}</div>
        </div>
      </div>
      {(prs.length > 0 || e1prs.length > 0) && (
        <div style={{ textAlign: 'start', marginBottom: 12 }}>
          {prs.map(id => (
            <div key={id} className="small accent row" style={{ gap: 6, alignItems: 'flex-start' }}>
              <Icon name="trophy" style={{ fontSize: 'var(--fs-footnote)', marginTop: 2, flex: 'none' }} />
              <span>
                {t('New PR:')}{' '}
                <span className={exerciseNameClass(EXIDX[id])}>{EXIDX[id] ? exerciseNameFor(EXIDX[id]) : id}</span>
              </span>
            </div>
          ))}
          {e1prs.map(p => (
            <div key={p.id} className="small accent row" style={{ gap: 6, alignItems: 'flex-start' }}>
              <Icon name="chartLine" style={{ fontSize: 'var(--fs-footnote)', marginTop: 2, flex: 'none' }} />
              <span>
                {t('Best estimated 1RM:')}{' '}
                <span className={exerciseNameClass(EXIDX[p.id])}>
                  {EXIDX[p.id] ? exerciseNameFor(EXIDX[p.id]) : p.id}
                </span>{' '}
                · {fmtNum(p.est)} {st.unit}
              </span>
            </div>
          ))}
        </div>
      )}
      <CircuitResults w={w} />
      {/* Done is one tap away right under the numbers: what's next, the body map and the photo
        corner sit below it for whoever wants them, nobody has to scroll to leave (Discord). */}
      <div className="fin-actions">
        <Button variant="primary" onClick={() => closeThenNav(close, '/home')}>
          {t('Nice!')}
        </Button>
      </div>
      <div style={{ height: 14 }} />
      <LastAndNext st={st} w={w} places={places} />
      <h4 className="sec" style={{ textAlign: 'start' }}>
        {t('What you just trained')}
      </h4>
      <BodyMap load={trained} body={st.body} hits={rankOf(trained).worked} />
      <div style={{ height: 14 }} />
      <CardioDone st={st} w={w} />
      <KeepInRoutine additions={additions} />
      {/* The moment for a progress photo or the clip of a set: the workout is already saved, so
        what is added here goes straight onto its record. */}
      <div style={{ textAlign: 'start' }}>
        <WorkoutMediaSection w={w} hint />
      </div>
    </div>
  )
}
