// The set number is the set's own menu: what you do to a set mid-workout comes first (failure, a drop or
// a burst on top, a copy); the phase, the tempo and the set's own rest are rarer and fold under More
// (v1.4.4). Remove stays last.
import type { CSSProperties } from 'react'
import { t } from '@forklift/core/i18n'
import { canBeWarmup, EFFORT, setLabel, setSpanAt, supersetUnits } from '@forklift/core/history'
import { fmtNum } from '@forklift/core/format'
import { speedUnitOf } from '@forklift/core/speed'
import { pyramidRestFor } from '@forklift/core/pyramid'
import { ownSetRest, restSecFor, warmupRestSecFor } from '@forklift/core/supersetFlow'
import { defaultRest } from '@forklift/core/rest-defaults'
import { setNoteOf } from '@forklift/core/set-notes'
import { SET_TAGS, setTagName, setTagOf } from '@forklift/core/set-tags'
import { isClusterSet, isDropSet, isFailureSet, isRestPauseSet, isWarmupRow } from '@forklift/core/workout-model'
import { effortPickerSheet, menuSheet, setNoteSheet } from '../../sheets.tsx'
import { durationSheet } from '../../components/DurationPicker.tsx'
import { tempoSheet } from '../../components/Tempo.tsx'
import { fmtRest, REST_MAX } from '../../lib/duration.ts'
import { normalizeTempo, tempoOf } from '../../lib/tempo.ts'
import { sideName } from './names.ts'
import type { SetRow } from '@forklift/core/model'
import type { Block } from './block.ts'

/** The set a menu is for. A timed per-side pair is one set, and `first` its first row. */
interface SetAt {
  s: SetRow
  i: number
  first: number
  warm: boolean
}

// What a set rests without a rest of its own, as the flow works it out (restSecFor, warmupRestSecFor).
function setRestDefault({ S, entry, entryIdx }: Block, i: number): number {
  const all = S.active.entries
  const unit = supersetUnits(all).find(u => u.includes(entryIdx)) ?? [entryIdx]
  const own = { idx: entryIdx, sec: pyramidRestFor(entry.target, entry.sets, i) }
  const work = restSecFor(all, unit, (id, cfg) => defaultRest(S, id, cfg), own)
  return warmupRestSecFor(entry, i, work, S.warmupRestSec)
}

function openSetRest(b: Block, first: number) {
  const own = ownSetRest(b.entry.sets[first])
  const fallback = setRestDefault(b, first)
  const save = b.edit.rest(first)
  const title = t('Rest after this set')
  const pickTime = () =>
    durationSheet({
      title,
      value: own != null && own > 0 ? own : fallback,
      max: REST_MAX,
      off: t('No timer'),
      onDone: sec => save(sec > 0 ? sec : 0)
    })
  menuSheet({
    title,
    items: [
      { icon: 'timer', label: t('Default ({0})', fmtRest(fallback)), on: own == null, onClick: () => save(null) },
      { icon: 'pause', label: t('No timer'), on: own === 0, onClick: () => save(0) },
      { icon: 'clock', label: t('Pick a time'), on: own != null && own > 0, onClick: pickTime }
    ]
  })
}

// The colour tags to pick from: each with its shape and name, the one on the set ticked.
function openTags(b: Block, first: number, title: string) {
  const now = setTagOf(b.entry.sets[first])?.id || null
  menuSheet({
    title: t('Colour tag'),
    subtitle: title,
    sections: [
      {
        items: [
          ...SET_TAGS.map(tag => ({
            lead: (
              <span className="settag big" style={{ '--tag': tag.color } as CSSProperties}>
                {tag.shape}
              </span>
            ),
            label: setTagName(tag.id),
            on: now === tag.id,
            onClick: () => b.edit.tag(first, tag.id)
          })),
          !!now && { icon: 'xmark', label: t('No tag'), onClick: () => b.edit.tag(first, null) }
        ]
      }
    ]
  })
}

/** How hard a cardio set felt: RPE only, whatever the profile logs, since reps in reserve mean nothing on
 *  a treadmill. Stored as `rpe` on the set, which the fatigue model reads (recovery.ts rirOf). */
export const openCardioEffort = ({ props }: Block, s: SetRow, i: number) =>
  effortPickerSheet('rpe', s.rpe ?? null, (v: number | null) => props.onField(i, 'rpe', v), { cardio: true })

function effortItems(b: Block, { s, i, warm }: SetAt) {
  if (warm) return []
  if (b.mode === 'cardio')
    return [
      {
        icon: 'gauge',
        label: t('How hard it felt'),
        sub: s.rpe != null ? t(EFFORT.rpe.hd) + ' ' + fmtNum(s.rpe) : t('Not rated yet'),
        onClick: () => openCardioEffort(b, s, i)
      }
    ]
  // Taken to failure counts as RIR 0 wherever effort is read, unless a rating was logged on the set.
  return [
    {
      icon: 'gauge',
      label: t('Taken to failure'),
      sub: t('Nothing left in the tank'),
      on: isFailureSet(s),
      onClick: () => b.edit.failure(i)
    }
  ]
}

function extraItems({ mode, edit }: Block, { s, i, warm }: SetAt) {
  if (warm || mode !== 'reps') return []
  const addBurst = () => edit.addBurst(i)
  return [
    !isRestPauseSet(s) && { icon: 'arrowDown', label: t('Drop set'), sub: t('+ Drop'), onClick: () => edit.addDrop(i) },
    !isDropSet(s) &&
      (isClusterSet(s)
        ? { icon: 'bolt', label: t('One more mini-set'), sub: t('+ Mini-set'), onClick: addBurst }
        : { icon: 'bolt', label: t('Rest-pause burst'), sub: t('+ Burst'), onClick: addBurst })
  ]
}

// A warm-up logged as a work set (or the other way round) changes phase here. Reps sets only, the kind a
// warm-up is added as; one work set always stays. A per-side set keeps its two sides either way (#575).
function phaseItem({ mode, entry, edit }: Block, { s, i, warm }: SetAt) {
  if (mode !== 'reps') return null
  if (warm) return { icon: 'dumbbell', label: t('Count it as a working set'), onClick: () => edit.phase(i, false) }
  const another = entry.sets.some((x, j) => j !== i && !isWarmupRow(x))
  if (!another || !canBeWarmup(s)) return null
  return { icon: 'sunrise', label: t('Make it a warm-up set'), onClick: () => edit.phase(i, true) }
}

// Just this set's tempo, this session (#572): a slow first set, a paused one at the end.
function tempoItem({ mode, entry, edit }: Block, { first, warm }: SetAt) {
  if (warm || mode !== 'reps') return null
  const now = tempoOf(entry.target, entry.sets[first])
  const usual = normalizeTempo(entry.target?.tempo)
  return {
    icon: 'stopwatch',
    label: t('Tempo'),
    sub: now || t('None'),
    onClick: () =>
      tempoSheet({
        title: t('Tempo for this set'),
        value: now,
        clearLabel: usual ? t('Like the exercise ({0})', usual) : t('No tempo'),
        onDone: v => edit.tempo(first, v)
      })
  }
}

// Just this set's rest, this session (#609): a long one before the top set, none after a light one.
function restItem(b: Block, { i, first }: SetAt) {
  if (b.props.editing) return null
  const own = ownSetRest(b.entry.sets[first])
  const text =
    own == null ? t('Default ({0})', fmtRest(setRestDefault(b, i))) : own === 0 ? t('No timer') : fmtRest(own)
  return { icon: 'timer', label: t('Rest after this set'), sub: text, onClick: () => openSetRest(b, first) }
}

export function openSetMenu(b: Block, s: SetRow, i: number) {
  const { entry, entryIdx, names, props } = b
  const [first, rows] = setSpanAt(entry.sets, i)
  const at: SetAt = { s, i, first, warm: isWarmupRow(s) }
  const { onCopySetAt, onRemoveSetAt, editing } = props
  const title = names.title(s, i)
  const half = at.warm ? null : sideName(s.side)
  const note = setNoteOf(entry.sets[first])
  const tag = setTagOf(entry.sets[first])
  // A colour of your own for this set (core/set-tags.ts): up with the first ones once the set has one,
  // under More until then, so the menu stays as it was for everyone who never uses it.
  const tagItem = {
    icon: 'palette',
    label: t('Colour tag'),
    sub: tag ? `${tag.shape} ${setTagName(tag.id)}` : t('Your own code for this set'),
    onClick: () => openTags(b, first, title)
  }
  menuSheet({
    title: half ? t('Set {0} ({1})', names.numberOf(i), half) : title,
    subtitle: setLabel(entry.id, s, entry.target, speedUnitOf(b.S)),
    sections: [
      {
        items: [
          ...effortItems(b, at),
          ...extraItems(b, at),
          onCopySetAt && { icon: 'copy', label: t('Copy this set'), onClick: () => onCopySetAt(i) },
          // A word about this one set (core/set-notes.ts), kept with the workout.
          {
            icon: 'note',
            label: note ? t('Edit note') : t('Note'),
            sub: note || t('A word about this set'),
            onClick: () => setNoteSheet(entryIdx, first, title)
          },
          tag && tagItem
        ]
      },
      { more: [{ items: [phaseItem(b, at), tempoItem(b, at), restItem(b, at), !tag && tagItem] }] },
      {
        items: [
          {
            icon: 'trash',
            label: t('Remove this set'),
            danger: true,
            disabled: !editing && entry.sets.length <= rows,
            onClick: () => onRemoveSetAt?.(i)
          }
        ]
      }
    ]
  })
}
