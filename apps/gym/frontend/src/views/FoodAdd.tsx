// Adding a food to the diary: search nutrition's catalogue (its ranking runs on the server), or
// pick from what was eaten lately, which starts at the portion logged last time. A food opens the
// amount sheet; logging it goes back to the day.
// The faster ways in (root docs/WAVE3.md step 3, area 2): the searches made lately, recent foods
// by date or by how often, favourites, + on a recent food to eat it again at the same portion,
// describe your meal, a quick entry from macros, the most protein per kcal first, and Open Food
// Facts or USDA when the catalogue does not have it.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { useFood, dayState } from '../store/useFood.ts'
import { t } from '../lib/i18n.ts'
import { fmtNum } from '../lib/format.ts'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { basisOf, defaultAmount, nutrientsFor, amountLabel } from '../lib/food-amount.ts'
import { proteinPer100kcal, tidySearches, withOwnServings } from '../lib/food-shortcuts.ts'
import { shortNames } from '../lib/food-copy.ts'
import { confirmSheet } from '../sheets.jsx'
import { energyNum, energyText, foodsCount, mealLabel } from '../lib/food-labels.ts'
import {
  externalSearch,
  frequentFoods,
  liveProviders,
  recentFoods,
  recentSearches,
  searchFoods
} from '../lib/food-api.ts'
import { foodAmountSheet } from '../components/FoodAmountSheet.tsx'
import { quickEntrySheet } from '../components/QuickEntrySheet.tsx'
import { describeSheet } from '../components/DescribeSheet.tsx'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button, SearchField, Segmented } from '../components/ui.tsx'
import type { ExternalProvider, Food, NewEntry } from '../types/food.ts'
import { startBarcode } from '../components/FoodTrack.tsx'
import { foodToday } from '../lib/food-prefs.ts'
import './food.css'

// Typing pauses this long before the search goes out.
const SEARCH_DELAY_MS = 250
// Recent foods by date or by how often they are logged; the choice stays on this device.
const ORDER_KEY = 'forklift.food.recentOrder'
const readOften = () => {
  try {
    return localStorage.getItem(ORDER_KEY) === 'often'
  } catch {
    return false
  }
}
const keepOften = (v: boolean) => {
  try {
    localStorage.setItem(ORDER_KEY, v ? 'often' : 'latest')
  } catch {
    /* private mode */
  }
}

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)
const PROVIDER: Record<ExternalProvider, { search: () => string; name: string }> = {
  off: { search: () => t('Search Open Food Facts'), name: 'Open Food Facts' },
  usda: { search: () => t('Search USDA FoodData Central'), name: 'USDA FoodData Central' }
}

type Kind = NewEntry['sourceKind']

function FoodRow({
  f,
  onPick,
  onQuick,
  density
}: {
  f: Food
  onPick: (f: Food) => void
  onQuick?: (f: Food) => void
  density?: boolean
}) {
  // the portion logged last time may be one of this person's own ("1 × small banana")
  const mine = useFood(s => s.servings)
  const b = withOwnServings(basisOf(f), f.id, mine ?? [])
  const start = f.last ?? defaultAmount(b)
  const kcal = nutrientsFor(b, start.amount, start.unit)?.energy
  const per = density ? proteinPer100kcal(f.nutrients) : null
  const sub = [
    f.times ? t('{0} times', fmtNum(f.times)) : null,
    f.brand,
    amountLabel(b, start.amount, start.unit, fmtNum),
    per != null ? t('{0} g protein per 100 kcal', fmtNum(per)) : null
  ]
    .filter(Boolean)
    .join(' · ')
  const main = (
    <button type="button" className="lrow tap food-entry" onClick={() => onPick(f)}>
      <span className="lrow-m">
        <span className="lrow-t">{f.name}</span>
        <span className="lrow-s">{sub}</span>
      </span>
      <span className="lrow-v">{typeof kcal === 'number' ? energyNum(kcal) : '–'}</span>
    </button>
  )
  if (!onQuick || !f.last) return main
  return (
    <div className="food-row-quick">
      {main}
      <button
        type="button"
        className="iconbtn food-again"
        onClick={() => onQuick(f)}
        aria-label={t('Log {0} again, {1}', f.name, amountLabel(b, f.last.amount, f.last.unit, fmtNum))}
      >
        <Icon name="plus" />
      </button>
    </div>
  )
}

/** Search results, a page at a time, with the online sources after them. */
function Results({ q, byProtein, onPick }: { q: string; byProtein: boolean; onPick: (f: Food, kind: Kind) => void }) {
  const [items, setItems] = useState<Food[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [page, setPage] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [providers, setProviders] = useState<ExternalProvider[]>([])
  const [online, setOnline] = useState<{ provider: ExternalProvider; items: Food[] } | null>(null)
  const [onlineBusy, setOnlineBusy] = useState(false)
  const asked = useRef(0)

  useEffect(() => {
    liveProviders().then(setProviders, () => setProviders([]))
  }, [])
  useEffect(() => {
    setPage(1)
    setOnline(null)
  }, [q, byProtein])
  useEffect(() => {
    const query = q.trim()
    if (!query) {
      setItems(null)
      setBusy(false)
      return
    }
    const n = ++asked.current
    setBusy(true)
    const timer = setTimeout(
      () => {
        searchFoods(query, page, byProtein)
          .then(
            r => {
              if (n !== asked.current) return
              setItems(s => (page === 1 || !s ? r.items : [...s, ...r.items.filter(x => !s.some(y => y.id === x.id))]))
              setHasMore(r.hasMore)
              setError(null)
            },
            e => {
              if (n === asked.current) setError((e as Error).message)
            }
          )
          .finally(() => {
            if (n === asked.current) setBusy(false)
          })
      },
      page === 1 ? SEARCH_DELAY_MS : 0
    )
    return () => clearTimeout(timer)
  }, [q, byProtein, page])

  const searchOnline = async (provider: ExternalProvider) => {
    setOnlineBusy(true)
    try {
      setOnline({ provider, items: await externalSearch(provider, q.trim()) })
    } catch (e) {
      // the provider is busy or down (a 429 or 5xx passed on by the server): say who, not "something"
      const st = (e as { status?: number }).status
      toast(
        st === 429 || (st && st >= 500)
          ? t('{0} did not answer. Try again in a minute.', PROVIDER[provider].name)
          : (e as Error).message
      )
    } finally {
      setOnlineBusy(false)
    }
  }

  return (
    <>
      {error && <div className="muted small food-note">{error}</div>}
      {items && items.length > 0 && (
        <div className="sect-b">
          {items.map(f => (
            <FoodRow key={f.id} f={f} onPick={x => onPick(x, 'search')} density={byProtein} />
          ))}
          {hasMore && (
            <button type="button" className="lrow tap food-more" disabled={busy} onClick={() => setPage(p => p + 1)}>
              <span className="lrow-t">{busy ? t('Loading…') : t('Show more')}</span>
            </button>
          )}
        </div>
      )}
      {items && items.length === 0 && !busy && (
        <EmptyState icon="magnifier" title={t('No foods found')} text={t('Try fewer or other words.')} />
      )}
      {items && q.trim().length >= 2 && providers.length > 0 && (
        <div className="sect-b food-online">
          {providers.map(p => (
            <button key={p} type="button" className="lrow tap" disabled={onlineBusy} onClick={() => searchOnline(p)}>
              <span className="lrow-m">
                <span className="lrow-t">{onlineBusy ? t('Loading…') : PROVIDER[p].search()}</span>
                <span className="lrow-s">
                  {t('When the food is not in your catalogue. What you log from there joins it.')}
                </span>
              </span>
              <Icon name="globe" />
            </button>
          ))}
        </div>
      )}
      {online && (
        <>
          <h2 className="sect-t food-online-t">{t('Online results')}</h2>
          {online.items.length === 0 ? (
            <div className="muted small food-note">{t('No foods found')}</div>
          ) : (
            <div className="sect-b">
              {online.items.map(f => (
                <FoodRow key={f.id} f={f} onPick={x => onPick(x, 'search')} />
              ))}
            </div>
          )}
        </>
      )}
    </>
  )
}

/** Meals saved from the day (⋯ on a meal): Log puts all their foods into the meal at once. */
function SavedMeals({
  date,
  meal,
  onLogged
}: {
  date: string
  meal: string
  onLogged: (n: number, meal: string) => void
}) {
  const list = useFood(s => s.savedMeals)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    useFood
      .getState()
      .loadSavedMeals()
      .catch(e => setError((e as Error).message))
  }, [])
  const log = async (id: string) => {
    setBusy(id)
    try {
      onLogged((await useFood.getState().logSavedMeal(id, date, meal)).length, meal)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const remove = (id: string, name: string) =>
    confirmSheet({
      title: t('Delete the saved meal “{0}”?', name),
      message: t('Days you logged it on keep their foods.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        try {
          await useFood.getState().deleteSavedMeal(id)
          toast(t('Deleted'))
        } catch (e) {
          toast((e as Error).message)
        }
      }
    })
  if (error) return <div className="muted small food-note">{error}</div>
  if (!list) return <div className="muted food-loading">{t('Loading…')}</div>
  if (!list.length)
    return <div className="muted small food-note">{t('No saved meals yet. Save one with ⋯ on a meal of the day.')}</div>
  return (
    <div className="sect-b">
      {list.map(m => {
        const kcal = m.totals.totals.energy
        return (
          <div key={m.id} className="lrow food-saved">
            <span className="lrow-m">
              <span className="lrow-t">{m.name}</span>
              <span className="lrow-s">
                {[shortNames(m.items, 3), typeof kcal === 'number' ? energyText(kcal) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <button
              type="button"
              className="iconbtn"
              aria-label={t('Delete {0}', m.name)}
              onClick={() => remove(m.id, m.name)}
            >
              <Icon name="trash" />
            </button>
            <Button size="sm" variant="tinted" disabled={busy === m.id} onClick={() => log(m.id)}>
              {t('Log')}
            </Button>
          </div>
        )
      })}
    </div>
  )
}

export default function FoodAdd() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const today = foodToday()
  const date = dayFrom(params.get('date'), today)
  const askedMeal = params.get('meal')
  const { day } = useFood(dayState(date))
  const food = useFood()
  const favs = useFood(s => s.favourites)
  const [q, setQ] = useState('')
  const [view, setView] = useState<'recent' | 'favourites' | 'meals'>('recent')
  const [often, setOften] = useState(readOften)
  const [byProtein, setByProtein] = useState(false)
  const [recent, setRecent] = useState<Food[] | null>(null)
  const [searches, setSearches] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const back = date === today ? '/food' : `/food?date=${date}`

  useEffect(() => {
    if (!day) food.load(date)
  }, [date]) // the meals to log into
  useEffect(() => {
    if (!useFood.getState().servings) food.loadServings().catch(() => {})
  }, [])
  useEffect(() => {
    recentSearches().then(
      s => setSearches(tidySearches(s)),
      () => {}
    )
  }, [])
  useEffect(() => {
    if (view === 'favourites' || !favs) food.loadFavourites().catch(e => setError((e as Error).message))
  }, [view])
  useEffect(() => {
    setRecent(null)
    const get = often ? frequentFoods(today, askedMeal) : recentFoods()
    get.then(setRecent, e => setError((e as Error).message))
  }, [often])

  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const meal = mealFor(meals, askedMeal, new Date().getHours())
  const mealName = (id: string) => {
    const m = meals.find(x => x.id === id)
    return m ? mealLabel(m) : null
  }
  const addedTo = (id: string) => {
    const n = mealName(id)
    return n ? t('Added to {0}', n) : t('Added')
  }

  const pick = (f: Food, kind: Kind) => {
    const b = basisOf(f)
    const start = f.last ?? defaultAmount(b)
    foodAmountSheet({
      name: f.name,
      brand: f.brand,
      basis: b,
      amount: start.amount,
      unit: start.unit,
      meal,
      meals,
      action: t('Log'),
      foodId: f.id,
      favourite: f,
      onSave: async c => {
        await food.add(
          {
            date,
            mealSlot: c.meal,
            foodId: f.id,
            amount: c.amount,
            unit: c.unit,
            sourceKind: kind === 'search' && f.last ? 'recent' : kind
          },
          f.name
        )
        toast(addedTo(c.meal))
        nav(back, { replace: true })
      }
    })
  }
  // eat again: the same portion as last time, one tap, with Undo; stays here for the next one
  const again = async (f: Food) => {
    try {
      const e = await food.logLast(f, date, meal)
      if (e)
        toast(t('Logged {0}', f.name), {
          action: t('Undo'),
          onAction: () => {
            food.remove(e).catch(err => toast((err as Error).message))
          }
        })
    } catch (err) {
      toast((err as Error).message)
    }
  }
  const quick = () =>
    quickEntrySheet({
      date,
      meal,
      meals,
      onLogged: (_n, m) => {
        toast(addedTo(m))
        nav(back, { replace: true })
      }
    })
  const describe = () =>
    describeSheet({
      date,
      meal,
      meals,
      onLogged: (n, m) => {
        toast(t('Logged {0}', foodsCount(n)) + (mealName(m) ? ` · ${mealName(m)}` : ''))
        nav(back, { replace: true })
      }
    })
  const setOrder = (v: boolean) => {
    setOften(v)
    keepOften(v)
  }

  const searching = !!q.trim()
  const list = view === 'favourites' ? favs : recent
  // The barcode: scanned in the app, typed on the web (views/FoodBarcode.tsx).
  const barcode = () => startBarcode(nav, { date: params.get('date'), meal: params.get('meal') })

  return (
    <div className="narrow food">
      <div className="hdr">
        <button type="button" className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={t('Food')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('Add food')}</h1>
        </div>
        <button type="button" className="iconbtn" onClick={barcode} aria-label={t('Scan a barcode')}>
          <Icon name="barcode" />
        </button>
      </div>
      <SearchField
        value={q}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value)}
        onClear={() => setQ('')}
        placeholder={t('Search foods')}
        aria-label={t('Search foods')}
        autoFocus
        enterKeyHint="search"
      />
      <div style={{ height: 12 }} />

      {searching ? (
        <>
          <div className="chips food-chips">
            <button
              type="button"
              className={'chip nocap' + (byProtein ? ' on' : '')}
              aria-pressed={byProtein}
              onClick={() => setByProtein(!byProtein)}
            >
              {t('Most protein per kcal')}
            </button>
          </div>
          <Results q={q} byProtein={byProtein} onPick={pick} />
        </>
      ) : (
        <>
          <div className="sect-b food-lib-link">
            <button
              type="button"
              className="lrow tap food-entry"
              onClick={() => nav(`/food/library?${params.toString()}`)}
            >
              <span className="lrow-i">
                <Icon name="list" />
              </span>
              <span className="lrow-m">
                <span className="lrow-t">{t('Your foods, recipes and categories')}</span>
              </span>
              <Icon name="chevronRight" className="lrow-c" />
            </button>
          </div>
          <div className="food-actions">
            <Button size="sm" variant="tinted" icon="chat" onClick={describe}>
              {t('Describe')}
            </Button>
            <Button size="sm" variant="tinted" icon="bolt" onClick={quick}>
              {t('Quick entry')}
            </Button>
          </div>
          {searches.length > 0 && (
            <div className="chips food-chips" role="group" aria-label={t('Recent searches')}>
              {searches.map(s => (
                <button key={s} type="button" className="chip nocap" onClick={() => setQ(s)}>
                  <Icon name="history" /> {s}
                </button>
              ))}
            </div>
          )}
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: 'recent', label: t('Recent') },
              { value: 'favourites', label: t('Favourites') },
              { value: 'meals', label: t('Saved meals') }
            ]}
            className="food-add-seg"
          />
          {error && <div className="muted small food-note">{error}</div>}
          {view === 'recent' && (
            <div className="chips food-chips" role="group" aria-label={t('Order')}>
              <button
                type="button"
                className={'chip nocap' + (often ? '' : ' on')}
                aria-pressed={!often}
                onClick={() => setOrder(false)}
              >
                {t('Latest')}
              </button>
              <button
                type="button"
                className={'chip nocap' + (often ? ' on' : '')}
                aria-pressed={often}
                onClick={() => setOrder(true)}
              >
                {t('Most often')}
              </button>
            </div>
          )}
          {view === 'meals' && (
            <SavedMeals
              date={date}
              meal={meal}
              onLogged={(n, m) => {
                toast(t('Logged {0}', foodsCount(n)) + (mealName(m) ? ` · ${mealName(m)}` : ''))
                nav(back, { replace: true })
              }}
            />
          )}
          {view !== 'meals' && list && list.length > 0 && (
            <div className="sect-b">
              {list.map(f => (
                <FoodRow
                  key={f.id}
                  f={f}
                  onPick={x => pick(x, view === 'favourites' ? 'favourite' : 'recent')}
                  onQuick={view === 'recent' ? again : undefined}
                />
              ))}
            </div>
          )}
          {view !== 'meals' && list && list.length === 0 && (
            <div className="muted small food-note">
              {view === 'favourites'
                ? t('No favourites yet. Tap the star on a food to keep it here.')
                : often
                  ? t('Foods you log more than once show up here, most often first.')
                  : t('Search for a food to log it. What you log shows up here next time.')}
            </div>
          )}
          {view !== 'meals' && !list && !error && <div className="muted food-loading">{t('Loading…')}</div>}
        </>
      )}
    </div>
  )
}
