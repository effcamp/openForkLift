// Supplements (nutrition's supplements page; root docs/WAVE3.md step 3, area 5): what is due on
// the day with "Take", the stack, and the last two weeks of what was taken. + finds a product in
// the catalogue, in the NIH label database (DSLD) or from its label; a product opens with its
// label, "Take now", and its place in the stack: times of day, weekdays, servings per dose,
// whether it counts toward the day's totals. Saved on nutrition's server (lib/supplement-api.ts).
import { useEffect, useState, type ChangeEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.js'
import { useSupplements, stackState } from '../store/useSupplements.ts'
import { t } from '../lib/i18n.js'
import { DAYN, DAYS, fmtDate, fmtNum } from '../lib/format.js'
import { dayFrom, shiftDay } from '../lib/food-day.ts'
import {
  HISTORY_DAYS,
  WEEK,
  addTime,
  dueDoses,
  lineMeaning,
  nextTake,
  scheduleFrom,
  toggleDay
} from '../lib/supplements.ts'
import { LABEL_NUTRIENTS, categoryLabel, formLabel, nutrientLabel, servingUnitLabel } from '../lib/supplement-labels.ts'
import * as api from '../lib/supplement-api.ts'
import { doseText, takeWithToast } from '../components/FoodSupplements.tsx'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button, SearchField, Stepper, Switch, TextField } from '../components/ui.tsx'
import type { DsldHit, Intake, StackItem, Supplement, SupplementIngredient } from '../types/food.ts'
import { foodToday } from '../lib/food-prefs.ts'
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
      fmtNum(i.elementalAmount!),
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

/** A product: take it now, its label, and its place in the stack. */
function ProductSheet({ supplement: s, item, date, manage, onEditOwn, close }: ProductProps) {
  const [servings, setServings] = useState(item?.schedule?.servings ?? 1)
  const [times, setTimes] = useState<string[]>(item?.schedule?.times ?? [])
  const [days, setDays] = useState<number[]>(item?.schedule?.days ?? [])
  const [newTime, setNewTime] = useState('08:00')
  const [counts, setCounts] = useState(item?.countsTowardTotals ?? true)
  const [fav, setFav] = useState(item?.favourite ?? false)
  const [busy, setBusy] = useState(false)
  const store = useSupplements.getState()

  const takeNow = async () => {
    setBusy(true)
    // counts as the next scheduled dose of the day that is still open
    const time = item ? nextTake(item).scheduledTime : null
    await takeWithToast(() => store.take({ supplementId: s.id, countsTowardTotals: counts }, date, time, servings))
    setBusy(false)
    close()
  }
  const save = async () => {
    setBusy(true)
    const change = { schedule: scheduleFrom(times, days, servings), countsTowardTotals: counts, favourite: fav }
    try {
      if (item) await api.updateStack(item.id, change)
      else await api.addToStack(s.id, change)
      await store.changed()
      toast(item ? t('Saved') : t('Added to your supplements'))
      close()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!item) return
    setBusy(true)
    try {
      await api.removeFromStack(item.id)
      await store.changed()
      toast(t('{0} left your supplements', s.name), {
        action: t('Undo'),
        onAction: () => {
          api
            .addToStack(s.id, {
              schedule: item.schedule,
              countsTowardTotals: item.countsTowardTotals,
              favourite: item.favourite
            })
            .then(() => useSupplements.getState().changed(), fail)
        }
      })
      close()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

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
      <Button variant="primary" icon="check" onClick={takeNow} disabled={busy || !(servings > 0)}>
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
        <div className="muted small food-amount-h">{t('Times')}</div>
        <div className="chips food-chips">
          {times.map(tm => (
            <button
              key={tm}
              type="button"
              className="chip nocap on"
              aria-label={t('Remove {0}', tm)}
              onClick={() => setTimes(x => x.filter(y => y !== tm))}
            >
              {tm} <Icon name="xmark" />
            </button>
          ))}
          {!times.length && <span className="muted small">{t('No set time: take it when you like.')}</span>}
        </div>
        <div className="food-portion">
          <TextField
            type="time"
            value={newTime}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setNewTime(e.target.value)}
            aria-label={t('Time')}
          />
          <Button size="sm" icon="plus" onClick={() => setTimes(x => addTime(x, newTime))}>
            {t('Add time')}
          </Button>
        </div>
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
                  aria-label={t(DAYN[d]!)}
                  onClick={() => setDays(x => toggleDay(x, d))}
                >
                  {t(DAYS[d]!)}
                </button>
              ))}
            </div>
          </>
        )}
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
        <Button variant="tinted" onClick={save} disabled={busy}>
          {item ? t('Save') : t('Add to your supplements')}
        </Button>
        {item && (
          <>
            <div style={{ height: 8 }} />
            <Button variant="ghost" icon="minus" onClick={remove} disabled={busy}>
              {t('Remove from your supplements')}
            </Button>
          </>
        )}
      </details>
    </div>
  )
}

function FindSheet({ onOpen, onOwn }: { onOpen: (s: Supplement) => void; onOwn: () => void }) {
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [found, setFound] = useState<Supplement[] | null>(null)
  const [dsld, setDsld] = useState<DsldHit[] | null>(null)
  const [dsldBusy, setDsldBusy] = useState(false)
  const [dsldErr, setDsldErr] = useState<string | null>(null)
  useEffect(() => {
    const id = setTimeout(() => setDq(q.trim()), 250)
    return () => clearTimeout(id)
  }, [q])
  useEffect(() => {
    let live = true
    api.searchSupplements(dq).then(
      r => {
        if (live) setFound(r)
      },
      () => {
        if (live) setFound([])
      }
    )
    return () => {
      live = false
    }
  }, [dq])
  const searchDsld = async () => {
    setDsldBusy(true)
    setDsldErr(null)
    try {
      setDsld(await api.searchDsld(dq))
    } catch (e) {
      setDsldErr((e as Error).message)
    } finally {
      setDsldBusy(false)
    }
  }
  const importLabel = async (id: string) => {
    try {
      onOpen(await api.importDsld(id))
    } catch (e) {
      fail(e)
    }
  }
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
          setDsld(null)
        }}
        onClear={() => {
          setQ('')
          setDsld(null)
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
          <Button icon="globe" onClick={searchDsld} disabled={dsldBusy}>
            {dsldBusy ? t('Loading…') : t('Search the NIH label database')}
          </Button>
        </>
      )}
      {dsldErr && <div className="muted small food-note">{dsldErr}</div>}
      {dsld && (
        <div className="sect-b food-online">
          {!dsld.length && <div className="lrow muted">{t('No labels found')}</div>}
          {dsld.map(d => (
            <div key={d.id} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t">{d.name}</span>
                <span className="lrow-s">
                  {d.brand}
                  {d.offMarket ? ` · ${t('no longer sold')}` : ''}
                </span>
              </span>
              <Button size="xs" variant="tinted" onClick={() => importLabel(d.id)}>
                {t('Import')}
              </Button>
            </div>
          ))}
        </div>
      )}
      <div style={{ height: 12 }} />
      <Button variant="ghost" icon="pencil" onClick={onOwn}>
        {t('Enter one from its label')}
      </Button>
    </div>
  )
}

function History({ date, version }: { date: string; version: unknown }) {
  const [list, setList] = useState<Intake[] | null>(null)
  const from = shiftDay(date, -(HISTORY_DAYS - 1))
  useEffect(() => {
    let live = true
    api.intakes(from, date).then(
      r => {
        if (live) setList(r)
      },
      () => {
        if (live) setList([])
      }
    )
    return () => {
      live = false
    }
  }, [date, from, version])
  const remove = async (h: Intake) => {
    try {
      await useSupplements.getState().untake(h)
      setList(l => (l ?? []).filter(x => x.id !== h.id))
      toast(t('Deleted'), {
        action: t('Undo'),
        onAction: () => {
          if (!h.supplementId) return
          useSupplements
            .getState()
            .take(
              { supplementId: h.supplementId, countsTowardTotals: h.countsTowardTotals },
              h.date,
              h.scheduledTime,
              h.servings
            )
            .then(() => api.intakes(from, date).then(setList), fail)
        }
      })
    } catch (e) {
      fail(e)
    }
  }
  const time = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime())
      ? ''
      : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  return (
    <section className="sect food-meal" aria-label={t('Taken lately')}>
      <div className="food-meal-h">
        <h2 className="sect-t">{t('Taken lately')}</h2>
        <span className="muted small">{t('{0} to {1}', fmtDate(from), fmtDate(date))}</span>
      </div>
      {list && !list.length && <div className="muted small food-note">{t('Nothing taken in these two weeks.')}</div>}
      {list && list.length > 0 && (
        <div className="sect-b">
          {list.slice(0, 40).map(h => (
            <div key={h.id} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t">{h.snapshot.name}</span>
                <span className="lrow-s">
                  {[
                    `${fmtDate(h.date)} ${time(h.takenAt)}`,
                    doseText(h.servings, h.snapshot),
                    h.countsTowardTotals ? null : t('Not counted in the totals')
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <button type="button" className="iconbtn" aria-label={t('Delete')} onClick={() => remove(h)}>
                <Icon name="trash" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export default function Supplements() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const today = foodToday()
  const date = dayFrom(params.get('date'), today)
  const { items, error, loading } = useSupplements(stackState(date))
  const load = useSupplements(s => s.load)
  useEffect(() => {
    load(date)
  }, [date, load])
  const productParam = params.get('product')
  const back = date === today ? '/food' : `/food?date=${date}`
  const here = `/food/supplements${date === today ? '' : `?date=${date}`}`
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
  const find = () =>
    useUI.getState().openSheet((close: () => void) => (
      <FindSheet
        onOpen={s => {
          close()
          openProduct(
            s,
            (useSupplements.getState().stacks[date]?.items ?? []).find(i => i.supplementId === s.id) ?? null
          )
        }}
        onOwn={() => {
          close()
          nav(`/food/supplements/new?back=${encodeURIComponent(here)}`)
        }}
      />
    ))

  // a product just saved from its label opens here (?product=)
  useEffect(() => {
    if (!productParam || !items) return
    let live = true
    api.getSupplement(productParam).then(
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

  const due = items ? dueDoses(items) : []
  const quickTake = (i: StackItem) => {
    const n = nextTake(i)
    takeWithToast(() => useSupplements.getState().take(i, date, n.scheduledTime, n.servings))
  }

  return (
    <div className="narrow food">
      <div className="hdr">
        <button type="button" className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={t('Food')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('Supplements')}</h1>
          {date !== today && <div className="sub">{fmtDate(date, true)}</div>}
        </div>
        <button type="button" className="iconbtn" aria-label={t('Find a supplement')} onClick={find}>
          <Icon name="plus" />
        </button>
      </div>

      {error && !items && (
        <div className="card food-error">
          <div>{error}</div>
          <div style={{ height: 10 }} />
          <Button size="sm" icon="reset" onClick={() => load(date)}>
            {t('Try again')}
          </Button>
        </div>
      )}
      {!items && loading && <div className="muted food-loading">{t('Loading…')}</div>}

      {due.length > 0 && (
        <section className="sect food-meal" aria-label={t('Due today')}>
          <div className="food-meal-h">
            <h2 className="sect-t">{date === today ? t('Due today') : t('Due this day')}</h2>
          </div>
          <div className="sect-b">
            {due.map(d => (
              <div key={d.item.id + d.time} className="lrow food-dose">
                <span className="lrow-m">
                  <span className="lrow-t">{d.item.supplement.name}</span>
                  <span className="lrow-s">
                    {d.time} · {doseText(d.servings, d.item.supplement)}
                  </span>
                </span>
                {d.taken ? (
                  <span className="food-taken">
                    <Icon name="check" />
                    {t('Dose taken')}
                  </span>
                ) : (
                  <Button
                    size="xs"
                    variant="tinted"
                    onClick={() =>
                      takeWithToast(() => useSupplements.getState().take(d.item, date, d.time, d.servings))
                    }
                  >
                    {t('Take')}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {items && (
        <section className="sect food-meal" aria-label={t('Your supplements')}>
          <div className="food-meal-h">
            <h2 className="sect-t">{t('Your supplements')}</h2>
          </div>
          {!items.length && (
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
          {items.length > 0 && (
            <div className="sect-b">
              {items.map(i => (
                <div key={i.id} className="lrow food-lib-row">
                  <button type="button" className="lrow-m tap food-entry" onClick={() => openProduct(i.supplement, i)}>
                    <span className="lrow-t food-supp-name">
                      {i.favourite && <Icon name="starFill" className="food-star on" />}
                      <span>{i.supplement.name}</span>
                    </span>
                    <span className="lrow-s">
                      {[
                        i.supplement.brand,
                        categoryLabel(i.supplement.category),
                        i.schedule?.times.join(', '),
                        i.active ? null : t('Paused')
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </button>
                  <Button size="xs" variant="tinted" onClick={() => quickTake(i)}>
                    {t('Take')}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {items && <History date={date} version={items} />}
    </div>
  )
}
