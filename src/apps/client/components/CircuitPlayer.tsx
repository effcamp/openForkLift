// The circuit player (lib/circuit.ts, store/useCircuit.ts): the whole screen for one clock. The
// timer as large as the phone allows, the station you are on with its animation, what comes
// next, and three buttons a sweaty thumb can find: Pause, Done, Skip. Opened from the circuit's
// card in the workout; it can be closed and opened again while the clock keeps running.
import { useEffect, useState, useRef } from 'react'
import { useStore } from '../store/useStore.ts'
import { useCircuit } from '../store/useCircuit.ts'
import { t, tn } from '@forklift/core/i18n'
import { EXIDX } from '@forklift/core/exercises'
import { exerciseNameText, fmtNum } from '@forklift/core/format'
import { viewRow, exUnitOf } from '@forklift/core/ex-unit'
import {
  capOf,
  compareResult,
  leftOf,
  nextProgram,
  nextWorkAfter,
  plannedLength,
  previousResult,
  runStep,
  stationNow,
  stationsOf,
  stationSuggestions,
  stepAt,
  stepEndsAt,
  timedModeOf,
  type CircuitCfg,
  type CircuitResult,
  type Run,
  type Station,
  type Step
} from '../lib/circuit.ts'
import { circuitLine, roundLabel, resultLine, compareLine } from '../lib/circuit-copy.ts'
import { fmtStopwatch } from '../lib/duration.ts'
import { useWakeLock } from '../lib/wakelock.ts'
import { setOverlayBack } from '../lib/back.ts'
import { circuitUnitAt } from '../store/useCircuit.ts'
import { modeOf, fmtMetres } from '@forklift/core/history'
import { routineSlotIndex } from '@forklift/core/routines'
import Media, { Thumb } from './Media.tsx'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'
import type { RoutineSlot, State } from '@forklift/core/model'

const nameOf = (id: string | null | undefined) => (id && EXIDX[id] ? exerciseNameText(EXIDX[id]) : (id ?? ''))

/** "12 reps · 20 kg", "0:30", "2 min": what one round of a station asks for. */
function targetLine(S: State, st: Station | null | undefined, now?: Station | null) {
  if (!st) return ''
  const s = now ?? st
  if (st.mode === 'time') return st.sec != null && st.sec > 0 ? fmtStopwatch(st.sec) : ''
  if (st.mode === 'cardio') return ''
  const parts = [st.mode === 'distance' ? fmtMetres(st.m) : tn('{0} rep', '{0} reps', s.reps)].filter(Boolean)
  if (s.w != null && s.w > 0) parts.push(`${fmtNum(viewRow(S, st.id, { w: s.w }).w)} ${exUnitOf(S, st.id)}`)
  return parts.join(' · ')
}

// The ring: a full circle is the step, the arc what is left of it. Updated with the clock.
function Ring({ frac, phase }: { frac: number | null; phase: string }) {
  const R = 46,
    C = 2 * Math.PI * R
  return (
    <svg className="cp-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r={R} className="cp-ring-bg" />
      {frac != null && (
        <circle
          cx="50"
          cy="50"
          r={R}
          className={'cp-ring-fg ' + phase}
          strokeDasharray={C}
          strokeDashoffset={C * (1 - Math.max(0, Math.min(1, frac)))}
        />
      )}
    </svg>
  )
}

function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return undefined
    const id = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(id)
  }, [running])
  return running ? now : Date.now()
}

function Ready({ S, close }: { S: State; close: () => void }) {
  const pending = useCircuit(s => s.pending)
  const A = S.active
  const g = circuitUnitAt(A, pending?.idx)
  if (!g) return null
  const stations = stationsOf(A?.entries, g.unit, cfg => modeOf(cfg))
  const cfg = { ...g.cfg, roundRest: g.roundRest }
  const len = plannedLength(cfg, stations)
  const last = previousResult<CircuitResult>(S.workouts, {
    mode: g.cfg.mode,
    ids: [...new Set(stations.map(s => s.id))]
  })
  return (
    <div className="cp-body cp-ready">
      <div className="cp-top">
        <button type="button" className="iconbtn" aria-label={t('Close')} onClick={close}>
          <Icon name="xmark" />
        </button>
        <span className="cp-top-t">{circuitLine(g.cfg)}</span>
        <span aria-hidden="true" />
      </div>
      <h2 className="cp-ready-h">{t('Ready when you are')}</h2>
      {len != null && <p className="cp-ready-s">{t('{0} on the clock, get ready included', fmtStopwatch(len + 10))}</p>}
      {last && <p className="cp-ready-s">{t('Last time: {0}', resultLine(last))}</p>}
      <ol className="cp-stations">
        {stations.map((st, m) => (
          <li key={m} className="cp-st">
            <Thumb ex={(st.id ? EXIDX[st.id] : undefined) ?? { id: st.id ?? '', n: st.id ?? '' }} />
            <span className="cp-st-m">
              <span className="cp-st-n">{nameOf(st.id)}</span>
              <span className="cp-st-s">
                {st.mode === 'time' && !timedModeOf(g.cfg)?.ownTimes ? '' : targetLine(S, st)}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <div className="cp-ready-go">
        <Button variant="primary" icon="play" onClick={() => useCircuit.getState().start()}>
          {t('Start the clock')}
        </Button>
      </div>
    </div>
  )
}

function Ask({ run, m }: { run: Run; m: number }) {
  const st = run.stations[m]
  const [reps, setReps] = useState(0)
  return (
    <div className="cp-body cp-ask">
      <h2 className="cp-ready-h">{t('Time!')}</h2>
      <p className="cp-ready-s">{t('How many reps of {0} did you get in?', nameOf(st?.id))}</p>
      <div className="cp-ask-n" aria-live="polite">
        {reps}
      </div>
      <div className="cp-ask-row">
        <button
          type="button"
          className="cp-round-btn"
          aria-label={t('Fewer reps')}
          onClick={() => setReps(r => Math.max(0, r - 1))}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className="cp-round-btn"
          aria-label={t('More reps')}
          onClick={() => setReps(r => Math.min(999, r + 1))}
        >
          <Icon name="plus" />
        </button>
      </div>
      <Button variant="primary" onClick={() => useCircuit.getState().finish(reps)}>
        {t('Save')}
      </Button>
    </div>
  )
}

// A run/walk program's level, the one mode that has one.
const levelOf = (c: CircuitCfg | null) => (c?.mode === 'intervals' ? c.level : undefined)

// A run/walk session that moves the ladder up says so here; the routine itself moves when the
// workout is saved (lib/circuit.ts applyProgramAdvances), and stays put if it is discarded.
function levelUp(run: Run, result: CircuitResult): number | null {
  const upLevel = levelOf(nextProgram(run.cfg, result)),
    fromLevel = levelOf(run.cfg)
  return upLevel != null && fromLevel != null && upLevel > fromLevel ? upLevel : null
}

type Suggestion = ReturnType<typeof stationSuggestions>[number]

// The slot of the routine a station came from.
function slotOf(S: State, run: Run, { idx, id }: Suggestion): RoutineSlot | undefined {
  const { active, routines } = S
  const entries = active?.entries ?? []
  const rid = entries[run.unit[0] ?? -1]?.rid || active?.routineId || active?.routineIds?.[0]
  const r = routines.find(x => x.id === rid)
  if (entries[idx]?.place !== undefined) return r?.ex[routineSlotIndex(r, entries, idx)]
  // A workout from before exercises knew their place in the routine goes by the superset.
  return r?.ex.find(e => e.id === id && e.sg === run.sg) ?? r?.ex.find(e => e.id === id)
}

// What the clock suggests for the routine's next session, and the button that writes it there.
function NextTime({ sugg, applied, apply }: { sugg: Suggestion[]; applied: boolean; apply: () => void }) {
  return (
    <div className="cp-next">
      <h3 className="cp-next-h">{t('Next time')}</h3>
      <ul className="cp-next-l">
        {sugg.map(x => (
          <li key={x.idx}>
            <span>{nameOf(x.id)}</span>
            <span className="cp-num">
              {x.field === 'sec' ? `${fmtStopwatch(x.from)} → ${fmtStopwatch(x.to)}` : `${x.from} → ${x.to}`}
            </span>
          </li>
        ))}
      </ul>
      {applied ? (
        <p className="cp-ready-s">
          <Icon name="check" /> {t('Routine updated')}
        </p>
      ) : (
        <Button variant="tinted" onClick={apply}>
          {t('Use these next time')}
        </Button>
      )}
    </div>
  )
}

function Result({ S, run, result, close }: { S: State; run: Run; result: CircuitResult; close: () => void }) {
  const [applied, setApplied] = useState(false)
  const update = useStore(s => s.update)
  const A = S.active
  const last = previousResult<CircuitResult>(S.workouts, result)
  const cmp = compareLine(compareResult(result, last))
  const sugg = A ? stationSuggestions(run, A.entries).filter(x => slotOf(S, run, x)) : []
  const apply = () => {
    update((s: State) => {
      for (const x of sugg) {
        const slot = slotOf(s, run, x)
        if (slot) slot[x.field] = x.to
      }
    })
    setApplied(true)
  }
  const hasRoutine = !!(A?.entries?.[run.unit[0] ?? -1]?.rid || A?.routineId || A?.routineIds?.length)
  const nextLevel = hasRoutine ? levelUp(run, result) : null
  return (
    <div className="cp-body cp-result">
      <div className="cp-top">
        <span />
        <span className="cp-top-t">{circuitLine(run.cfg)}</span>
        <button type="button" className="iconbtn" aria-label={t('Close')} onClick={close}>
          <Icon name="xmark" />
        </button>
      </div>
      <div className="cp-result-ico" aria-hidden="true">
        <Icon name="checkCircle" />
      </div>
      <h2 className="cp-ready-h">
        {result.ended === 'stopped' ? t('Stopped. What you did is saved.') : t('Done and dusted')}
      </h2>
      <div className="cp-score">{resultLine(result)}</div>
      {cmp && <p className="cp-ready-s">{cmp}</p>}
      {nextLevel && (
        <p className="cp-ready-s cp-level-up" data-level-up={nextLevel}>
          <Icon name="figureRun" /> {t('Level {0} next time', nextLevel)}
        </p>
      )}
      {result.roundTimes.length > 1 && (
        <ol className="cp-rounds">
          {result.roundTimes.map((s, r) => (
            <li key={r}>
              <span>{t('Round {0}', r + 1)}</span>
              <span className="cp-num">{fmtStopwatch(s)}</span>
            </li>
          ))}
        </ol>
      )}
      {sugg.length > 0 && hasRoutine && <NextTime sugg={sugg} applied={applied} apply={apply} />}
      <Button variant="primary" onClick={close}>
        {t('Back to the workout')}
      </Button>
    </div>
  )
}

// How much of the ring is left: of the step, or of an AMRAP's cap.
function ringFrac(run: Run, step: Step, end: number | null, now: number): number | null {
  const total = step.sec
  if (end != null && total) return (end - (run.paused ?? now)) / (total * 1000)
  return run.capEndsAt ? (run.capEndsAt - (run.paused ?? now)) / ((capOf(run.cfg) ?? Number.NaN) * 1000) : null
}

const phaseWord = (phase: 'prep' | 'rest' | 'work', step: Step): string =>
  phase === 'prep' ? t('Get ready') : phase === 'rest' ? (step.warm ? t('Warm-up walk') : t('Rest')) : t('Work')

// What the running screen shows at this moment: the phase, the station in focus, the clock.
function runView(run: Run, step: Step, now: number) {
  const end = stepEndsAt(run)
  const left = leftOf(run, now)
  const st = stationNow(run, step.m)
  const base = run.stations[step.m]
  const emomDone = step.emom && run.split
  const phase = step.k === 'prep' ? 'prep' : step.k === 'rest' || emomDone ? 'rest' : 'work'
  const showRest = phase !== 'work'
  // The station on now; in a rest or get ready, the one coming.
  const upNext = nextWorkAfter(run.cfg, run.stations, run.i)
  // In a rest (an EMOM interval you finished counts as one) the screen is about what comes next.
  const ahead = showRest
  const focus = ahead ? (upNext ?? step) : step
  const focusSt = stationNow(run, focus.m)
  const after = ahead ? (upNext ? nextWorkAfter(run.cfg, run.stations, stepIndexOf(run, upNext)) : null) : upNext
  const frac = ringFrac(run, step, end, now)
  const word = phaseWord(phase, step)
  // An AMRAP's open station shows the cap, which is the clock that matters; a circuit's open
  // station counts up, so you see how long you have been at it.
  const capLeft = run.capEndsAt ? leftOf({ ...run, i: -1 }, now) : null
  const clock =
    end != null ? fmtStopwatch(left) : fmtStopwatch(capLeft ?? Math.floor(((run.paused ?? now) - run.at) / 1000))
  const repsStation = !ahead && step.k === 'work' && base?.mode === 'reps'
  const doneLabel = step.k === 'work' ? (emomDone ? t('Next now') : t('Done')) : t('Go now')
  return {
    end,
    st,
    base,
    emomDone,
    phase,
    showRest,
    focus,
    focusSt,
    after,
    frac,
    word,
    capLeft,
    clock,
    repsStation,
    doneLabel
  }
}

type RunView = ReturnType<typeof runView>
type Controls = ReturnType<typeof useCircuit.getState>

// The station's target: reps you can change on a reps station, else its time or what to lift.
function StationTarget({ S, run, step, v, c }: { S: State; run: Run; step: Step; v: RunView; c: Controls }) {
  const { st, base, focus, focusSt } = v
  return v.repsStation ? (
    <div className="cp-reps">
      <button
        type="button"
        className="cp-round-btn"
        aria-label={t('Fewer reps')}
        onClick={() => c.adjust(step.m, { reps: (st?.reps || 0) - 1 })}
      >
        <Icon name="minus" />
      </button>
      <span className="cp-target">{targetLine(S, base, st)}</span>
      <button
        type="button"
        className="cp-round-btn"
        aria-label={t('More reps')}
        onClick={() => c.adjust(step.m, { reps: (st?.reps || 0) + 1 })}
      >
        <Icon name="plus" />
      </button>
    </div>
  ) : (
    <span className="cp-target">
      {focus.k === 'work' && focus.sec != null && focusSt?.mode !== 'reps'
        ? fmtStopwatch(focus.sec)
        : targetLine(S, run.stations[focus.m], focusSt)}
    </span>
  )
}

// Pause or resume, done (or go now), skip.
function RunControls({ run, step, v, c }: { run: Run; step: Step; v: RunView; c: Controls }) {
  return (
    <div className="cp-ctrl">
      {run.paused != null ? (
        <button type="button" className="cp-side" onClick={() => c.resume()}>
          <Icon name="play" />
          <span>{t('Resume')}</span>
        </button>
      ) : (
        <button type="button" className="cp-side" onClick={() => c.pause()}>
          <Icon name="pause" />
          <span>{t('Pause')}</span>
        </button>
      )}
      <button type="button" className="cp-main" disabled={run.paused != null} onClick={() => c.done()}>
        <Icon name={step.k === 'work' && !v.emomDone ? 'check' : 'skipForward'} />
        <span>{v.doneLabel}</span>
      </button>
      <button type="button" className="cp-side" disabled={run.paused != null} onClick={() => c.skip()}>
        <Icon name="skipForward" />
        <span>{t('Skip')}</span>
      </button>
    </div>
  )
}

// The station in focus: its name, side, picture and target.
function StationPanel({ S, run, step, v, c }: { S: State; run: Run; step: Step; v: RunView; c: Controls }) {
  const { showRest, focusSt, emomDone } = v
  const ex = focusSt?.id ? EXIDX[focusSt.id] : undefined
  return (
    <section className="cp-station" aria-label={showRest ? t('Up next') : nameOf(focusSt?.id)}>
      {showRest && <span className="cp-kicker">{t('Up next')}</span>}
      {/* A per-side hold (#1394): which side this step is, on the work and on what comes next. */}
      {focusSt?.side && <span className="cp-kicker">{focusSt.side === 'L' ? t('Left') : t('Right')}</span>}
      {ex && (
        <div className="cp-media">
          <Media ex={ex} compact />
        </div>
      )}
      <h2 className="cp-name">{nameOf(focusSt?.id)}</h2>
      <StationTarget S={S} run={run} step={step} v={v} c={c} />
      {emomDone && <span className="cp-cap">{t('Nice. The rest of the minute is yours.')}</span>}
    </section>
  )
}

function Running({ S, run, close }: { S: State; run: Run; close: () => void }) {
  const now = useNow(run.paused == null && !run.ended)
  const step = runStep(run)
  const c = useCircuit.getState()
  if (!step) return null
  const v = runView(run, step, now)
  const { end, phase, focus, focusSt, after, frac, word, capLeft, clock } = v
  return (
    <div className={'cp-body cp-run is-' + phase}>
      <div className="cp-top">
        <button type="button" className="iconbtn" aria-label={t('Close')} onClick={close}>
          <Icon name="chevronDown" />
        </button>
        <span className="cp-top-t">
          {roundLabel(run.cfg, step.k === 'work' ? step : focus.k === 'work' ? focus : step, run.stations.length)}
        </span>
        <span aria-hidden="true" />
      </div>
      <div className="cp-clock" role="timer" aria-live="off">
        <Ring frac={frac} phase={phase} />
        <div className="cp-clock-in">
          <span className="cp-word">{run.paused != null ? t('Paused') : word}</span>
          <span className="cp-time cp-num">{clock}</span>
          {capLeft != null && end != null && (
            <span className="cp-cap">{t('{0} left on the clock', fmtStopwatch(capLeft))}</span>
          )}
        </div>
      </div>
      {/* A screen reader hears the step change, not every second. */}
      {/* A per-side hold (#1394): the side is part of the step, so it is part of the announcement. */}
      <span className="vh" aria-live="polite">
        {word} {nameOf(focusSt?.id)} {focusSt?.side ? (focusSt.side === 'L' ? t('Left') : t('Right')) : ''}
      </span>
      <StationPanel S={S} run={run} step={step} v={v} c={c} />
      {after && (
        <div className="cp-after">
          <span className="cp-kicker">{t('Then')}</span>
          <span>{nameOf(run.stations[after.m]?.id)}</span>
        </div>
      )}
      <RunControls run={run} step={step} v={v} c={c} />
      <button type="button" className="cp-stop" onClick={() => c.stop()}>
        {t('Stop the clock')}
      </button>
    </div>
  )
}

// The index of a step, by walking from the current one (cheap: the next few only).
function stepIndexOf(run: Run, s: Step) {
  for (let i = run.i; i < run.i + 4 + run.stations.length * 3; i++) {
    const x = stepAt(run.cfg, run.stations, i)
    if (!x) return run.i
    if (x.k === s.k && x.m === s.m && x.r === s.r) return i
  }
  return run.i
}

export default function CircuitPlayer() {
  const open = useCircuit(s => s.open)
  const run = useCircuit(s => s.run)
  const ask = useCircuit(s => s.ask)
  const result = useCircuit(s => s.result)
  const S = useStore(s => s.S)
  const close = () => useCircuit.getState().close()
  const box = useRef<HTMLDivElement>(null)
  const running = !!run && !run.ended && run.paused == null
  // The screen stays on while the clock runs in front of you.
  useWakeLock(open && running)
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    // Android's back closes the player (the clock keeps running), as Escape does.
    setOverlayBack(() => {
      close()
      return true
    })
    box.current?.focus?.()
    return () => {
      window.removeEventListener('keydown', onKey)
      setOverlayBack(null)
    }
  }, [open])
  if (!open || (!S?.active && !result)) return null
  return (
    <div ref={box} className="cp-screen" role="dialog" aria-modal="true" aria-label={t('Circuit timer')} tabIndex={-1}>
      {ask && run ? (
        <Ask run={run} m={ask.m} />
      ) : result && run ? (
        <Result S={S} run={run} result={result} close={close} />
      ) : run && !run.ended ? (
        <Running S={S} run={run} close={close} />
      ) : (
        <Ready S={S} close={close} />
      )}
    </div>
  )
}
