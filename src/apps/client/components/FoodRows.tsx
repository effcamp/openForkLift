// The rows of the food list (components/FoodList.tsx) and the pantry's (components/FoodPantry.tsx): one
// thing to log, which + logs at the portion it shows, and a tap opens.
import { useState, type ReactNode } from 'react'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { energyNum } from '../lib/food-labels.ts'
import { calledText } from '../lib/food-names.ts'
import type { Shown } from '../lib/food-name.ts'
import { useServings } from '../lib/food-queries.ts'
import { proteinPer100kcal } from '../lib/food-shortcuts.ts'
import { useFoodWeights } from '../store/useFoodWeights.ts'
import { foodToLog, logAgain, logSheet, portionKcal, portionText, type LogInto } from './FoodLog.ts'
import { ownFoodActions, type ItemActions } from './FoodLibraryMenu.tsx'
import Icon from './Icon.tsx'
import type { Food, NewEntry } from '@forklift/contract/food/types'

type Kind = NewEntry['sourceKind']
/** One thing to log. + logs `portion`, a tap on the rest opens it. */
export function LogRow({
  name,
  fold,
  sub,
  kcal,
  atLeast,
  portion,
  act,
  onOpen,
  onLog
}: {
  name: string
  /** cut off at two lines: a name that was given (lib/food-name.ts) */
  fold?: boolean
  sub: string
  kcal: number | null | undefined
  atLeast?: boolean
  portion: string
  /** what its button does instead of logging */
  act?: { icon: string; label: string } | undefined
  onOpen: () => void
  onLog: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const log = async () => {
    setBusy(true)
    await onLog()
    setBusy(false)
  }
  return (
    <div className="food-row-quick">
      <button type="button" className="lrow tap food-entry" onClick={onOpen}>
        <span className="lrow-m">
          <span className={'lrow-t' + (fold ? ' food-name' : '')}>{name}</span>
          <span className="lrow-s">{sub}</span>
        </span>
        <span className="lrow-v">{typeof kcal === 'number' ? (atLeast ? '≥ ' : '') + energyNum(kcal) : '–'}</span>
      </button>
      <button
        type="button"
        className="iconbtn food-again"
        disabled={busy}
        aria-label={act?.label ?? t('Log {0}, {1}', name, portion)}
        onClick={() => void log()}
      >
        <Icon name={act?.icon ?? 'plus'} />
      </button>
    </div>
  )
}

export function FoodRow({
  f,
  shown,
  kind,
  into,
  density,
  note,
  act,
  edit,
  actions
}: {
  f: Food
  /** its name in this list */
  shown: Shown | undefined
  kind: Kind
  into: LogInto
  density?: boolean
  /** opens the form of a food of one's own */
  edit?: (id: string) => void
  /** said first in its second line */
  note?: string | undefined
  /** what its button does instead of logging */
  act?: { icon: string; label: string; run: () => void }
  /** more for ⋯ in its sheet */
  actions?: ItemActions
}) {
  // the portion logged last time may be one of this person's own ("1 × small banana")
  useFoodWeights() // its portion and kcal go by them
  const whole = foodToLog(f, kind, useServings().data)
  const item = { ...whole, short: shown?.text ?? whole.short }
  const per = density ? proteinPer100kcal(f.nutrients) : null
  const portion = portionText(item)
  return (
    <LogRow
      name={item.short}
      fold={shown?.fold}
      sub={[
        note,
        calledText(f),
        f.times ? t('{0} times', fmtNum(f.times)) : null,
        f.brand,
        portion,
        per != null ? t('{0} g protein per 100 kcal', fmtNum(per)) : null
      ]
        .filter(Boolean)
        .join(' · ')}
      kcal={portionKcal(item)}
      portion={portion}
      onOpen={() => logSheet(item, into, { ...(edit && ownFoodActions(f, edit)), ...actions })}
      act={act}
      onLog={async () => (act ? act.run() : logAgain(item, into))}
    />
  )
}

/** Rows of one part, or that it is still loading, failed, or has nothing yet. */
export function Rows<T>({
  list,
  error,
  empty,
  children
}: {
  list: T[] | undefined
  error: { message: string } | null
  empty: ReactNode
  children: (x: T, i: number) => ReactNode
}) {
  if (list?.length) return <div className="sect-b">{list.map(children)}</div>
  if (list) return <>{empty}</>
  if (error) return <div className="muted small food-note">{error.message}</div>
  return <div className="muted food-loading">{t('Loading…')}</div>
}
