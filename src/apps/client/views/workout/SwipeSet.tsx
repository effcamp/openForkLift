// Swipe on sets (v1.3.11, Settings → Workout): a set swiped toward the start of the line is removed with an
// Undo, toward the end copied below itself.
import type { ReactNode } from 'react'
import { t } from '@forklift/core/i18n'
import { setSpanAt } from '@forklift/core/history'
import SwipeRow from '../../components/SwipeRow.tsx'
import Icon from '../../components/Icon.tsx'
import { useUI } from '../../store/useUI.ts'
import type { SetRow } from '@forklift/core/model'
import type { Block } from './block.ts'

const dismissHint = () => {
  if (useUI.getState().swipeHint) useUI.setState({ swipeHint: null })
}

/** Swipe is on, and the screen can do both things it does. */
const swipeOn = ({ controls, props }: Block) => !!(controls.swipeSets && props.onCopySetAt && props.onRemoveSetAt)

/** A set that swipes; with swipe off, the plain row. A timed per-side pair comes here once, as its L row,
 *  and stands for both rows. */
export function SwipeSet({ b, s, i, children }: { b: Block; s: SetRow; i: number; children: ReactNode }) {
  const { entry, entryIdx, names, props } = b
  const working = useUI(u => u.work)
  const restEnds = useUI(u => u.timer?.endsAt)
  const hint = useUI(u => (u.swipeHint?.idx === entryIdx ? u.swipeHint : null))
  const flash = useUI(u => (u.setFlash?.idx === entryIdx ? u.setFlash : null))
  if (!swipeOn(b)) return children
  const [from, count] = setSpanAt(entry.sets, i)
  const mine = (at: { i: number; id: number } | null) => (at && at.i >= from && at.i < from + count ? at.id : 0)
  // The row closes whenever its exercise's rows change, it is ticked, or a rest or hold starts: rows are
  // keyed by index, so an open one could otherwise end up showing another set.
  const closeKey = [
    entry.sets.length,
    s.done ? 1 : 0,
    count === 2 && entry.sets[from + 1]?.done ? 1 : 0,
    s.sides?.L?.done ? 1 : 0,
    s.sides?.R?.done ? 1 : 0,
    restEnds || 0,
    working?.endsAt || 0,
    b.S.active.cur
  ].join('|')
  return (
    <SwipeRow
      data-tour="swipe"
      canDelete={props.editing || entry.sets.length > count}
      deleteName={names.inSet(s, i, t('Delete'))}
      copyName={names.inSet(s, i, t('Copy set'))}
      onDelete={() => props.onRemoveSetAt?.(i)}
      onCopy={() => props.onCopySetAt?.(i)}
      onBlocked={() => useUI.getState().toast(t('Keep at least one set, champ'))}
      onStart={dismissHint}
      closeKey={closeKey}
      flash={mine(flash)}
      peek={mine(hint)}
    >
      {children}
    </SwipeRow>
  )
}

/** The one-time hint under the set that shows the swipe. */
export function SwipeHint({ b, i }: { b: Block; i: number }) {
  const here = useUI(u => u.swipeHint?.idx === b.entryIdx && u.swipeHint.i === i)
  if (!here || !swipeOn(b)) return null
  return (
    <div className="swhint">
      <button type="button" onClick={dismissHint}>
        <Icon name="swap" />
        <span>{t('Psst: swipe a set. Left deletes, right copies.')}</span>
        <Icon name="xmark" />
      </button>
    </div>
  )
}
