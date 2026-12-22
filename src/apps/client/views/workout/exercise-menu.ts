// Everything about an exercise that is not a set you are logging right now, behind its one ⋯ button. It
// leads with the handful you reach for at the gym (note, swap, warm-up, rest, history) and folds the rest
// under More: the exercise's settings, the how-to, the order of the session and the progression toggle.
// Remove stays last, on its own.
import { t, tn, exerciseNameClass, exerciseNameFor } from '@forklift/core/i18n'
import { EXIDX } from '@forklift/core/exercises'
import { exerciseNameText, fmtDate } from '@forklift/core/format'
import { defaultRest } from '@forklift/core/rest-defaults'
import { ownExerciseRest } from '@forklift/core/supersetFlow'
import { sidesAgree } from '@forklift/core/workout-model'
import {
  barWeightSheet,
  exerciseDetailSheet,
  exerciseHistorySheet,
  exerciseNoteSheet,
  menuSheet
} from '../../sheets.tsx'
import { fmtRest } from '../../lib/duration.ts'
import { loadingSummary } from './plates.ts'
import type { Exercise } from '@forklift/core/model'
import type { Block } from './block.ts'

/** What the lines above the sets already worked out, for the menu's own second lines. */
export interface MenuFacts {
  /** The day it was last done. */
  lastDay?: string
  /** The progression rule it follows, by name. */
  rule?: string
}

// The slot's planned backups (#649), one tap each: the machine is taken, the plan says what next.
function backupItems({ entry, props }: Block) {
  const { onSwapBackup, busy } = props
  if (!onSwapBackup) return []
  return (entry.target?.subs ?? [])
    .map(id => (EXIDX as Record<string, Exercise | undefined>)[id])
    .filter((b): b is Exercise => !!b && b.id !== entry.id)
    .map(b => ({
      icon: 'swap',
      label: t('Swap to {0}', exerciseNameText(b)),
      sub: entry.target?.subCfg?.[b.id]
        ? t('Planned backup, with its own plan')
        : t('Planned backup, same sets and reps'),
      onClick: () => onSwapBackup(b.id),
      disabled: busy
    }))
}

// A per-side exercise is one row a set, with one tick (#390); this shows its left and right on their own.
// Sides that differ have no one row to go back to.
function sidesItem({ entry, perSide, joined, setApart }: Block) {
  if (!perSide) return null
  return {
    icon: 'sides',
    label: t('Log left and right separately'),
    sub: joined || entry.sets.every(sidesAgree) ? undefined : t('The two sides have different numbers'),
    on: !joined,
    disabled: !joined && !entry.sets.every(sidesAgree),
    onClick: () => setApart(joined)
  }
}

// The exercise's own rest, or the default it falls back to (core/supersetFlow.ts restSecFor).
function restText({ S, entry, mode }: Block): string {
  const own = ownExerciseRest(entry.target)
  if (own === 0 || (own == null && mode === 'cardio')) return t('No timer')
  return own ? fmtRest(own) : t('Default ({0})', fmtRest(defaultRest(S, entry.id, entry.target)))
}

// Off for today (#475): its open sets are cut, which counts as neither done nor missed.
function skipItem({ entry, props }: Block) {
  if (!props.onSkip) return null
  const done = entry.sets.filter(s => s.done).length
  return {
    icon: 'skipForward',
    label: t('Skip'),
    sub: done
      ? tn('Keeps the set you did, cuts the rest', 'Keeps the {0} sets you did, cuts the rest', done)
      : t('Not today. It doesn’t count as missed'),
    onClick: props.onSkip
  }
}

function gymItems(b: Block, { lastDay }: MenuFacts) {
  const { entry, entryIdx, props } = b
  const { onSwap, onKeepWarmups, onRest } = props
  return [
    {
      icon: 'note',
      label: entry.note ? t('Edit note') : t('Add note'),
      sub: entry.note || undefined,
      onClick: () => exerciseNoteSheet(entryIdx)
    },
    skipItem(b),
    onSwap && { icon: 'swap', label: t('Swap exercise'), onClick: onSwap, disabled: props.busy },
    ...backupItems(b),
    sidesItem(b),
    { icon: 'sunrise', label: t('Add warm-up set'), onClick: props.onAddWarmup },
    // Today's warm-ups as the routine's own from now on (#525, core/warmup-ramp.ts).
    onKeepWarmups && {
      icon: 'sunrise',
      label: t('Keep these warm-ups'),
      sub: props.keptAsWeights
        ? t('Saved in the routine, at these weights')
        : t('Saved in the routine, scaled to your work weight'),
      onClick: onKeepWarmups
    },
    onRest && { icon: 'timer', label: t('Rest timer'), sub: restText(b), onClick: onRest },
    {
      icon: 'history',
      label: t('History'),
      sub: lastDay ? t('Last time') + ' ' + fmtDate(lastDay) : undefined,
      onClick: () => exerciseHistorySheet(entry.id)
    }
  ]
}

function exerciseItems({ entry, ex, cfg, mode, loading, props }: Block, { rule }: MenuFacts) {
  const { onProgressionSettings, routineUpdate, editing } = props
  return [
    onProgressionSettings && {
      icon: 'slider',
      label: t('Exercise settings'),
      sub: rule ? t(rule) : t('Sets, reps, rest, progression'),
      onClick: onProgressionSettings
    },
    mode === 'reps' &&
      !editing && {
        icon: 'plate',
        label: t('Plate loading'),
        sub: loadingSummary(loading),
        onClick: () => barWeightSheet(entry.id, cfg)
      },
    { icon: 'info', label: t('How to do it'), onClick: () => exerciseDetailSheet(ex) },
    routineUpdate && {
      icon: 'clipboard',
      label: t('Update routine'),
      sub: routineUpdate.sub,
      onClick: routineUpdate.run
    }
  ]
}

function orderItems({ props }: Block) {
  const { onPairPrev, onPairNext, onMoveUp, onMoveDown, canMoveUp, canMoveDown, busy } = props
  return [
    onPairPrev && { icon: 'link', label: t('Make superset with previous'), onClick: onPairPrev },
    onPairNext && { icon: 'link', label: t('Make superset with next'), onClick: onPairNext },
    onMoveUp && { icon: 'chevronUp', label: t('Move up'), onClick: onMoveUp, disabled: busy || !canMoveUp },
    onMoveDown && { icon: 'chevronDown', label: t('Move down'), onClick: onMoveDown, disabled: busy || !canMoveDown }
  ]
}

export function openExerciseMenu(b: Block, facts: MenuFacts) {
  const { ex, entry, props } = b
  const { onNoProg, onRemoveExercise } = props
  menuSheet({
    title: exerciseNameFor(ex),
    titleClass: exerciseNameClass(ex),
    sections: [
      { items: gymItems(b, facts) },
      {
        more: [
          { title: t('Exercise'), items: exerciseItems(b, facts) },
          { title: t('Order and supersets'), items: orderItems(b) },
          {
            title: t('This session'),
            items: [
              onNoProg && {
                icon: 'chartLineSlash',
                label: t('Don’t count for progression'),
                sub: t('This exercise, this session only'),
                on: entry.noProg === true,
                onClick: () => onNoProg(entry.noProg !== true)
              }
            ]
          }
        ]
      },
      {
        items: [
          onRemoveExercise && {
            icon: 'trash',
            label: t('Remove exercise'),
            onClick: onRemoveExercise,
            danger: true,
            disabled: props.busy
          }
        ]
      }
    ]
  })
}
