import { Fragment } from 'react'
import { t } from '@forklift/core/i18n'
import { setLabel } from '@forklift/core/history'
import { fmtDate, fmtDaysAgo, todayISO } from '@forklift/core/format'
import { speedUnitOf } from '@forklift/core/speed'
import { entryDbLoad } from '@forklift/core/dumbbells'
import { bestSetFor } from '../../lib/exercise-history.ts'
import Icon from '../../components/Icon.tsx'
import { useLiveStore } from './types.ts'
import type { SetRow } from '@forklift/core/model'
import type { Block } from './block.ts'
import type { Past } from './past.ts'

/** The session the rows are held against, with its sets as text. */
function referenceOf({ S, entry, mode }: Block, { H, last }: Past, best: boolean) {
  const found = best ? bestSetFor(H, entry.id, mode, entryDbLoad(entry)) : last
  if (!found) return null
  const sets: SetRow[] = 'set' in found ? [found.set] : (found as { sets: SetRow[] }).sets
  return {
    d: found.d,
    // How long ago reads at a glance (#363), counted from the session's own day, so a workout logged
    // into the past is not told its last time was "today".
    ago: fmtDaysAgo(found.d, S.active.d || todayISO()),
    sets: sets.map(s => setLabel(entry.id, s, found.target, speedUnitOf(S)))
  }
}

/**
 * What the rows are held against (#173): the last time in this routine (#216), or the best set of the
 * exercise ever logged, since after a bad day "last time" puts the bad day on the screen as the number to
 * beat. Tapping the line switches between the two, and the choice is the profile's (S.logRef), so every
 * exercise and the next session follow it.
 */
export function ReferenceLine({ b, past }: { b: Block; past: Past }) {
  const best = b.S.logRef === 'best'
  const ref = referenceOf(b, past, best)
  // An exercise logged before only in another mode (reps then, a hold today) has a last time but no best
  // set. The line stays and says so: gone, it would take the switch back to "Last time" with it.
  if (!ref && !(best && past.last)) return null
  const label = best ? t('Best set') : t('Last time')
  const text = ref
    ? `${label} (${ref.ago}, ${fmtDate(ref.d, true, true)}): ${ref.sets.join(', ')}`
    : t('Best set: nothing logged this way yet')
  const action = best ? t('Show last time instead') : t('Show your best set instead')
  const flip = () =>
    useLiveStore.getState().update(s => {
      s.logRef = best ? 'last' : 'best'
    })
  return (
    // The button's text is the reference, which says nothing about what a tap does; its name carries
    // both, the reference first as it reads on screen, then the switch.
    <button type="button" className="refline small dim" title={action} aria-label={`${text}. ${action}`} onClick={flip}>
      <span>
        {ref ? (
          <>
            {label} (
            <time dateTime={ref.d} title={fmtDate(ref.d, true, true)}>
              {ref.ago}
            </time>
            ):{' '}
            {ref.sets.map((l, i) => (
              <Fragment key={i}>
                {i ? ', ' : ''}
                {l}
              </Fragment>
            ))}
          </>
        ) : (
          text
        )}
      </span>
      <Icon name="history" />
    </button>
  )
}
