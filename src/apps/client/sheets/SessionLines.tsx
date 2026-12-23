// The exercises of a workout before you say yes to it, on the sheets that change one for today (ShortWorkout.tsx,
// EasyWorkout.tsx): what is left of each, and a button that takes it out or puts it back.
import { hasOpenSets, isSkipped } from '@forklift/core/cut-sets'
import { viewEntry } from '@forklift/core/ex-unit'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { setLabel } from '@forklift/core/history'
import { exerciseNameClass, exerciseNameFor, t } from '@forklift/core/i18n'
import type { Entry, SetRow, State } from '@forklift/core/model'
import { shortAim } from '@forklift/core/short-session'
import { speedUnitOf } from '@forklift/core/speed'
import { isWarmupRow } from '@forklift/core/workout-model'
import Icon from '../components/Icon.tsx'
import { useStore } from '../store/useStore.ts'

/** "2 × 60 kg × 8", or each set by itself where they differ. `entry` is in the unit it is shown in (viewEntry). */
export function rowsText(st: State, entry: Entry, rows: readonly SetRow[]): string {
  const labels = [
    ...new Set(rows.map(s => setLabel(entry.id, { ...s, failure: false }, entry.target, speedUnitOf(st))))
  ]
  return (rows.length > 1 && labels.length === 1 ? `${rows.length} × ` : '') + labels.join(', ')
}

// What is left of an exercise: "60 kg × 8, stop with 1 or 2 left".
function leftLine(st: State, entry: Entry): string {
  if (isSkipped(entry)) return t('Left out')
  const shown = viewEntry(st, entry)
  const open = shown.sets.filter(s => !isWarmupRow(s) && !s.done)
  const line = rowsText(st, shown, open)
  const aim = open.length ? shortAim(st, entry) : null
  if (aim === 'top') return t('{0}, stop with 1 or 2 left', line)
  return aim === 'failure' ? t('{0}, to failure', line) : line
}

// The top set an easy session leaves to you (core/easy-session.ts).
function optionalText(st: State, entry: Entry): string {
  const shown = viewEntry(st, entry)
  return rowsText(st, shown, shown.optional?.sets ?? [])
}

export function SessionLines({
  entries,
  onOut
}: {
  entries: readonly Entry[]
  onOut: (i: number, out: boolean) => void
}) {
  const st = useStore(s => s.S)
  return (
    <div className="list" style={{ marginTop: 10 }}>
      {entries.map((e, i) => {
        // Done already, and nothing left of it to change.
        if (!isSkipped(e) && !hasOpenSets(e)) return null
        const ex = exOr(e.id)
        const out = isSkipped(e)
        const label = out ? t('Put {0} back', exerciseNameText(ex)) : t('Take {0} out', exerciseNameText(ex))
        return (
          <div key={e.id + ':' + i} className={'lrow' + (out ? ' short-out' : '')}>
            <span className="lrow-m">
              <span className={'lrow-t ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</span>
              <span className="lrow-s">{leftLine(st, e)}</span>
              {!out && e.optional && <span className="lrow-s">{t('Optional: {0}', optionalText(st, e))}</span>}
            </span>
            <button type="button" className="iconbtn" aria-label={label} title={label} onClick={() => onOut(i, !out)}>
              <Icon name={out ? 'plus' : 'xmark'} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
