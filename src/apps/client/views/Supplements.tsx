// Supplements (nutrition's supplements page): the day's list, what is due with "Take" and what was
// taken with its time and "Undo"; below it only the supplements that list does not have, and the two
// weeks before the day behind "Taken earlier" (#455). + finds a product in
// the catalogue, in the NIH label database (DSLD) or from its label; a product opens with its
// label, "Take now", and its place in the stack: times of day, weekdays, servings per dose,
// whether it counts toward the day's totals. Saved on nutrition's server.
import { useEffect, useRef, useState, type ChangeEvent, type Dispatch, type SetStateAction } from 'react'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import {
  addToStack,
  getSupplement,
  removeFromStack,
  takeDose,
  untake,
  updateInStack,
  useIntakes,
  useStack
} from '../lib/supplement-data.ts'
import { t } from '@forklift/core/i18n'
import { DAYN, DAYS, fmtClockTime, fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { dayFrom } from '../lib/food-day.ts'
import {
  HISTORY_DAYS,
  WEEK,
  addsToTotals,
  dueDoses,
  extraIntakes,
  intakeOf,
  lineMeaning,
  nextTake,
  nextTime,
  scheduleFrom,
  toggleDay,
  type Dose
} from '../lib/supplements.ts'
import { LABEL_NUTRIENTS, categoryLabel, formLabel, nutrientLabel, servingUnitLabel } from '../lib/supplement-labels.ts'
import { ALONE } from '../lib/food-queries.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import { useSave } from '../lib/use-save.ts'
import { useSettled } from '../lib/use-settled.ts'
import {
  DOUBLE_TAP_MS,
  TakeButton,
  addsText,
  takenTime,
  doseText,
  takeWithToast
} from '../components/FoodSupplements.tsx'
import { startLabel } from '../components/FoodScan.ts'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button, SearchField, Stepper, Switch, TextField } from '../components/ui.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import type { Intake, StackItem, StackSchedule, Supplement, SupplementIngredient } from '@forklift/contract/food/types'
import { SNOOZE_CHOICES, snoozeLengths, type SnoozeMinutes } from '@forklift/core/food-reminders'
import { addDays } from '@forklift/core/time'
import './food.css'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)
const fail = (e: unknown) => toast((e as Error).message)

/** One line of the label, with what its amount means for the day's totals. */
function IngredientLine({ i }: { i: SupplementIngredient }) {
  const m = lineMeaning(i)
  const unitOf = (code: string) => LABEL_NUTRIENTS.find(n => n[0] === code)?.[1] ?? ''
  let note: string
  if (m === 'declared') note = t('As on the label')
  else if (m === 'calculated') note = t('Calculated from its chemical form')
  else if (m === 'compound-known')
    note = t(
      'About {0} {1} of {2}, as the element',
      fmtNum(i.elementalAmount),
      unitOf(i.nutrientCode!),
      nutrientLabel(i.nutrientCode!)
    )
  else if (m === 'compound-unknown') note = t('Weight of a chemical form; the amount of the nutrient is not known')
  else note = t('Not counted in the totals')
  return (
    <div className="lrow food-label-line">
      <span className="lrow-m">
        <span className="lrow-t">{i.name}</span>
        {i.form && <span className="lrow-s">{i.form}</span>}
        <span className={'lrow-s' + (m === 'compound-unknown' ? ' food-warn' : '')}>{note}</span>
      </span>
      <span className="lrow-v">{i.amount != null && i.unit ? `${fmtNum(i.amount)} ${i.unit}` : '–'}</span>
    </div>
  )
}

function Label({ s }: { s: Supplement }) {
  return (
    <>
      <div className="muted small food-note">
        {t('Per serving: {0}', `${fmtNum(s.servingQuantity)} ${servingUnitLabel(s.servingUnit, s.servingQuantity)}`)}
        {s.servingWeightG && s.servingUnit !== 'g' ? ` (${fmtNum(s.servingWeightG)} g)` : ''}
      </div>
      {s.ingredients.length > 0 && (
        <div className="sect-b">
          {s.ingredients.map((i, n) => (
            <IngredientLine key={n} i={i} />
          ))}
        </div>
      )}
      {!addsToTotals(s) && (
        <p className="muted small food-note">
          {s.source === 'user'
            ? t(
                'Nothing on this label counts in the totals. If the product has protein or calories, fill them in with Edit product.'
              )
            : t('Nothing on this label counts in the totals.')}
        </p>
      )}
      <p className="muted small food-note">
        {s.attribution}
        {s.license ? ` · ${t('Licence')}: ${s.license}` : ''}
        {s.sourceUrl && (
          <>
            {' '}
            ·{' '}
            <a href={s.sourceUrl} target="_blank" rel="noreferrer noopener">
              {t('Source')}
            </a>
          </>
        )}
      </p>
      <p className="muted small food-note">{t('Label information, not advice.')}</p>
    </>
  )
}

interface ProductProps {
  supplement: Supplement
  item: StackItem | null
  date: string
  manage: boolean
  onEditOwn: (id: string) => void
  close: () => void
}

// When it is taken: the times of day, and once there is a time, on which days and for how long its
// reminder can be snoozed.
function ScheduleFields({
  times,
  setTimes,
  days,
  setDays,
  snooze,
  setSnooze
}: {
  times: string[]
  setTimes: Dispatch<SetStateAction<string[]>>
  days: number[]
  setDays: Dispatch<SetStateAction<number[]>>
  snooze: SnoozeMinutes[]
  setSnooze: Dispatch<SetStateAction<SnoozeMinutes[]>>
}) {
  return (
    <>
      <div className="muted small food-amount-h">{t('Times')}</div>
      {/* each time is changed where it stands: what shows is what Save keeps (#362) */}
      {times.map((tm, n) => (
        <div key={n} className="food-portion food-time">
          <TextField
            type="time"
            value={tm}
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              const v = e.target.value
              setTimes(x => x.map((y, i) => (i === n ? v : y)))
            }}
            aria-label={t('Time')}
          />
          <button
            type="button"
            className="iconbtn"
            aria-label={t('Remove {0}', fmtClockTime(tm))}
            onClick={() => setTimes(x => x.filter((_, i) => i !== n))}
          >
            <Icon name="xmark" />
          </button>
        </div>
      ))}
      {!times.length && <p className="muted small food-note">{t('No set time: take it when you like.')}</p>}
      <Button size="sm" icon="plus" onClick={() => setTimes(x => [...x, nextTime(x)])}>
        {t('Add time')}
      </Button>
      {times.length > 0 && (
        <>
          <div className="muted small food-amount-h">{t('Days')}</div>
          <div className="chips food-chips">
            <button
              type="button"
              className={'chip nocap' + (days.length === 0 ? ' on' : '')}
              aria-pressed={days.length === 0}
              onClick={() => setDays([])}
            >
              {t('Every day')}
            </button>
            {WEEK.map(d => (
              <button
                key={d}
                type="button"
                className={'chip nocap' + (days.includes(d) ? ' on' : '')}
                aria-pressed={days.includes(d)}
                aria-label={t(DAYN[d])}
                onClick={() => setDays(x => toggleDay(x, d))}
              >
                {t(DAYS[d])}
              </button>
            ))}
          </div>
          <div className="muted small food-amount-h">{t('Snooze its reminder for')}</div>
          <div className="chips food-chips">
            {SNOOZE_CHOICES.map(m => (
              <button
                key={m}
                type="button"
                className={'chip nocap' + (snooze.includes(m) ? ' on' : '')}
                aria-pressed={snooze.includes(m)}
                aria-label={t('Snooze {0} min', m)}
                onClick={() => setSnooze(x => SNOOZE_CHOICES.filter(c => (c === m ? !x.includes(c) : x.includes(c))))}
              >
                {t('{0} min', m)}
              </button>
            ))}
          </div>
          <p className="muted small food-note">
            {snooze.length > 1
              ? t('On the reminder, Snooze is the shortest of these and More has the others.')
              : snooze.length === 1
                ? t('The reminder on your phone has a Snooze button for this.')
                : t('No snooze: the reminder on your phone rings once.')}
          </p>
        </>
      )}
    </>
  )
}

type StackChange = Omit<Parameters<typeof addToStack>[0], 'supplementId'>

/** What a product's sheet saves, one at a time; it closes once that is done. */
function useProductSaves({
  s,
  item,
  date,
  close
}: {
  s: Supplement
  item: StackItem | null
  date: string
  close: () => void
}) {
  const running = useRef(false)
  const taking = useSave(
    {
      mutationFn: ({ servings: n, countsTowardTotals }: { servings: number; countsTowardTotals: boolean }) => {
        // counts as the next scheduled dose of the day that is still open
        const time = item ? nextTake(item).scheduledTime : null
        return takeWithToast(() => takeDose({ supplementId: s.id, countsTowardTotals }, date, time, n))
      },
      onSuccess: taken => {
        if (taken) close()
      }
    },
    running
  )
  const saving = useSave(
    {
      mutationFn: (change: StackChange) =>
        item ? updateInStack({ ...change, id: item.id }) : addToStack({ ...change, supplementId: s.id }),
      onSuccess: () => {
        toast(item ? t('Saved') : t('Added to your supplements'))
        close()
      },
      onError: fail
    },
    running
  )
  const removing = useSave(
    {
      mutationFn: (i: StackItem) => removeFromStack(i.id),
      onSuccess: (_, i) => {
        toast(t('{0} left your supplements', s.name), {
          action: t('Undo'),
          onAction: () => {
            addToStack({
              supplementId: s.id,
              schedule: i.schedule,
              snooze: snoozeLengths(i.snooze),
              countsTowardTotals: i.countsTowardTotals,
              favourite: i.favourite,
              ...(i.addedOn ? { addedOn: i.addedOn } : {})
            }).catch(fail)
          }
        })
        close()
      },
      onError: fail
    },
    running
  )
  return {
    take: taking.save,
    save: saving.save,
    remove: removing.save,
    busy: taking.busy || saving.busy || removing.busy
  }
}

/** A product: take it now, its label, and its place in the stack. */
function ProductSheet({ supplement: s, item, date, manage, onEditOwn, close }: ProductProps) {
  const [servings, setServings] = useState(item?.schedule?.servings ?? 1)
  const [times, setTimes] = useState<string[]>(item?.schedule?.times ?? [])
  const [days, setDays] = useState<number[]>(item?.schedule?.days ?? [])
  const [snooze, setSnooze] = useState(() => snoozeLengths(item?.snooze))
  const [counts, setCounts] = useState(item?.countsTowardTotals ?? true)
  const [fav, setFav] = useState(item?.favourite ?? false)

  const { take, save, remove, busy } = useProductSaves({ s, item, date, close })

  return (
    <div className="food-supp">
      <h3>{s.name}</h3>
      <div className="muted small">
        {[s.brand, categoryLabel(s.category), formLabel(s.form)].filter(Boolean).join(' · ')}
      </div>

      <div className="food-supp-take">
        <div className="lrow-m">
          <span>{t('Servings per dose')}</span>
          <span className="muted small">{doseText(servings, s)}</span>
        </div>
        <Stepper
          value={servings}
          onChange={setServings}
          step={1}
          min={0.5}
          max={50}
          ariaLabel={t('Servings per dose')}
        />
      </div>
      <Button
        variant="primary"
        icon="check"
        onClick={() => take({ servings, countsTowardTotals: counts })}
        disabled={busy || !(servings > 0)}
      >
        {t('Take now')}
      </Button>

      <details className="food-fold" open={manage}>
        <summary>{t('Label')}</summary>
        <Label s={s} />
        {s.ownerId && s.source === 'user' && (
          <Button
            size="sm"
            variant="ghost"
            icon="pencil"
            onClick={() => {
              close()
              onEditOwn(s.id)
            }}
          >
            {t('Edit product')}
          </Button>
        )}
      </details>

      <details className="food-fold" open={manage}>
        <summary>{item ? t('Schedule') : t('Add to your supplements')}</summary>
        <ScheduleFields
          times={times}
          setTimes={setTimes}
          days={days}
          setDays={setDays}
          snooze={snooze}
          setSnooze={setSnooze}
        />
        <div className="lrow food-form-row">
          <span className="lrow-m">
            <span className="lrow-t">{t('Count in the day’s totals')}</span>
            <span className="lrow-s">{t('Turn off when you also log it as a food, so nothing counts twice.')}</span>
          </span>
          <Switch checked={counts} onChange={setCounts} aria-label={t('Count in the day’s totals')} />
        </div>
        <div className="lrow food-form-row">
          <span className="lrow-m">
            <span className="lrow-t">{t('Favourite')}</span>
          </span>
          <Switch checked={fav} onChange={setFav} aria-label={t('Favourite')} />
        </div>
        <div style={{ height: 8 }} />
        <Button
          variant="tinted"
          onClick={() =>
            save({
              schedule: scheduleFrom(times, days, servings),
              snooze,
              countsTowardTotals: counts,
              favourite: fav
            })
          }
          disabled={busy}
        >
          {item ? t('Save') : t('Add to your supplements')}
        </Button>
        {item && (
          <>
            <div style={{ height: 8 }} />
            <Button variant="ghost" icon="minus" onClick={() => remove(item)} disabled={busy}>
              {t('Remove from your supplements')}
            </Button>
          </>
        )}
      </details>
    </div>
  )
}

function FindSheet({
  onOpen,
  onOwn,
  onScan
}: {
  onOpen: (s: Supplement) => void
  onOwn: () => void
  onScan: (button: HTMLElement) => void
}) {
  const [q, setQ] = useState('')
  const dq = useSettled(q.trim(), 250)
  const { data: found } = useQuery(
    trpc.food.supplements.search.queryOptions({ q: dq }, { select: r => r.items, placeholderData: keepPreviousData })
  )
  // the NIH database goes online and has a limit: asked with the button, never as you type
  const dsld = useMutation({
    mutationFn: (words: string) => trpcClient.food.supplements.searchDsld.query({ q: words }, ALONE)
  })
  const importing = useMutation(
    trpc.food.supplements.importDsld.mutationOptions({
      trpc: ALONE,
      onSuccess: r => onOpen(r.supplement),
      onError: fail
    })
  )
  return (
    <div className="food-supp-find">
      <h3>{t('Find a supplement')}</h3>
      <SearchField
        value={q}
        autoFocus
        placeholder={t('Search supplements')}
        aria-label={t('Search supplements')}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          setQ(e.target.value)
          dsld.reset()
        }}
        onClear={() => {
          setQ('')
          dsld.reset()
        }}
      />
      <div style={{ height: 10 }} />
      {found && found.length > 0 && (
        <div className="sect-b">
          {found.map(s => (
            <button key={s.id} type="button" className="lrow tap food-entry" onClick={() => onOpen(s)}>
              <span className="lrow-m">
                <span className="lrow-t">{s.name}</span>
                <span className="lrow-s">
                  {[s.brand, categoryLabel(s.category), s.source === 'user' ? t('Yours') : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <Icon name="chevronRight" className="lrow-c" />
            </button>
          ))}
        </div>
      )}
      {found && !found.length && dq.length > 0 && (
        <div className="muted small food-note">{t('Nothing in the catalogue yet.')}</div>
      )}
      {dq.length >= 2 && (
        <>
          <div style={{ height: 10 }} />
          <Button icon="globe" onClick={() => dsld.mutate(dq)} disabled={dsld.isPending}>
            {dsld.isPending ? t('Loading…') : t('Search the NIH label database')}
          </Button>
        </>
      )}
      {dsld.error && <div className="muted small food-note">{dsld.error.message}</div>}
      {dsld.data && (
        <div className="sect-b food-online">
          {!dsld.data.items.length && <div className="lrow muted">{t('No labels found')}</div>}
          {dsld.data.items.map(d => (
            <div key={d.id} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t">{d.name}</span>
                <span className="lrow-s">
                  {d.brand}
                  {d.offMarket ? ` · ${t('no longer sold')}` : ''}
                </span>
              </span>
              <Button size="xs" variant="tinted" onClick={() => importing.mutate({ labelId: d.id })}>
                {t('Import')}
              </Button>
            </div>
          ))}
        </div>
      )}
      <div style={{ height: 12 }} />
      <Button variant="tinted" icon="camera" onClick={e => onScan(e.currentTarget)}>
        {t('Scan its label')}
      </Button>
      <Button variant="ghost" icon="pencil" onClick={onOwn}>
        {t('Enter one from its label')}
      </Button>
    </div>
  )
}

/** Takes back a dose, and offers to take it again. */
async function takeBack(h: Intake) {
  try {
    await untake(h)
    toast(t('Deleted'), {
      action: t('Undo'),
      onAction: () => {
        if (!h.supplementId) return
        takeDose(
          { supplementId: h.supplementId, countsTowardTotals: h.countsTowardTotals },
          h.date,
          h.scheduledTime,
          h.servings
        ).catch(fail)
      }
    })
  } catch (e) {
    fail(e)
  }
}

/** What was taken in the two weeks before the day, asked for once it is opened. */
function Earlier({ date }: { date: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="food-fold" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{t('Taken earlier')}</summary>
      {open && <History date={date} />}
    </details>
  )
}

function History({ date }: { date: string }) {
  const from = addDays(date, -HISTORY_DAYS)
  const to = addDays(date, -1)
  const { data: list, error } = useQuery(trpc.food.intakes.list.queryOptions({ from, to }, { select: r => r.items }))
  return (
    <>
      <div className="muted small food-note">
        {list ? t('{0} to {1}', fmtDate(from), fmtDate(to)) : error ? error.message : t('Loading…')}
      </div>
      {list && !list.length && <div className="muted small food-note">{t('Nothing taken in these two weeks.')}</div>}
      {list && list.length > 0 && (
        <div className="sect-b">
          {list.map(h => (
            <div key={h.id} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t">{h.snapshot.name}</span>
                <span className="lrow-s">
                  {[`${fmtDate(h.date)} ${takenTime(h)}`, doseText(h.servings, h.snapshot), addsText(h)]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <button type="button" className="iconbtn" aria-label={t('Delete')} onClick={() => takeBack(h)}>
                <Icon name="trash" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/**
 * What the lists show, still while a double tap lasts: a dose taken or taken back changes its button and
 * moves rows, and the second tap would land on the other button, or on another supplement's. `hold`
 * answers when they move again: until then a button that was tapped is not to be used.
 */
function useStill<T>(now: T): [T, () => Promise<void>] {
  const [held, setHeld] = useState<{ value: T } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const waiting = useRef<(() => void)[]>([])
  const hold = () => {
    setHeld(h => h ?? { value: now })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setHeld(null)
      for (const go of waiting.current.splice(0)) go()
    }, DOUBLE_TAP_MS)
    return new Promise<void>(r => waiting.current.push(r))
  }
  return [held ? held.value : now, hold]
}

function UndoButton({ intake, hold }: { intake: Intake; hold: () => Promise<void> }) {
  const { save, busy } = useSave({ mutationFn: () => Promise.all([takeBack(intake), hold()]) })
  return (
    <Button size="xs" disabled={busy} onClick={() => save()}>
      {t('Undo')}
    </Button>
  )
}

/** One line of the day: a dose that is due, taken or not, or one taken without a time. */
function DayRow({
  dose,
  intake,
  date,
  hold,
  onOpen
}: {
  dose?: Dose
  intake?: Intake
  date: string
  hold: () => Promise<void>
  onOpen?: () => void
}) {
  const product = dose?.item.supplement ?? intake?.snapshot
  if (!product) return null
  const servings = intake?.servings ?? dose?.servings ?? 1
  const text = (
    <>
      <span className="lrow-t">{product.name}</span>
      <span className="lrow-s">
        {[fmtClockTime(dose?.time ?? intake?.scheduledTime), doseText(servings, product)].filter(Boolean).join(' · ')}
      </span>
      {(intake ?? dose?.taken) && (
        <span className="food-taken">
          <Icon name="check" />
          {intake ? t('Taken {0}', takenTime(intake)) : t('Dose taken')}
        </span>
      )}
    </>
  )
  return (
    <div className="lrow food-dose">
      {onOpen ? (
        <button type="button" className="lrow-m tap food-entry" onClick={onOpen}>
          {text}
        </button>
      ) : (
        <span className="lrow-m">{text}</span>
      )}
      {intake ? (
        <UndoButton intake={intake} hold={hold} />
      ) : (
        dose &&
        !dose.taken && <TakeButton take={() => takeDose(dose.item, date, dose.time, dose.servings)} hold={hold} />
      )}
    </div>
  )
}

/** "Mon, Thu 7:30 AM": why it is not among the day's doses. */
const scheduleText = (s: StackSchedule | null): string | null =>
  s &&
  [
    WEEK.filter(d => s.days.includes(d))
      .map(d => t(DAYS[d]))
      .join(', '),
    s.times.map(fmtClockTime).join(', ')
  ]
    .filter(Boolean)
    .join(' ')

interface ListProps {
  items: StackItem[]
  /** what was taken on the day */
  taken: Intake[]
  date: string
  /** keeps both lists as they are for a moment (useStill) */
  hold: () => Promise<void>
  onOpen: (i: StackItem) => void
}

/** What the day's list shows: the doses due, then what was taken without one, and whose they are. */
function dayOf(items: StackItem[], taken: Intake[]) {
  const due = dueDoses(items)
  const extra = extraIntakes(taken, due)
  return { due, extra, listed: new Set([...due.map(d => d.item.supplementId), ...extra.map(i => i.supplementId)]) }
}

function DayList({ items, taken, date, hold, onOpen }: ListProps) {
  const { due, extra } = dayOf(items, taken)
  if (!due.length && !extra.length) return null
  const title = date === todayISO() ? t('Today') : t('This day')
  return (
    <section className="sect food-meal" aria-label={title}>
      <div className="food-meal-h">
        <h2 className="sect-t">{title}</h2>
      </div>
      <div className="sect-b">
        {due.map(d => (
          <DayRow
            key={d.item.id + d.time}
            dose={d}
            intake={intakeOf(d, taken)}
            date={date}
            hold={hold}
            onOpen={() => onOpen(d.item)}
          />
        ))}
        {extra.map(i => {
          const item = items.find(x => x.supplementId === i.supplementId)
          return <DayRow key={i.id} intake={i} date={date} hold={hold} onOpen={item && (() => onOpen(item))} />
        })}
      </div>
    </section>
  )
}

/** How many of the supplements that are not on the day's list show before "Show all". */
const OTHERS_SHOWN = 5

/** The supplements that are not on the day's list: without a time, for other days, or paused. */
function Others({ items, taken, date, hold, onOpen }: ListProps) {
  const [all, setAll] = useState(false)
  const { listed } = dayOf(items, taken)
  const others = items.filter(i => !listed.has(i.supplementId))
  if (!others.length) return null
  const title = listed.size > 0 ? t('Other supplements') : t('Your supplements')
  return (
    <section className="sect food-meal" aria-label={title}>
      <div className="food-meal-h">
        <h2 className="sect-t">{title}</h2>
      </div>
      <div className="sect-b">
        {(all ? others : others.slice(0, OTHERS_SHOWN)).map(i => (
          <div key={i.id} className="lrow food-lib-row">
            <button type="button" className="lrow-m tap food-entry" onClick={() => onOpen(i)}>
              <span className="lrow-t food-supp-name">
                {i.favourite && <Icon name="starFill" className="food-star on" />}
                <span>{i.supplement.name}</span>
              </span>
              <span className="lrow-s">
                {[
                  i.supplement.brand,
                  categoryLabel(i.supplement.category),
                  scheduleText(i.schedule),
                  i.active ? null : t('Paused')
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </button>
            <TakeButton take={() => takeDose(i, date, null, nextTake(i).servings)} hold={hold} />
          </div>
        ))}
        {!all && others.length > OTHERS_SHOWN && (
          <button type="button" className="lrow tap food-more" onClick={() => setAll(true)}>
            <span className="lrow-t">{t('Show all {0}', fmtNum(others.length))}</span>
          </button>
        )}
      </div>
    </section>
  )
}

export default function Supplements() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const stack = useStack(date)
  const intakes = useIntakes(date)
  const [{ items, taken }, hold] = useStill({ items: stack.data, taken: intakes.data })
  const productParam = params.get('product')
  const back = date === today ? '/food' : `/food?date=${date}`
  const here = `/food/supplements${date === today ? '' : `?date=${date}`}`
  const ownPath = `/food/supplements/new?back=${encodeURIComponent(here)}`
  const editOwn = (id: string) => nav(`/food/supplements/${id}?back=${encodeURIComponent(here)}`)

  const openProduct = (supplement: Supplement, item: StackItem | null, manage = true) =>
    useUI
      .getState()
      .openSheet((close: () => void) => (
        <ProductSheet
          supplement={supplement}
          item={item}
          date={date}
          manage={manage}
          onEditOwn={editOwn}
          close={close}
        />
      ))
  const openItem = (i: StackItem) => openProduct(i.supplement, i)
  const find = () =>
    useUI.getState().openSheet((close: () => void) => (
      <FindSheet
        onOpen={s => {
          close()
          openProduct(
            s,
            queryClient
              .getQueryData(trpc.food.stack.list.queryKey({ date }))
              ?.items.find(i => i.supplementId === s.id) ?? null
          )
        }}
        onOwn={() => {
          close()
          void nav(ownPath)
        }}
        onScan={button =>
          startLabel(
            button,
            to => {
              close()
              void nav(to)
            },
            ownPath
          )
        }
      />
    ))

  // a product just saved from its label opens here (?product=)
  useEffect(() => {
    if (!productParam || !items) return
    let live = true
    getSupplement(productParam).then(
      s => {
        if (live) {
          nav(here, { replace: true })
          openProduct(s, items.find(i => i.supplementId === s.id) ?? null)
        }
      },
      () => {}
    )
    return () => {
      live = false
    }
  }, [productParam, !!items])

  // never one without the other: a supplement that was taken would show as still to take
  const ready = items && taken
  const error = stack.error ?? intakes.error
  const again = () => void Promise.all([stack.refetch(), intakes.refetch()])

  return (
    <div className="narrow food">
      <PageHeader back={back} from={t('Food')} title={t('Supplements')} sub={date !== today && fmtDate(date, true)}>
        <button type="button" className="iconbtn" aria-label={t('Find a supplement')} onClick={find}>
          <Icon name="plus" />
        </button>
      </PageHeader>

      {error && !ready && <LoadError error={error} retry={again} />}
      {!ready && (stack.isFetching || intakes.isFetching) && <div className="muted food-loading">{t('Loading…')}</div>}

      {ready && <DayList items={items} taken={taken} date={date} hold={hold} onOpen={openItem} />}
      {ready && !items.length && (
        <EmptyState
          icon="pill"
          title={t('No supplements yet')}
          text={t('Find a product in the catalogue or the NIH label database, or enter yours from its label.')}
        >
          <Button size="sm" variant="tinted" icon="plus" onClick={find}>
            {t('Find a supplement')}
          </Button>
        </EmptyState>
      )}
      {ready && <Others items={items} taken={taken} date={date} hold={hold} onOpen={openItem} />}
      {ready && <Earlier date={date} />}
    </div>
  )
}
