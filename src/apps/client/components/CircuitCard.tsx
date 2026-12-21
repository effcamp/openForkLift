// A circuit's card in the workout (lib/circuit.ts): what the group is ("EMOM · every 1:00, 10
// times"), how it stands (ready, running, done with its score), and the one button that opens
// the full-screen player (components/CircuitPlayer.tsx). The sets below it stay the usual rows,
// filled in by the clock as the stations finish, and can be fixed by hand afterwards.
import { useStore } from '../store/useStore.ts'
import { useWorkouts } from '../store/gym-records.ts'
import { useCircuit } from '../store/useCircuit.ts'
import { t } from '@forklift/core/i18n'
import { circuitOf, previousResult, compareResult, type CircuitResult } from '../lib/circuit.ts'
import { circuitLine, resultLine, roundLabel, compareLine, modeName } from '../lib/circuit-copy.ts'
import { fmtStopwatch } from '../lib/duration.ts'
import { runStep } from '../lib/circuit.ts'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'
import type { Workout } from '@forklift/core/model'

type Run = ReturnType<typeof useCircuit.getState>['run']

// The clock running for this group of this workout, if any.
function ownRun(run: Run, sg: string | null, wid: unknown): Run | null {
  return run && run.sg === sg && (run.wid == null || run.wid === wid) ? run : null
}

// The card's second line: the round under way, the last score, or how to start.
function cardSub(live: NonNullable<Run> | null, done: CircuitResult | undefined): string {
  const step = live ? runStep(live) : null
  return live
    ? live.paused != null
      ? t('Paused')
      : roundLabel(live.cfg, step, live.stations.length)
    : done
      ? resultLine(done)
      : t('Tap start, put the phone down, follow the beeps.')
}

export default function CircuitCard({ unit }: { unit: readonly number[] | null | undefined }) {
  const A = useStore(s => s.S.active)
  const run = useCircuit(s => s.run)
  if (!A || !unit?.length) return null
  const cfg = circuitOf(A.entries, unit, { onTarget: true })
  if (!cfg) return null
  // A saved workout opened for editing has no clock: its sets are fixed by hand.
  if (A.editingWorkoutId || A.backfill) return null
  const first = unit[0] ?? 0
  const sg = A.entries[first]?.sg || null
  const mine = ownRun(run, sg, A.id)
  const live = mine && !mine.ended
  const done = ((A.circuits || []) as CircuitResult[]).filter(c => c.sg === sg).at(-1)
  const sub = cardSub(live ? mine : null, done)
  return (
    <div className="cc" data-circuit-card>
      <Icon name="stopwatch" style={{ fontSize: 22, color: 'var(--acc-ink)', flex: 'none' }} />
      <div className="cc-m">
        <span className="cc-t">{circuitLine(cfg)}</span>
        <span className="cc-s">{sub}</span>
      </div>
      <Button
        size="sm"
        variant={live ? 'tinted' : 'primary'}
        icon={live ? 'expand' : done ? 'repeat' : 'play'}
        onClick={() => useCircuit.getState().openAt(first)}
      >
        {live ? t('Open') : done ? t('Again') : t('Start')}
      </Button>
    </div>
  )
}

/**
 * A saved workout's circuits (history detail, the finish summary): what each one scored, its
 * round times, and how that compares with the same circuit the time before.
 */
export function CircuitResults({ w }: { w: Workout | null | undefined }) {
  const workouts = useWorkouts()
  const list = (Array.isArray(w?.circuits) ? w.circuits : []) as CircuitResult[]
  if (!list.length) return null
  // "The time before" is the newest one saved before this workout, not after it.
  const before = (workouts || []).filter(x => x && x.id !== w?.id && (x.start || 0) < (w?.start || 0))
  return (
    <div className="cr" data-circuit-results>
      {list.map((c, k) => {
        const cmp = compareLine(compareResult(c, previousResult(before, c)))
        return (
          <div key={k} className="cr-i">
            <div className="cr-h">
              <Icon name="stopwatch" />
              <span>
                {c.name ? `${c.name} · ` : ''}
                {modeName(c.cfg || c)}
              </span>
            </div>
            <div className="cr-v">{resultLine(c)}</div>
            {(c.roundTimes?.length ?? 0) > 1 && (
              <div className="cr-s">
                {c.roundTimes?.map((x, r) => `${t('Round {0}', r + 1)} ${fmtStopwatch(x)}`).join('  ·  ')}
              </div>
            )}
            {cmp && <div className="cr-s accent">{cmp}</div>}
          </div>
        )
      })}
    </div>
  )
}
