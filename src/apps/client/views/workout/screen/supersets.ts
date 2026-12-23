// The two lines about supersets in an exercise's ⋯ menu (#568): "Superset with…" puts it with any other exercise or
// superset, and "Take out of superset" takes it out of the one it is in. The rules are core/live-supersets.ts.
import { hasOpenSets, liveRows } from '@forklift/core/cut-sets'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { supersetUnits, unitOf } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { joinSuperset, leaveSuperset, type Moved } from '@forklift/core/live-supersets'
import { supersetMeta } from '@forklift/core/superset-meta'
import { circuitLine } from '../../../lib/circuit-copy.ts'
import { circuitOf } from '../../../lib/circuit.ts'
import { menuSheet } from '../../../sheets.tsx'
import type { MenuItem } from '../../../sheets/MenuSheet.tsx'
import { useCircuit } from '../../../store/useCircuit.ts'
import { useUI } from '../../../store/useUI.ts'
import type { Active, Live } from '../types.ts'
import type { Flow } from './flow.ts'
import { liveState, toast, update } from './live.ts'
import { remapMoved } from './moves.ts'
import { doneSets } from './session.ts'

const nameOf = (A: Active, unit: readonly number[]) =>
  unit
    .flatMap(i => A.entries[i] ?? [])
    .map(e => exerciseNameText(exOr(e.id)))
    .join(' + ')

// The clock of a superset has run: its stations and its result go by who was in it from the start.
const clockStarted = (A: Active, unit: readonly number[]): boolean => {
  const sg = A.entries[unit[0] ?? -1]?.sg
  const { run } = useCircuit.getState()
  if (sg && run?.sg === sg && run.wid === A.id) return true
  return !!sg && ((A.circuits ?? []) as { sg?: string | null }[]).some(c => c.sg === sg)
}

// Why nobody joins or leaves right now, or ''. A timed set and a superset's clock write by index.
function whyNot(): string {
  if (useUI.getState().work) return t('Not while a timed set runs')
  const { run } = useCircuit.getState()
  return run && !run.ended ? t('Not while the clock runs') : ''
}

/** False when nothing changed. */
function change(flow: Flow, apply: (A: Active, opts: { parked: boolean }) => Moved | null): boolean {
  if (whyNot()) return false
  let moved: Moved | null = null
  const was = liveState().active.cur
  // A clock that ran out and still asks for its last reps writes by index: it ends without them, as at the finish.
  if (useCircuit.getState().ask) useCircuit.getState().finish(0)
  // So does an old timed callback. A running rest goes on: it belongs to its exercise.
  const counting = !!useUI.getState().countIn
  useUI.getState().stopCountIn()
  useUI.getState().stopWork()
  update((s: Live) => {
    const A = s.active
    moved = apply(A, { parked: !!A.backfill || !!A.editingWorkoutId })
    remapMoved(flow, s, moved)
    if (moved && moved.indices[A.cur] !== was) flow.current.reveal = true
  }, true)
  useUI.getState().rebookRest()
  // Holds that start by themselves go on with who is next now.
  if (counting) useUI.getState().autoAfterRest()
  return !!moved
}

/** The exercises and supersets that `idx` can be put with: those with a set still open, or all of a saved workout. */
function othersFor(A: Active, idx: number): number[][] {
  return supersetUnits(A.entries).filter(
    u => !u.includes(idx) && !clockStarted(A, u) && (!!A.editingWorkoutId || u.some(i => hasOpenSets(A.entries[i])))
  )
}

function whatOf(A: Active, unit: readonly number[]): string {
  const entries = unit.flatMap(i => A.entries[i] ?? [])
  const sets = t(
    '{0} / {1} sets',
    entries.reduce((n, e) => n + doneSets(e), 0),
    entries.reduce((n, e) => n + liveRows(e).length, 0)
  )
  const clock = circuitOf(A.entries, unit, { onTarget: true })
  const name = unit.length > 1 ? supersetMeta(A.entries, unit, { onTarget: true }).name || t('Superset') : ''
  return [clock ? circuitLine(clock) : name, sets].filter(Boolean).join(' · ')
}

function pickPartner(flow: Flow, idx: number) {
  const A = liveState().active
  const name = nameOf(A, [idx])
  menuSheet({
    title: t('Superset with…'),
    subtitle: t('{0} moves there and joins in', name),
    items: othersFor(A, idx).map(unit => ({
      icon: unit.length > 1 ? 'link' : 'dumbbell',
      label: nameOf(A, unit),
      sub: whatOf(A, unit),
      onClick: () => {
        const other = unit[0] ?? idx
        const done = change(flow, (now, opts) => (now.id === A.id ? joinSuperset(now, idx, other, opts) : null))
        if (done) toast(t('{0} is now with {1}', name, nameOf(A, unit)))
      }
    }))
  })
}

export function supersetItems(flow: Flow, idx: number): MenuItem[] {
  const A = liveState().active
  const unit = unitOf(supersetUnits(A.entries), idx)
  const why = whyNot() || (clockStarted(A, unit) ? t('Not once its clock has run') : '')
  const off = why ? { sub: why, disabled: true } : {}
  const items: MenuItem[] = []
  if ((A.editingWorkoutId || hasOpenSets(A.entries[idx])) && othersFor(A, idx).length)
    items.push({ icon: 'link', label: t('Superset with…'), onClick: () => pickPartner(flow, idx), ...off })
  if (unit.length > 1)
    items.push({
      icon: 'linkSlash',
      label: t('Take out of superset'),
      onClick: () => void change(flow, (now, opts) => leaveSuperset(now, idx, opts)),
      ...off
    })
  return items
}
