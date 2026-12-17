// The top of an exercise's card: its name with the note, search and ⋯ buttons, whether it counts for
// progression, the superset buttons and the tags.
import { t, exerciseNameClass, exerciseNameFor } from '@forklift/core/i18n'
import { guideReps, tempoOf } from '../../lib/tempo.ts'
import { isPerSide } from '@forklift/core/history'
import { exerciseNameText, fmtWeight } from '@forklift/core/format'
import { splitLabel } from '@forklift/core/gym-split'
import { MUSCLE_NAME } from '@forklift/core/muscles'
import { isSideSet, isWarmupRow } from '@forklift/core/workout-model'
import { exerciseNoteSheet } from '../../sheets.tsx'
import ExerciseSearch from '../../components/ExerciseSearch.tsx'
import Icon from '../../components/Icon.tsx'
import { TempoTag, tempoGuideSheet } from '../../components/Tempo.tsx'
import { Button } from '../../components/ui.tsx'
import { openExerciseMenu, type MenuFacts } from './exercise-menu.ts'
import { PlanLine } from './PlanLine.tsx'
import type { Block } from './block.ts'

export function ExerciseTitle({ b, facts }: { b: Block; facts: MenuFacts }) {
  const { ex, entry, entryIdx, names, props } = b
  return (
    <div className="row between exhd" style={{ marginBottom: 8 }}>
      <div
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: props.compact ? 'var(--fs-body)' : 'var(--fs-title3)',
          fontWeight: 600,
          letterSpacing: '-.02em',
          lineHeight: 1.2
        }}
        className={exerciseNameClass(ex)}
      >
        {exerciseNameFor(ex)}
      </div>
      <div className="row" style={{ gap: 6, flex: 'none' }}>
        {entry.note && (
          <button
            className="iconbtn"
            aria-label={names.inEx(t('Note'))}
            title={t('Note')}
            style={{ color: 'var(--acc-ink)' }}
            onClick={() => exerciseNoteSheet(entryIdx)}
          >
            <Icon name="note" />
          </button>
        )}
        <ExerciseSearch ex={ex} label={names.inEx(t('Search the web'))} />
        <button
          className="iconbtn"
          aria-label={names.inEx(t('More'))}
          title={t('More')}
          onClick={() => openExerciseMenu(b, facts)}
        >
          <Icon name="more" />
        </button>
      </div>
    </div>
  )
}

/** Kept out of progression: by hand for this session (the ⋯ menu, with its undo right here), or by a deload
 *  or rehab routine, which owns that choice and offers no undo. */
export function NotCounted({ b }: { b: Block }) {
  const { onNoProg } = b.props
  if (b.entry.noProg !== true) return null
  return (
    <div className="noprog">
      <Icon name="chartLineSlash" />
      <span>{t('Not counted for progression')}</span>
      {onNoProg && (
        <button type="button" className="chip" onClick={() => onNoProg(false)}>
          {t('Undo')}
        </button>
      )}
    </div>
  )
}

function PairButton({ b, label, onClick }: { b: Block; label: string; onClick: (() => void) | null | undefined }) {
  if (!onClick) return null
  return (
    <Button
      size="xs"
      variant="tinted"
      icon="link"
      title={label}
      aria-label={b.names.several ? b.names.inEx(label) : undefined}
      onClick={onClick}
    >
      {label}
    </Button>
  )
}

/** The superset buttons, for who has them on (Workout controls). */
export function PairButtons({ b }: { b: Block }) {
  const { compact, onPairPrev, onPairNext } = b.props
  if (!b.controls.pairButtons || compact || !(onPairPrev || onPairNext)) return null
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
      <PairButton b={b} label={t('Make superset with previous')} onClick={onPairPrev} />
      <PairButton b={b} label={t('Make superset with next')} onClick={onPairNext} />
    </div>
  )
}

// The tempo of the set up next (or of the last one, once all are done), and its guide (#572).
function NextTempo({ b }: { b: Block }) {
  const { entry, ex, mode, props } = b
  const open = entry.sets.findIndex(x => !x.done && !isWarmupRow(x))
  const at = open >= 0 ? open : entry.sets.length - 1
  const row = entry.sets[at]
  const tempo = mode === 'reps' && row ? tempoOf(entry.target, row) : null
  if (!tempo || !row) return null
  const openGuide = () =>
    tempoGuideSheet({
      tempo,
      reps: guideReps(row, entry.target),
      name: exerciseNameText(ex),
      onTick: !props.editing && !row.done && !isSideSet(row) ? () => props.onToggle(at) : null
    })
  return <TempoTag tempo={tempo} onClick={openGuide} />
}

/** The plan is the quiet first item of the tag row, so plan and pills share one wrapping line. */
export function ExerciseTags({ b, best }: { b: Block; best: number }) {
  const { S, ex, entry, cfg, mode } = b
  const cardio = mode === 'cardio'
  const muscle = ex.tg || ex.bp
  // An exercise kept per gym (#988): which gym (and brand) its numbers come from today.
  const gym = splitLabel(S, entry.id, S.active.gym?.name)
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8, alignItems: 'center' }}>
      <PlanLine b={b} />
      {cardio && (
        <span className="tag acc">
          <Icon name="figureRun" />
          {t('Cardio')}
        </span>
      )}
      {!cardio && isPerSide(cfg) && (
        <span className="tag acc nocap">
          <Icon name="sides" />
          {t('Per side')}
        </span>
      )}
      <NextTempo b={b} />
      {muscle && (
        <span className="tag">{t((MUSCLE_NAME as Record<string, string | undefined>)[ex.tg ?? ''] || muscle)}</span>
      )}
      {ex.eq && <span className="tag">{t(ex.eq)}</span>}
      {best > 0 && (
        <span className="tag nocap">
          {t('Best:')} {fmtWeight(best, S.unit ?? 'kg')}
        </span>
      )}
      {gym && (
        <span className="tag nocap">
          <Icon name="mapPin" />
          {gym}
        </span>
      )}
    </div>
  )
}
