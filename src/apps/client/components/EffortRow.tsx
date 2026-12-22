// How hard the set just done was, in one tap (lib/rest-effort.ts): above the rest's clock, and on the sheet after the
// workout's last set, which has no rest. Leaving it alone changes nothing; the lit number tapped again takes it back.
import type { CSSProperties } from 'react'
import { EFFORT } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { rateSet } from '../lib/live-effort.ts'
import { effortChoices, type SetRef } from '../lib/rest-effort.ts'
import { useStore } from '../store/useStore.ts'

export function EffortRow({ set }: { set: SetRef }) {
  const S = useStore(s => s.S)
  const ask = effortChoices(S, set)
  if (!ask) return null
  const rate = (rir: number | null) => useStore.getState().update(s => rateSet(s, set, rir), true)
  return (
    <fieldset className="effrow" aria-label={t('How hard was that set?')}>
      <span className="effrow-l">{EFFORT[ask.kind].hd}</span>
      {ask.choices.map(c => (
        <button
          key={c.rir}
          type="button"
          className={c.on ? 'on' : undefined}
          style={{ '--bc': c.color } as CSSProperties}
          aria-pressed={c.on}
          onClick={() => rate(c.on ? null : c.rir)}
        >
          {c.label}
        </button>
      ))}
    </fieldset>
  )
}
