// The pantry (docs/design/PANTRY.md): what is at home, snacks as much as ingredients. + logs it like any
// other row; nothing in here counts as eaten. Barcodes nobody knows yet come first, to be filled in;
// what is used up stays at the end, folded away, because its box is gone.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { fmtDate, todayISO } from '@forklift/core/format'
import { dayOf } from '@forklift/core/time'
import { listNames } from '../lib/food-name.ts'
import type { PantryRow } from '../lib/food-pantry.ts'
import { barcodePath } from '../lib/food-scan.ts'
import { useShownNames } from '../store/useFoodNames.ts'
import { pantry, usePantry } from '../store/usePantry.ts'
import { useUI } from '../store/useUI.ts'
import { foodPickerSheet } from '../sheets/FoodPickerSheet.tsx'
import EmptyState from './EmptyState.tsx'
import type { LogInto } from './FoodLog.ts'
import { FoodRow, Rows } from './FoodRows.tsx'
import { startPutAway } from './FoodScan.ts'
import Icon from './Icon.tsx'
import { putInPantry, removeFromPantry } from './PantryActions.tsx'
import { Button } from './ui.tsx'
import type { Food } from '@forklift/contract/food/types'

/** "3 Dec", with the year once it is another one. */
const dayText = (at: string) => {
  const day = dayOf(Date.parse(at))
  return fmtDate(day, null, day.slice(0, 4) !== todayISO().slice(0, 4))
}
const says = (e: unknown) => useUI.getState().toast((e as Error).message)

/** A barcode without a food: a tap looks it up again and offers to fill it in. */
function UnknownRow({ row, onOpen }: { row: PantryRow; onOpen: () => void }) {
  const code = row.barcode ?? ''
  const name = row.waiting ? t('Waiting to send') : t('Not known yet')
  const sub = row.waiting ? code : t('{0} · Tap to fill it in', code)
  const remove = () => {
    void pantry.forget({ barcode: code }).catch(says)
    useUI.getState().toast(t('Removed from the pantry'), {
      action: t('Undo'),
      onAction: () => void pantry.put({ barcode: code }).catch(says)
    })
  }
  return (
    <div className="food-row-quick">
      <button type="button" className="lrow tap food-entry" aria-label={name + ' ' + sub} onClick={onOpen}>
        <span className="lrow-m">
          <span className="lrow-t">{name}</span>
          <span className="lrow-s">{sub}</span>
        </span>
      </button>
      <button
        type="button"
        className="iconbtn food-row-x"
        aria-label={t('Remove {0} from the pantry', code)}
        onClick={remove}
      >
        <Icon name="xmark" />
      </button>
    </div>
  )
}

/** What there was, the last one used up first. Bought again, a tap on its button puts it back. */
function UsedUp({ rows, into, edit }: { rows: (PantryRow & { food: Food })[]; into: LogInto; edit: EditFood }) {
  const [open, setOpen] = useState(false)
  const names = listNames(
    rows.map(r => r.food),
    useShownNames()
  )
  return (
    <details className="pantry-used" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{t('Used up ({0})', rows.length)}</summary>
      {open && (
        <div className="sect-b">
          {rows.map(({ food, usedUpAt }, i) => (
            <FoodRow
              key={food.id}
              f={food}
              shown={names[i]}
              kind="search"
              into={into}
              note={usedUpAt ? t('Used up {0}', dayText(usedUpAt)) : undefined}
              act={{
                icon: 'jar',
                label: t('Put {0} back in the pantry', names[i]?.text ?? food.name),
                run: () => putInPantry(food)
              }}
              {...editOf(food, edit)}
              actions={{ onForget: () => removeFromPantry(food) }}
            />
          ))}
        </div>
      )}
    </details>
  )
}

type EditFood = (id: string) => void
/** A food of one's own can be changed from here too. */
const editOf = (f: Food, edit: EditFood) => (f.source === 'user' ? { edit } : {})

export default function FoodPantry({ into, tab, edit }: { into: LogInto; tab: boolean; edit: EditFood }) {
  const nav = useNavigate()
  const { unknown, home, used, known, error } = usePantry()
  const names = listNames(
    home.map(r => r.food),
    useShownNames()
  )
  const back = { date: tab ? null : into.date, meal: tab ? null : into.meal, to: 'pantry', tab: tab ? 'foods' : null }
  const go = (to: string) => void nav(to)
  const byName = () =>
    foodPickerSheet(putInPantry, '', {
      title: t('Add to pantry'),
      pantry: false,
      create: () => {
        const q = new URLSearchParams(Object.entries(back).flatMap(([k, v]) => (v ? [[k, v]] : [])))
        go('/food/foods/new?' + q.toString())
      }
    })
  const shown = unknown.length + home.length > 0
  return (
    <>
      <div className="pantry-ways">
        <Button variant="tinted" icon="barcode" onClick={() => void startPutAway(go, back)}>
          {t('Put away')}
        </Button>
        <Button variant="tinted" icon="plus" onClick={byName}>
          {t('Add by name')}
        </Button>
      </div>
      {unknown.length > 0 && (
        <div className="sect-b pantry-unknown">
          {unknown.map(r => (
            <UnknownRow key={r.barcode ?? r.id} row={r} onOpen={() => go(barcodePath(r.barcode, back))} />
          ))}
        </div>
      )}
      {(home.length > 0 || !shown) && (
        <Rows
          list={known || shown ? home : undefined}
          error={error}
          empty={
            <EmptyState
              icon="jar"
              title={used.length ? t('Nothing at home') : t('Your pantry is empty')}
              text={t(
                'Scan what you bought while you put it away, snacks too. It waits here to be logged, and counts for nothing until then.'
              )}
            />
          }
        >
          {({ food, waiting }, i) => (
            <FoodRow
              key={food.id}
              f={food}
              shown={names[i]}
              kind="search"
              into={into}
              note={waiting ? t('Waiting to send') : undefined}
              {...editOf(food, edit)}
              actions={{ onForget: () => removeFromPantry(food) }}
            />
          )}
        </Rows>
      )}
      {used.length > 0 && <UsedUp rows={used} into={into} edit={edit} />}
    </>
  )
}
