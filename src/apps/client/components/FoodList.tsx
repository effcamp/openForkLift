// Everything there is to log, in one list (issue #308): search, then recents, the pantry, favourites, recipes,
// saved meals, your own foods and the catalogue's categories. Every row works the same way: + logs
// the portion it shows and stays here for the next one, a tap opens it. What is your own can be
// changed there, behind ⋯ (components/FoodLibraryMenu.tsx). Which part is open is in the address (?view=), so a form's way back lands on it.
// views/FoodAdd.tsx shows it for one meal.
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { diary } from '../store/useFood.ts'
import { usePantry } from '../store/usePantry.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { categoryLabel } from '../lib/food-categories.ts'
import { shortNames } from '../lib/food-copy.ts'
import { foodsCount, measureText } from '../lib/food-labels.ts'
import { shownName } from '../lib/food-names.ts'
import { inPantryLike } from '../lib/food-pantry.ts'
import { givenNames, listNames } from '../lib/food-name.ts'
import { ALONE, useFavourites, useFoodPages, useSavedMeals, withNamed } from '../lib/food-queries.ts'
import { mostOften, namedLike, tidySearches, usualFirst } from '../lib/food-shortcuts.ts'
import { trpc } from '../lib/query.ts'
import { useHeldOrder } from '../lib/use-held-order.ts'
import { useSettled } from '../lib/use-settled.ts'
import { useFoodNames, useShownNames } from '../store/useFoodNames.ts'
import { logAgain, logNow, logSheet, recipeToLog, type LogInto } from './FoodLog.ts'
import EmptyState from './EmptyState.tsx'
import { MoreButton, mealActions, recipeActions } from './FoodLibraryMenu.tsx'
import FoodPantry from './FoodPantry.tsx'
import { FoodRow, LogRow, Rows } from './FoodRows.tsx'
import Icon from './Icon.tsx'
import { Button, SearchField } from './ui.tsx'
import type { ExternalProvider, Food, Recipe, SavedMeal } from '@forklift/contract/food/types'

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
const VIEWS = ['recent', 'pantry', 'favourites', 'recipes', 'meals', 'mine', 'categories'] as const
type View = (typeof VIEWS)[number]
const VIEW_NAME: Record<View, () => string> = {
  recent: () => t('Recent'),
  pantry: () => t('Pantry'),
  favourites: () => t('Favourites'),
  recipes: () => t('Recipes'),
  meals: () => t('Saved meals'),
  mine: () => t('Your foods'),
  categories: () => t('Categories')
}

/** Opens the form of one's own food, recipe or saved meal, with the way back to a part of the list. */
type Edit = (kind: 'foods' | 'recipes' | 'meals', back: View) => (id: string) => void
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
  const names = useShownNames()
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
              <span className="lrow-t">{shownName(names, i.foodId, i.name)}</span>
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
      sub={shortNames(m.items, useShownNames(), 3)}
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
  const names = listNames(data ?? [], useShownNames())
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
  const names = listNames(data ?? [], useShownNames())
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
  const names = listNames(list.items ?? [], useShownNames())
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
  const names = listNames(list.items ?? [], useShownNames())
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
        // too many searches (429), or the provider is down (a 5xx passed on by the server): say which, and who
        const st = (e as { status?: number }).status
        toast(
          st === 429
            ? t('Too many online searches in the last minute. Try again in a minute.')
            : st && st >= 500
              ? t('{0} did not answer. Try again in a minute.', PROVIDER[provider].name)
              : e.message
        )
      }
    })
  )
  // what another search found online is not an answer to this one
  const onlineItems = online.variables?.q === words ? online.data?.items : undefined
  const names = listNames(onlineItems ?? [], useShownNames())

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

/** What a search finds in the pantry: first, and not again further down. */
function AtHome({ foods, into, density }: { foods: Food[]; into: LogInto; density: boolean }) {
  const names = listNames(foods, useShownNames())
  if (!foods.length) return null
  return (
    <>
      <h2 className="sect-t">{t('In your pantry')}</h2>
      <div className="sect-b food-own-found">
        {foods.map((f, i) => (
          <FoodRow key={f.id} f={f} shown={names[i]} kind="search" into={into} density={density} />
        ))}
      </div>
    </>
  )
}

/** The recipes and saved meals of these words. They are not in the catalogue's search: they are few, and found here by name. */
function useSavedLike(words: string) {
  const recipes = namedLike(useQuery(recipesQuery()).data ?? [], words)
  const meals = namedLike(useSavedMeals().data ?? [], words)
  return { recipes, meals }
}

function Results({ q, into, edit }: { q: string; into: LogInto; edit: Edit }) {
  const [byProtein, setByProtein] = useState(false)
  const words = q.trim()
  const { recipes, meals } = useSavedLike(words)
  const ownNames = givenNames([...recipes, ...meals])
  const asked = useSettled(words, SEARCH_DELAY_MS)
  const { items, error, hasNextPage, isFetching, fetchNextPage } = useFoodPages(
    { q: asked, remember: true, ...(byProtein ? { sort: 'protein' } : {}) },
    { enabled: !!asked }
  )
  const ownName = useShownNames()
  const atHome = inPantryLike(usePantry().home, words, ownName)
  const others = withNamed(items, ownName, words, byProtein)?.filter(f => !atHome.some(x => x.id === f.id))
  const names = listNames(others ?? [], ownName)
  const busy = isFetching || asked !== words
  const own = recipes.length + meals.length + atHome.length + (others?.length ?? 0) > 0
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
      <AtHome foods={atHome} into={into} density={byProtein} />
      {recipes.length + meals.length > 0 && (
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
      {others && (others.length > 0 || hasNextPage) && (
        <div className="sect-b">
          {others.map((f, i) => (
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
  useFoodNames() // every part shows foods by them
  usePantry() // logged from any part, what is at home can be marked as used up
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
          {view === 'pantry' && <FoodPantry into={into} tab={tab} edit={edit('foods', 'pantry')} />}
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
