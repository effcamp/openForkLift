import { useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import type { Entry } from '@forklift/core/model'
import Icon from './Icon.tsx'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { type ChipState, exerciseChips } from '../lib/exercise-chips.ts'
import { revealChip } from '../lib/use-sheet-keyboard.ts'
import { t } from '@forklift/core/i18n'

// The chip row at the top of a running workout (#323, the "coloured dots" of #163): one numbered
// chip per exercise, a superset as one chip, filled in as far as its work sets are ticked (the fill
// rises and falls with them), so the state reads without the colour too. The current one wears the accent ring. A tap jumps
// there; what "there" means is the view's call (onPick), since Cards, List and Focus each go to
// an exercise differently.
//
// The row has one fixed height whatever happens in it, so ticking a set or typing a weight never
// moves the page under your thumb, and it scrolls sideways on its own (the .chips strip rules in
// index.css), never the page.
// Functions, so each word is a literal t() call the string checks can see.
/** One chip: an exercise, or a superset's exercises (lib/exercise-chips.ts). */
export interface WorkoutChip {
  key: string
  unit: number[]
  n: number
  state: ChipState
  fill: number
  current: boolean
}

const STATE_WORD: Record<WorkoutChip['state'], () => string> = {
  done: () => t('Finished'),
  partial: () => t('Started'),
  todo: () => t('Not started yet'),
  skipped: () => t('Skipped')
}

export default function WorkoutChips({
  entries,
  cur,
  onPick
}: {
  entries: readonly Entry[]
  cur: number
  onPick: (chip: WorkoutChip) => void
}) {
  const strip = useRef<HTMLElement>(null)
  const chips = exerciseChips(entries, cur) as WorkoutChip[]
  const curKey = chips.find(c => c.current)?.key
  // Keep the current chip in view along the strip, as the filter strips do (useRevealActiveChip):
  // after a tap, a swipe to the next card, or the marker moving on. Only the strip scrolls.
  useEffect(() => {
    const el = strip.current
    const chip = el?.querySelector('[aria-current]')
    if (chip) revealChip(el, chip)
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs when the current chip or the row changes
  }, [curKey, chips.length])
  if (!chips.length) return null
  return (
    <nav ref={strip} className="chips wchips" aria-label={t('Exercises in this workout')}>
      {chips.map(c => {
        const names = c.unit.map(idx => exerciseNameText(exOr(entries[idx]?.id ?? ''))).join(' + ')
        const label =
          c.unit.length > 1
            ? t('Superset {0}: {1} ({2})', c.n, names, STATE_WORD[c.state]())
            : t('Exercise {0}: {1} ({2})', c.n, names, STATE_WORD[c.state]())
        return (
          <button
            key={c.key}
            type="button"
            className={'wchip ' + c.state + (c.current ? ' cur' : '')}
            data-unit-key={c.key}
            aria-current={c.current ? 'step' : undefined}
            aria-label={label}
            title={names}
            style={{ '--f': c.fill } as CSSProperties}
            onClick={() => onPick(c)}
          >
            <span>{c.n}</span>
            {c.unit.length > 1 && <Icon name="link" />}
          </button>
        )
      })}
    </nav>
  )
}
