// Everything there is to log, in one list (issue #308): search, then recents, favourites, recipes,
// saved meals, your own foods and the catalogue's categories. Every row works the same way: + logs
// the portion it shows and stays here for the next one, a tap opens it. What is your own can be
// changed there, behind ⋯ (components/FoodLibraryMenu.tsx). Which part is open is in the address (?view=), so a form's way back lands on it.
// views/FoodAdd.tsx shows it for one meal.
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { diary } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { categoryLabel } from '../lib/food-categories.ts'
import { shortNames } from '../lib/food-copy.ts'
import { energyNum, foodsCount, measureText } from '../lib/food-labels.ts'
import { givenNames, listNames, type Shown } from '../lib/food-name.ts'
import { ALONE, useFavourites, useFoodPages, useSavedMeals, useServings } from '../lib/food-queries.ts'
import { mostOften, namedLike, proteinPer100kcal, tidySearches, usualFirst } from '../lib/food-shortcuts.ts'
import { trpc } from '../lib/query.ts'
import { useHeldOrder } from '../lib/use-held-order.ts'
import { useSettled } from '../lib/use-settled.ts'
import {
  foodToLog,
  logAgain,
  logNow,
  logSheet,
  portionKcal,
  portionText,
  recipeToLog,
  type LogInto
} from './FoodLog.ts'
import EmptyState from './EmptyState.tsx'
import { MoreButton, mealActions, ownFoodActions, recipeActions } from './FoodLibraryMenu.tsx'
import Icon from './Icon.tsx'
import { Button, SearchField } from './ui.tsx'
import type { ExternalProvider, Food, NewEntry, Recipe, SavedMeal } from '@forklift/contract/food/types'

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

const toast = (msg: string) => useUI.getState().toast(msg)
const PROVIDER: Record<ExternalProvider, { search: () => string; name: string }> = {
  off: { search: () => t('Search Open Food Facts'), name: 'Open Food Facts' },
  usda: { search: () => t('Search USDA FoodData Central'), name: 'USDA FoodData Central' }
}

/** The list's parts, in the order of their chips. */
const VIEWS = ['recent', 'favourites', 'recipes', 'meals', 'mine', 'categories'] as const
type View = (typeof VIEWS)[number]
const VIEW_NAME: Record<View, () => string> = {
  recent: () => t('Recent'),
  favourites: () => t('Favourites'),
  recipes: () => t('Recipes'),
  meals: () => t('Saved meals'),
  mine: () => t('Your foods'),
  categories: () => t('Categories')
}

type Kind = NewEntry['sourceKind']
/** Opens the form of one's own food, recipe or saved meal, with the way back to a part of the list. */
type Edit = (kind: 'foods' | 'recipes' | 'meals', back: View) => (id: string) => void
/** One thing to log. + logs `portion`, a tap on the rest opens it. */
function LogRow({
  name,
  fold,
  sub,
  kcal,
  atLeast,
  portion,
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
          <span className={'lrow-t' + (fold ? ' food-fold' : '')}>{name}</span>
          <span className="lrow-s">{sub}</span>
        </span>
        <span className="lrow-v">{typeof kcal === 'number' ? (atLeast ? '≥ ' : '') + energyNum(kcal) : '–'}</span>
      </button>
      <button
        type="button"
        className="iconbtn food-again"
        disabled={busy}
        aria-label={t('Log {0}, {1}', name, portion)}
        onClick={() => void log()}
      >
        <Icon name="plus" />
      </button>
    </div>
  )
}

function FoodRow({
  f,
  shown,
  kind,
  into,
  density,
  edit
}: {
  f: Food
  /** its name in this list */
  shown: Shown | undefined
  kind: Kind
  into: LogInto
  density?: boolean
  /** opens the form of a food of one's own */
  edit?: (id: string) => void
}) {
  // the portion logged last time may be one of this person's own ("1 × small banana")
  const whole = foodToLog(f, kind, useServings().data)
  const item = { ...whole, short: shown?.text ?? whole.short }
  const per = density ? proteinPer100kcal(f.nutrients) : null
  const portion = portionText(item)
  return (
    <LogRow
      name={item.short}
      fold={shown?.fold}
      sub={[
        f.times ? t('{0} times', fmtNum(f.times)) : null,
        f.brand,
        portion,
        per != null ? t('{0} g protein per 100 kcal', fmtNum(per)) : null
      ]
        .filter(Boolean)
        .join(' · ')}
      kcal={portionKcal(item)}
      portion={portion}
      onOpen={() => logSheet(item, into, edit && ownFoodActions(f, edit))}
      onLog={() => logAgain(item, into)}
    />
  )
}

function RecipeRow({
  r,
  fold,
  into,
  edit
}: {
  r: Recipe
  fold: boolean | undefined
  into: LogInto
  edit: (id: string) => void
}) {
  const item = recipeToLog(r)
  const { weightG, perServing, flags } = r.nutrition
  return (
    <LogRow
      name={r.name}
      fold={fold}
      sub={t('1 portion') + (weightG ? ` · ${measureText(weightG / r.servings, 'g')}` : '')}
      kcal={perServing.energy}
      atLeast={flags.energy === 'partial'}
      portion={t('1 portion')}
      onOpen={() => logSheet(item, into, recipeActions(r, edit))}
      onLog={() => logAgain(item, into)}
    />
  )
}

/** A saved meal opened: what is in it. */
function SavedMealSheet({
  m,
  into,
  edit,
  close
}: {
  m: SavedMeal
  into: LogInto
  edit: (id: string) => void
  close: () => void
}) {
  const nav = useNavigate()
  const [busy, setBusy] = useState(false)
  const log = async () => {
    setBusy(true)
    await logMeal(m, into)
    close()
  }
  return (
    <div className="food-mealinfo">
      <div className="food-amount-top">
        <div>
          <h3>{m.name}</h3>
          <div className="muted small">{foodsCount(m.items.length)}</div>
        </div>
        <MoreButton name={m.name} close={close} {...mealActions(m, edit)} />
      </div>
      <div className="sect-b food-saved-items">
        {m.items.map((i, n) => (
          <div key={n} className="lrow">
            <span className="lrow-m">
              <span className="lrow-t">{i.name}</span>
            </span>
            <span className="lrow-v">
              {i.unit === 'g' || i.unit === 'ml' ? measureText(i.amount, i.unit) : `${fmtNum(i.amount)} ×`}
            </span>
          </div>
        ))}
      </div>
      <Button variant="primary" disabled={busy} onClick={() => void log()}>
        {t('Log')}
      </Button>
      <div style={{ height: 10 }} />
      <Button
        variant="ghost"
        icon="calendar"
        onClick={() => {
          close()
          void nav('/food/plan?meal=' + encodeURIComponent(m.id))
        }}
      >
        {t('Plan on days')}
      </Button>
    </div>
  )
}

const logMeal = (m: SavedMeal, into: LogInto) =>
  logNow(m.name, into, async () => ({ made: await diary.logMeal(m.id, into.date, into.meal) }))

/** Meals saved from the day (⋯ on a meal): + puts all their foods into the meal at once. */
function MealRow({
  m,
  fold,
  into,
  edit
}: {
  m: SavedMeal
  fold: boolean | undefined
  into: LogInto
  edit: (id: string) => void
}) {
  return (
    <LogRow
      name={m.name}
      fold={fold}
      sub={shortNames(m.items, 3)}
      kcal={m.totals.totals.energy}
      atLeast={m.totals.flags.energy === 'partial'}
      portion={foodsCount(m.items.length)}
      onOpen={() =>
        useUI
          .getState()
          .openSheet((close: () => void) => <SavedMealSheet m={m} into={into} edit={edit} close={close} />)
      }
      onLog={() => logMeal(m, into)}
    />
  )
}

/** Rows of one part, or that it is still loading, failed, or has nothing yet. */
function Rows<T>({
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

/** The catalogue, or a part of it, a page at a time. */
function Pages({
  list,
  empty,
  children
}: {
  list: ReturnType<typeof useFoodPages>
  empty: ReactNode
  children: (f: Food, i: number) => ReactNode
}) {
  return (
    <>
      <Rows list={list.items} error={list.error} empty={empty}>
        {children}
      </Rows>
      {list.hasNextPage && (
        <button
          type="button"
          className="lrow tap food-more"
          disabled={list.isFetching}
          onClick={() => void list.fetchNextPage()}
        >
          <span className="lrow-t">{list.isFetching ? t('Loading…') : t('Show more')}</span>
        </button>
      )}
    </>
  )
}

const idOf = (f: Food) => f.id

/** The server is being asked, and has not failed to answer yet. */
const asking = (...queries: { isFetching: boolean; failureCount: number }[]) =>
  queries.some(q => q.isFetching && !q.failureCount)

/** The foods logged most, those of the meal first. */
function useMostOften({ enabled, meal, tab }: { enabled: boolean; meal: string; tab: boolean }) {
  const today = todayISO()
  const all = useQuery(trpc.food.foods.frequent.queryOptions({ today }, { enabled, select: r => r.items }))
  // Adding to a meal, its own list too: more of its foods than the 20 of all meals have. The Foods tab
  // is for any meal and only puts those first.
  const own = useQuery(
    trpc.food.foods.frequent.queryOptions({ today, meal }, { enabled: enabled && !tab, select: r => r.items })
  )
  const foods = (all.data ?? own.data) && mostOften(all.data ?? [], own.data ?? [], meal)
  return { data: foods, error: all.error, asking: asking(all, own) }
}

/** What was used lately, or most often: the usual foods of the meal it goes into first (#456). */
function Recent({ into, tab, onSearch }: { into: LogInto; tab: boolean; onSearch: (q: string) => void }) {
  const [often, setOften] = useState(readOften)
  const { data: searches = [] } = useQuery(
    trpc.food.foods.recentSearches.queryOptions(undefined, { select: r => tidySearches(r.items) })
  )
  const latest = useQuery(trpc.food.foods.recent.queryOptions(undefined, { enabled: !often, select: r => r.items }))
  const most = useMostOften({ enabled: often, meal: into.meal, tab })
  const data = useHeldOrder(often ? most.data : latest.data && usualFirst(latest.data, into.meal), {
    idOf,
    key: `${often} ${into.meal}`,
    asking: often ? most.asking : asking(latest)
  })
  const names = listNames(data ?? [])
  // an error of last time says nothing about rows that are only waiting
  const error = (often ? most.data : latest.data) ? null : (often ? most : latest).error
  return (
    <>
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a strip of chips, as everywhere in the app */}
      <div className="chips food-strip" role="group" aria-label={t('Recent')}>
        <button
          type="button"
          className={'chip nocap' + (often ? ' on' : '')}
          aria-pressed={often}
          onClick={() => {
            setOften(!often)
            keepOften(!often)
          }}
        >
          {t('Most often')}
        </button>
        {searches.map(s => (
          <button key={s} type="button" className="chip nocap ichip" onClick={() => onSearch(s)}>
            <Icon name="history" /> {s}
          </button>
        ))}
      </div>
      <Rows
        list={data}
        error={error}
        empty={
          <div className="muted small food-note">
            {often
              ? t('Foods you log more than once show up here, most often first.')
              : t('Search for a food to log it. What you log or put in a recipe shows up here next time.')}
          </div>
        }
      >
        {(f, i) => <FoodRow key={f.id} f={f} shown={names[i]} kind="recent" into={into} />}
      </Rows>
    </>
  )
}

function Favourites({ into }: { into: LogInto }) {
  const { data, error } = useFavourites()
  const names = listNames(data ?? [])
  return (
    <Rows
      list={data}
      error={error}
      empty={
        <div className="muted small food-note">{t('No favourites yet. Tap the star on a food to keep it here.')}</div>
      }
    >
      {(f, i) => <FoodRow key={f.id} f={f} shown={names[i]} kind="favourite" into={into} />}
    </Rows>
  )
}

function Recipes({ into, edit }: { into: LogInto; edit: (id: string) => void }) {
  const { data, error } = useQuery(recipesQuery())
  const names = givenNames(data ?? [])
  return (
    <>
      <Button icon="plus" className="food-new" onClick={() => edit('new')}>
        {t('New recipe')}
      </Button>
      <Rows
        list={data}
        error={error}
        empty={
          <EmptyState
            icon="note"
            title={t('No recipes yet')}
            text={t(
              'Add what goes in once, and log a portion of it any day. A link to a recipe page or a pasted list fills it in.'
            )}
          />
        }
      >
        {(r, i) => <RecipeRow key={r.id} r={r} fold={names[i]?.fold} into={into} edit={edit} />}
      </Rows>
    </>
  )
}

function Meals({ into, edit }: { into: LogInto; edit: (id: string) => void }) {
  const { data, error } = useSavedMeals()
  const names = givenNames(data ?? [])
  return (
    <Rows
      list={data}
      error={error}
      empty={
        <div className="muted small food-note">{t('No saved meals yet. Save one with ⋯ on a meal of the day.')}</div>
      }
    >
      {(m, i) => <MealRow key={m.id} m={m} fold={names[i]?.fold} into={into} edit={edit} />}
    </Rows>
  )
}

function Mine({ into, edit }: { into: LogInto; edit: (id: string) => void }) {
  const list = useFoodPages({ q: '', mine: true, pageSize: 50 })
  const names = listNames(list.items ?? [])
  return (
    <>
      <Button icon="plus" className="food-new" onClick={() => edit('new')}>
        {t('New food')}
      </Button>
      <Pages
        list={list}
        empty={
          <EmptyState
            icon="list"
            title={t('No foods of your own yet')}
            text={t('Add a product the search does not find, from its label.')}
          />
        }
      >
        {(f, i) => <FoodRow key={f.id} f={f} shown={names[i]} kind="search" into={into} edit={edit} />}
      </Pages>
    </>
  )
}

function Categories({ onOpen }: { onOpen: (c: string) => void }) {
  const { data, error } = useQuery(trpc.food.foods.categories.queryOptions(undefined, { select: r => r.items }))
  return (
    <Rows
      list={data}
      error={error}
      empty={
        <EmptyState
          icon="grid"
          title={t('No categories yet')}
          text={t('The catalogue on this server has no groups.')}
        />
      }
    >
      {c => (
        <button key={c.name} type="button" className="lrow tap food-entry" onClick={() => onOpen(c.name)}>
          <span className="lrow-m">
            <span className="lrow-t">{categoryLabel(c.name)}</span>
          </span>
          <span className="lrow-v">{fmtNum(c.count)}</span>
          <Icon name="chevronRight" className="lrow-c" />
        </button>
      )}
    </Rows>
  )
}

function InCategory({ name, into }: { name: string; into: LogInto }) {
  const list = useFoodPages({ q: '', category: name })
  const names = listNames(list.items ?? [])
  return (
    <Pages list={list} empty={<EmptyState icon="magnifier" title={t('No foods found')} />}>
      {(f, i) => <FoodRow key={f.id} f={f} shown={names[i]} kind="search" into={into} />}
    </Pages>
  )
}

const recipesQuery = () => trpc.food.recipes.list.queryOptions(undefined, { select: r => r.items })

/** Search results, a page at a time, with the online sources after them. */
/** The buttons that ask the online sources, and what they found for these words. */
function OnlineSearch({ words, offer, into }: { words: string; offer: boolean; into: LogInto }) {
  // the online sources this server has turned on
  const { data: providers = [] } = useQuery(
    trpc.food.foods.sources.queryOptions(undefined, {
      select: r =>
        r.sources
          .filter(s => s.live)
          .flatMap((s): ExternalProvider[] => (s.id === 'off' || s.id === 'usda' ? [s.id] : []))
    })
  )
  const online = useMutation(
    trpc.food.foods.external.mutationOptions({
      trpc: ALONE,
      onError: (e, { provider }) => {
        // the provider is busy or down (a 429 or 5xx passed on by the server): say who, not "something"
        const st = (e as { status?: number }).status
        toast(
          st === 429 || (st && st >= 500)
            ? t('{0} did not answer. Try again in a minute.', PROVIDER[provider].name)
            : e.message
        )
      }
    })
  )
  // what another search found online is not an answer to this one
  const onlineItems = online.variables?.q === words ? online.data?.items : undefined
  const names = listNames(onlineItems ?? [])

  return (
    <>
      {offer && providers.length > 0 && (
        <div className="sect-b food-online">
          {providers.map(p => (
            <button
              key={p}
              type="button"
              className="lrow tap"
              disabled={online.isPending}
              onClick={() => online.mutate({ provider: p, q: words })}
            >
              <span className="lrow-m">
                <span className="lrow-t">{online.isPending ? t('Loading…') : PROVIDER[p].search()}</span>
                <span className="lrow-s">
                  {t('When the food is not in your catalogue. What you log from there joins it.')}
                </span>
              </span>
              <Icon name="globe" />
            </button>
          ))}
        </div>
      )}
      {onlineItems && (
        <>
          <h2 className="sect-t food-online-t">{t('Online results')}</h2>
          {onlineItems.length === 0 ? (
            <div className="muted small food-note">{t('No foods found')}</div>
          ) : (
            <div className="sect-b">
              {onlineItems.map((f, i) => (
                <FoodRow key={f.id} f={f} shown={names[i]} kind="search" into={into} />
              ))}
            </div>
          )}
        </>
      )}
    </>
  )
}

function Results({ q, into, edit }: { q: string; into: LogInto; edit: Edit }) {
  const [byProtein, setByProtein] = useState(false)
  const words = q.trim()
  // recipes and saved meals are not in the catalogue's search: they are few, and found here by name
  const recipes = namedLike(useQuery(recipesQuery()).data ?? [], words)
  const meals = namedLike(useSavedMeals().data ?? [], words)
  const ownNames = givenNames([...recipes, ...meals])
  const asked = useSettled(words, SEARCH_DELAY_MS)
  const { items, error, hasNextPage, isFetching, fetchNextPage } = useFoodPages(
    { q: asked, remember: true, ...(byProtein ? { sort: 'protein' } : {}) },
    { enabled: !!asked }
  )
  const names = listNames(items ?? [])
  const busy = isFetching || asked !== words
  const own = recipes.length + meals.length > 0
  return (
    <>
      <div className="chips food-strip">
        <button
          type="button"
          className={'chip nocap' + (byProtein ? ' on' : '')}
          aria-pressed={byProtein}
          onClick={() => setByProtein(!byProtein)}
        >
          {t('Most protein per kcal')}
        </button>
      </div>
      {own && (
        <div className="sect-b food-own-found">
          {recipes.map((r, i) => (
            <RecipeRow key={r.id} r={r} fold={ownNames[i]?.fold} into={into} edit={edit('recipes', 'recipes')} />
          ))}
          {meals.map((m, i) => (
            <MealRow
              key={m.id}
              m={m}
              fold={ownNames[recipes.length + i]?.fold}
              into={into}
              edit={edit('meals', 'meals')}
            />
          ))}
        </div>
      )}
      {error && <div className="muted small food-note">{error.message}</div>}
      {items && items.length > 0 && (
        <div className="sect-b">
          {items.map((f, i) => (
            <FoodRow key={f.id} f={f} shown={names[i]} kind="search" into={into} density={byProtein} />
          ))}
          {hasNextPage && (
            <button type="button" className="lrow tap food-more" disabled={busy} onClick={() => void fetchNextPage()}>
              <span className="lrow-t">{busy ? t('Loading…') : t('Show more')}</span>
            </button>
          )}
        </div>
      )}
      {items && items.length === 0 && !busy && !own && (
        <EmptyState icon="magnifier" title={t('No foods found')} text={t('Try fewer or other words.')} />
      )}
      <OnlineSearch words={words} offer={!!items && words.length >= 2} into={into} />
    </>
  )
}

/** Which part of the list is open. */
function ViewChips({ view, onPick }: { view: View; onPick: (v: View) => void }) {
  // the last chips are off the edge: back from a form or a category, the one that is on shows
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    strip.current?.querySelector('.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }, [])
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a strip of chips, as everywhere in the app
    <div ref={strip} className="chips food-strip" role="group" aria-label={t('Show')}>
      {VIEWS.map(v => (
        <button
          key={v}
          type="button"
          className={'chip nocap' + (v === view ? ' on' : '')}
          aria-pressed={v === view}
          onClick={() => onPick(v)}
        >
          {VIEW_NAME[v]()}
        </button>
      ))}
    </div>
  )
}

/** The list itself. The search is not focused as it opens: the keyboard would cover what you log again. */
export default function FoodList({
  into,
  tab = false
}: {
  into: LogInto
  /** on the Foods tab, not opened to add to a meal */
  tab?: boolean
}) {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const view = VIEWS.find(v => v === params.get('view')) ?? 'recent'
  const category = view === 'categories' ? params.get('category') : null
  const go = (v: View, more: Record<string, string> = {}) => {
    const next = new URLSearchParams(params)
    next.delete('category')
    if (v === 'recent') next.delete('view')
    else next.set('view', v)
    for (const [k, x] of Object.entries(more)) next.set(k, x)
    setParams(next, { replace: true })
  }
  // a form comes back to the part it was opened from
  const edit: Edit = (kind, v) => id => {
    const here = new URLSearchParams(params)
    here.set('view', v)
    if (tab) here.set('tab', 'foods')
    void nav(`/food/${kind}/${id}?${here.toString()}`)
  }
  // the tab stays a tab: a category is a page on top of it
  const openCategory = (c: string) => {
    if (tab) void nav('/food/add?' + new URLSearchParams({ view: 'categories', category: c, tab: 'foods' }).toString())
    else go('categories', { category: c })
  }
  if (category) return <InCategory name={category} into={into} />
  return (
    <>
      <SearchField
        value={q}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value)}
        onClear={() => setQ('')}
        placeholder={t('Search foods')}
        aria-label={t('Search foods')}
        enterKeyHint="search"
      />
      <div style={{ height: 12 }} />
      {q.trim() ? (
        <Results q={q} into={into} edit={edit} />
      ) : (
        <>
          <ViewChips view={view} onPick={go} />
          {view === 'recent' && <Recent into={into} tab={tab} onSearch={setQ} />}
          {view === 'favourites' && <Favourites into={into} />}
          {view === 'recipes' && <Recipes into={into} edit={edit('recipes', 'recipes')} />}
          {view === 'meals' && <Meals into={into} edit={edit('meals', 'meals')} />}
          {view === 'mine' && <Mine into={into} edit={edit('foods', 'mine')} />}
          {view === 'categories' && <Categories onOpen={openCategory} />}
        </>
      )}
    </>
  )
}
