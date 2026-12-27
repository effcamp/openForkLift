import { endAsking, onTheClock, useCircuit } from '../store/useCircuit.ts'
import { dropCountIn } from '../store/drop-count-in.ts'
import { useUI } from '../store/useUI.ts'
import { EXIDX } from '@forklift/core/exercises'
import { pickedExerciseConfig } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { backupSlotConfig } from '../lib/routine-backups.ts'
import { Button } from '../components/ui.tsx'
import { easyAsWas } from '../lib/easy-session.ts'
import { hasLoggedSet, swapActiveExercise } from '../lib/active-exercise-swap.ts'
import { buildSessionEntry, plannedConfigOf } from '@forklift/core/session-start'
import type { ExCfg, Exercise } from '@forklift/core/model'
import { confirmSheet } from './ConfirmSheet.tsx'
import { exConfigSheet } from './ExConfigSheet.tsx'
import { exercisePicker } from './ExercisePicker.tsx'
import { S, ui, update } from './shared.ts'

function inRunningCircuit(index: number): boolean {
  if (!onTheClock(index)) return false
  ui().toast(t('End the circuit first, then swap it.'))
  return true
}

/** Start a safe swap for one exact active-workout occurrence. */
export function swapActiveWorkoutExercise(index: number) {
  const active = S().active
  if (!active?.entries?.[index] || inRunningCircuit(index)) return

  // The "+" on a picker row commits with the default config, exactly as it does in the add
  // flows; tapping the row still opens the config sheet first.
  // Worded for the session, not the routine: a swap changes today's workout only.
  // One of the slot's planned backups opens at its plan (its own, #978, else the slot's), the way
  // the ⋯ menu's one-tap swap does; anything else at its defaults.
  const asBackup = (ex: Exercise) => {
    const cur = S().active?.entries?.[index]
    return cur && (cur.target?.subs || []).includes(ex.id)
      ? backupSlotConfig({ ...plannedConfigOf(cur), id: cur.id }, ex.id, S(), cur.rid, id => !!EXIDX[id])
      : null
  }
  const picker = exercisePicker(
    (ex, quick) =>
      quick
        ? swapTo(ex, asBackup(ex) || pickedExerciseConfig(ex.id, undefined, S()))
        : exConfigSheet(ex, null, cfg => swapTo(ex, cfg), null, null, asBackup(ex), null, t('Use in this workout'), {
            freestyle: (S().routines || []).some(r => r.id === active.entries[index]!.rid) ? false : 'add'
          }),
    { title: t('Swap exercise'), like: active.entries[index].id, backups: active.entries[index].target?.subs }
  )
  function swapTo(ex: Exercise, cfg: ExCfg) {
    // The picker is a chooser here, not a stack you keep adding from: one swap, then back to
    // the workout. (The add flow deliberately leaves it open.)
    picker.close()
    commitActiveSwap(index, ex, cfg)
  }
}

/**
 * One tap from the exercise's ⋯ menu (#649): a planned backup takes the slot with the slot's own
 * plan, and the exercise it replaces becomes its first backup (backupSlotConfig).
 */
export function swapActiveWorkoutToBackup(index: number, backupId: string) {
  const st = S()
  const current = st.active?.entries?.[index]
  const ex = EXIDX[backupId]
  if (!current || !ex || backupId === current.id || inRunningCircuit(index)) return
  const cfg = backupSlotConfig(
    { ...plannedConfigOf(current), id: current.id },
    backupId,
    st,
    current.rid,
    id => !!EXIDX[id]
  )
  commitActiveSwap(index, ex, cfg)
}

function commitActiveSwap(index: number, ex: Exercise, cfg: ExCfg) {
  const st = S()
  const current = st.active?.entries?.[index]
  if (!current) return
  // A swap is an in-place substitution — routine identity is unchanged, so the replacement
  // keeps the slot's own `rid` and reads its prescription from that routine (not a
  // session-wide one). A slot with no `rid` is freestyle.
  const slotRoutine = current.rid ? st.routines.find(r => r.id === current.rid) : null
  // Same rows the add flow builds (buildSessionEntry).
  const built = buildSessionEntry(st, ex.id, cfg, slotRoutine, current)
  const planned = {
    id: ex.id,
    ...built,
    ...(current.rid ? { rid: current.rid } : {}),
    // A slot kept out of progression stays out once swapped. Replaced in place the entry keeps
    // it anyway; inserted beside logged sets, the replacement would otherwise count as a
    // regular session of the new exercise. Only a deload or rehab slot is built without a
    // prescription (above): one kept out by hand keeps the marker and its Undo on the card,
    // and an Undo must leave numbers that are right to count.
    ...(current.noProg === true ? { noProg: true } : {})
  }
  const replacement = easyAsWas(st, planned, current)

  const apply = (options?: Parameters<typeof swapActiveExercise>[3]) => {
    // A timed callback closes over entry/set indexes. Invalidate it before the selected
    // occurrence can be replaced or a new entry shifts those indexes.
    const countOn = dropCountIn()
    ui().stopWork()
    endAsking(index)
    let swapped = null as { inserted?: boolean; index: number } | null
    update(state => {
      swapped = swapActiveExercise(state.active, index, replacement, options)
    }, true)
    // The rest keeps running through a swap (Discord, tharun_01: the countdown and Skip went
    // away until the next set). Only its pointer follows the entries: an insert shifts the
    // ones after it, and a rest whose own set was just replaced in place no longer has that row.
    const rest = ui().timer
    if (swapped && rest && rest.forIdx != null) {
      // The pause before the other side of a set that is cut now leads nowhere.
      if (swapped.inserted && rest.kind === 'switch' && rest.forIdx === index) ui().stopRest()
      else if (swapped.inserted && rest.forIdx >= swapped.index)
        useUI.setState({ timer: { ...rest, forIdx: rest.forIdx + 1 } })
      else if (!swapped.inserted && rest.forIdx === swapped.index && rest.forSet != null) {
        const { forSet, ...kept } = rest
        useUI.setState({ timer: kept })
      }
    }
    if (swapped?.inserted) {
      const at = swapped.index
      useCircuit.getState().follow(i => (i >= at ? i + 1 : i))
    }
    // What comes after the rest is the replacement now, also in its alert.
    ui().rebookRest()
    countOn()
  }
  if (!hasLoggedSet(current)) {
    apply()
    return
  }

  if (current.sg) {
    swapGroupSheet((groupDisposition: string) => apply({ loggedConfirmed: true, groupDisposition }))
    return
  }

  confirmSheet({
    title: t('Swap exercise?'),
    message: t('Sets you did stay. The rest of this exercise is skipped, and the new one comes after it.'),
    confirmText: t('Continue'),
    onConfirm: () => apply({ loggedConfirmed: true })
  })
}

/** A logged superset member being swapped: the replacement stays in the group or goes after it. */
export function swapGroupSheet(choose: (where: 'keep' | 'detach') => void) {
  ui().openSheet(close => (
    <>
      <h3>{t('Swap exercise?')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Sets you did stay. The rest of this exercise is skipped. Choose where the new one goes.')}
      </div>
      <Button
        variant="primary"
        onClick={() => {
          close()
          choose('keep')
        }}
      >
        {t('Keep replacement in this group')}
      </Button>
      <div style={{ height: 8 }} />
      <Button
        variant="ghost"
        onClick={() => {
          close()
          choose('detach')
        }}
      >
        {t('Insert after this group')}
      </Button>
    </>
  ))
}
