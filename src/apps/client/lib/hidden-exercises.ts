// Hiding exercises from the app (#226): the store side of @forklift/core/exercise-hiding, each
// change with an Undo in its toast. The rules of what a hide covers are in that module.

import {
  applyHidePatch,
  hiddenIds,
  hidePatch,
  hideRulePatch,
  patchSize,
  undoPatch,
  unhideAllPatch,
  unhidePatch,
  unhideRulePatch,
  visibleExercises,
  type HidePatch,
  type HideRule
} from '@forklift/core/exercise-hiding'
import { exCount, exerciseNameText, fmtNum } from '@forklift/core/format'
import { t, tn } from '@forklift/core/i18n'
import type { Exercise, State } from '@forklift/core/model'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { favIds, usageOf } from './favourites.ts'

/** Write a patch, then offer to take it back. */
function commit(patch: HidePatch, message: string): void {
  if (!patchSize(patch)) return
  const before = useStore.getState().S
  useStore.getState().update((s: State) => applyHidePatch(s, patch))
  useUI.getState().toast(message, {
    action: t('Undo'),
    onAction: () => {
      const undo = undoPatch(before, patch, Date.now())
      useStore.getState().update((s: State) => applyHidePatch(s, undo))
    }
  })
}

export function hideExercise(ex: Exercise): void {
  commit(hidePatch([ex.id], Date.now()), t('“{0}” hidden', exerciseNameText(ex)))
}

export function unhideExercise(ex: Exercise): void {
  const S = useStore.getState().S
  commit(unhidePatch(S, [ex.id], Date.now()), t('“{0}” is back in your lists', exerciseNameText(ex)))
}

/** What a hide in bulk leaves shown: favourites, and anything logged or in a routine. */
export function keptFromBulkHide(S: State): Set<string> {
  return new Set([...favIds(S), ...Object.keys(usageOf(S))])
}

/** What hiding a list would do, for the confirmation: how many go, how many are kept. */
export function bulkHidePlan(S: State, list: Exercise[], rule: HideRule | null) {
  const keep = keptFromBulkHide(S)
  if (rule) {
    const { patch, hidden, kept } = hideRulePatch(S, rule, keep, Date.now())
    return { patch, hidden, kept }
  }
  const go = list.filter(e => !keep.has(e.id))
  return {
    patch: hidePatch(
      go.map(e => e.id),
      Date.now()
    ),
    hidden: go.length,
    kept: list.length - go.length
  }
}

export function commitBulkHide(patch: HidePatch, hidden: number): void {
  commit(patch, tn('{0} exercise hidden', '{0} exercises hidden', hidden))
}

/** Bring back a list of hidden exercises. */
export function unhideList(list: Exercise[]): void {
  const S = useStore.getState().S
  commit(
    unhidePatch(
      S,
      list.map(e => e.id),
      Date.now()
    ),
    tn('{0} exercise is back', '{0} exercises are back', list.length)
  )
}

export function unhideRule(key: string, label: string): void {
  commit(unhideRulePatch(key, Date.now()), t('{0}: shown again', label))
}

export function unhideEverything(): void {
  const S = useStore.getState().S
  commit(unhideAllPatch(S, Date.now()), t('Every exercise is shown again'))
}

/** The Exercises screen's count: what the lists show, and how many are hidden. */
export function libraryCountText(S: State): string {
  const hidden = hiddenIds(S).size
  return exCount(visibleExercises(S).length) + (hidden ? ' · ' + t('{0} hidden', fmtNum(hidden)) : '')
}
