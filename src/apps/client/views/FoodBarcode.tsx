// A food barcode (nutrition's scan page): /food/barcode/:code
// looks the code up (nutrition's catalogue, then Open Food Facts, on the server) and shows the
// product with its Nutri-Score and NOVA, ready to log. A code nobody knows can be added from its
// label (OwnFood.tsx, which comes back here to log it). In the app the code comes from the scanner
// (lib/food-scan.ts); on the web, and whenever a scan will not read, it is typed or read from a
// picture. /food/barcode
// alone is the typed field. Opened with ?for= it finds an ingredient for a recipe instead
// (lib/recipe-draft.ts): the product goes into the recipe, not the diary; with ?to=pantry it goes there.
import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useDiaryDay } from '../store/useFood.ts'
import { pantry, pantryPlace } from '../store/usePantry.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { canonicalBarcode, digitsOnly, formatOf } from '../lib/food-barcode.ts'
import { barcodePath, canScan, foodBarcodeIn, scanFoodBarcode } from '../lib/food-scan.ts'
import { ALONE, ONCE } from '../lib/food-queries.ts'
import { mealClock } from '../lib/meal-clock.ts'
import { askPhoto } from '../lib/label-scan.ts'
import { forPantry, pantryPath } from '../lib/food-tabs.ts'
import { addToDraft, backToRecipe, recipeFor } from '../lib/recipe-draft.ts'
import { trpc } from '../lib/query.ts'
import { ProductCard, logProduct } from '../components/FoodProductCard.tsx'
import { putInPantry } from '../components/PantryActions.tsx'
import { startLabel } from '../components/FoodScan.ts'
import EmptyState from '../components/EmptyState.tsx'
import { Button } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import type { BarcodeLookup } from '@forklift/contract/food/types'
import { todayISO } from '@forklift/core/format'
import './food.css'
import './food-barcode.css'

type State =
  | { kind: 'idle' }
  | { kind: 'looking' }
  | { kind: 'invalid' }
  | { kind: 'done'; r: Exclude<BarcodeLookup, { status: 'invalid' }> }
  | { kind: 'error'; message: string }

function stateOf(
  raw: string | undefined,
  code: string | null,
  q: { data: BarcodeLookup | undefined; error: { message: string } | null; isFetching: boolean }
): State {
  if (!raw) return { kind: 'idle' }
  if (!code) return { kind: 'invalid' }
  if (q.isFetching) return { kind: 'looking' }
  if (q.data) return q.data.status === 'invalid' ? { kind: 'invalid' } : { kind: 'done', r: q.data }
  return q.error ? { kind: 'error', message: q.error.message } : { kind: 'looking' }
}

// Where the lookup stands, while it has no answer to show.
function LookupNote({ state, code, retry }: { state: State; code: string | null; retry: () => void }) {
  return (
    <>
      {state.kind === 'looking' && (
        <div className="muted food-looking" role="status">
          {t('Looking up {0}', code ?? '')}
        </div>
      )}
      {state.kind === 'invalid' && (
        <div className="muted small food-note" role="alert">
          {t('That is not a valid barcode. Check the digits and try again.')}
        </div>
      )}
      {state.kind === 'error' && (
        <div className="food-note" role="alert">
          <div className="muted small">{state.message}</div>
          <Button size="sm" variant="tinted" onClick={retry}>
            {t('Try again')}
          </Button>
        </div>
      )}
    </>
  )
}

// No product has this code: add it from its label or by hand, or look it up by name.
function NotFound({
  r,
  newPath,
  addPath,
  pantryBack,
  retry
}: {
  r: Extract<BarcodeLookup, { status: 'not_found' }>
  newPath: (barcode: string) => string
  /** search by name instead; none when finding a recipe's ingredient, whose own sheet searches */
  addPath: string | null
  /** opened from the pantry, which can keep the code as it is: the way back there */
  pantryBack: string | null
  retry: () => void
}) {
  const nav = useNavigate()
  const what = { barcode: r.barcode }
  const [kept] = useState(() => pantryPlace(what) === 'home')
  const keep = () => {
    if (!kept) pantry.put(what).catch(e => useUI.getState().toast((e as Error).message))
    void nav(pantryBack ?? '', { replace: true })
  }
  return (
    <EmptyState
      icon="barcode"
      title={t('No product has the barcode {0} yet.', r.barcode)}
      text={
        r.providerErrors.length
          ? t('Open Food Facts could not be reached, so it may still know it. Try again, or add it from its label.')
          : t('Add it from its label, and the next scan finds it.')
      }
    >
      <div className="food-bc-acts">
        <Button
          variant="primary"
          icon="camera"
          onClick={e => startLabel(e.currentTarget, to => void nav(to), newPath(r.barcode))}
        >
          {t('Scan its label')}
        </Button>
        <Button variant="tinted" icon="plus" onClick={() => void nav(newPath(r.barcode))}>
          {t('Add this product')}
        </Button>
        {r.providerErrors.length > 0 && (
          <Button variant="tinted" onClick={retry}>
            {t('Try again')}
          </Button>
        )}
        {pantryBack && !kept && (
          <Button variant="tinted" icon="jar" onClick={keep}>
            {t('Keep it, fill it in later')}
          </Button>
        )}
        {addPath && (
          <Button variant="tinted" icon="magnifier" onClick={() => void nav(addPath)}>
            {t('Search by name')}
          </Button>
        )}
      </div>
    </EmptyState>
  )
}

/** What a page opened from here needs, to come back to the pantry. */
const pantryParams = (params: URLSearchParams): Record<string, string> => {
  const tab = params.get('tab')
  return forPantry(params) ? { to: 'pantry', ...(tab ? { tab } : {}) } : {}
}

/** Where the screen was opened for: a day's meal, or a recipe (?for=), and the ways on from it. */
function pathsOf(params: URLSearchParams) {
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const mealParam = params.get('meal')
  const meal: Record<string, string> = mealParam ? { meal: mealParam } : {}
  const recipe = recipeFor(params)
  const home = forPantry(params)
  const dayPath = date === today ? '/food' : `/food?date=${date}`
  return {
    date,
    mealParam,
    recipe,
    home,
    ctx: { date: params.get('date'), meal: mealParam, for: recipe, to: home ? 'pantry' : null, tab: params.get('tab') },
    addPath: recipe || home ? null : '/food/add?' + new URLSearchParams({ date, ...meal }).toString(),
    newPath: (barcode: string) =>
      '/food/foods/new?' +
      new URLSearchParams({
        barcode,
        date,
        ...meal,
        ...(recipe ? { for: recipe } : {}),
        ...pantryParams(params)
      }).toString(),
    dayPath,
    back: recipe ? backToRecipe(recipe) : home ? pantryPath(params) : dayPath
  }
}

export default function FoodBarcode() {
  const nav = useNavigate()
  const here = useLocation()
  const { code: raw } = useParams()
  const [params] = useSearchParams()
  const { date, mealParam, recipe, home, ctx, addPath, newPath, dayPath, back } = pathsOf(params)
  const format = formatOf(params.get('format'))
  const day = useDiaryDay(date) // the meals to log into
  const [typed, setTyped] = useState('')
  const [scanning, setScanning] = useState(false)
  const code = raw ? canonicalBarcode(raw, format) : null

  const lookup = useQuery(
    trpc.food.foods.barcode.queryOptions(
      { code: code ?? '', ...(format === 'unknown' ? {} : { format }) },
      // it may go online, which counts against a limit: only when a code is given or tried again
      { ...ONCE, retry: false, enabled: !!code, trpc: ALONE }
    )
  )
  const state = stateOf(raw, code, lookup)

  const open = (c: string, f?: string) => void nav(barcodePath(c, { ...ctx, format: f }), { replace: !!raw })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const d = digitsOnly(typed)
    if (d) {
      setTyped('')
      open(d)
    }
  }
  const scan = async () => {
    setScanning(true)
    try {
      const s = await scanFoodBarcode()
      if (s) open(s.code, s.format)
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    } finally {
      setScanning(false)
    }
  }
  const fromPicture = async () => {
    const picture = await askPhoto('files', here.pathname + here.search)
    if (!picture) return
    setScanning(true)
    const s = await foodBarcodeIn(picture).catch(() => null)
    setScanning(false)
    if (s) open(s.code, s.format)
    else useUI.getState().toast(t('No barcode found in that picture. Try one where it is sharp and upright.'))
  }
  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const log = () => {
    if (state.kind !== 'done' || state.r.status !== 'found') return
    if (recipe) {
      const added = addToDraft(recipe, state.r.food)
      useUI.getState().toast(added ? t('Added to the recipe') : t('The recipe was closed. Open it and add this again.'))
      void nav(back, { replace: true })
      return
    }
    if (home) {
      putInPantry(state.r.food)
      void nav(back, { replace: true })
      return
    }
    logProduct(state.r.food, {
      date,
      meal: mealFor(meals, mealParam, date, mealClock()),
      meals,
      done: () => void nav(dayPath, { replace: true })
    })
  }
  const r = state.kind === 'done' ? state.r : null

  return (
    <div className="narrow food">
      <PageHeader
        back={back}
        from={recipe ? t('Recipe') : home ? t('Pantry') : t('Food')}
        title={t('Barcode')}
        sub={code}
      />

      <LookupNote state={state} code={code} retry={() => void lookup.refetch()} />
      {r?.status === 'found' && (
        <ProductCard
          food={r.food}
          onLog={log}
          action={recipe ? t('Add to the recipe') : home ? t('Add to pantry') : undefined}
        />
      )}
      {r?.status === 'not_found' && (
        <NotFound
          r={r}
          newPath={newPath}
          addPath={addPath}
          pantryBack={home ? back : null}
          retry={() => void lookup.refetch()}
        />
      )}

      {state.kind !== 'looking' && (
        <>
          {raw && <h2 className="sect-t food-bc-next">{t('Another barcode')}</h2>}
          {canScan() ? (
            <Button
              variant={raw ? 'tinted' : 'primary'}
              icon="barcode"
              disabled={scanning}
              onClick={() => void scan()}
              style={{ marginBottom: 12 }}
            >
              {t('Scan a barcode')}
            </Button>
          ) : (
            // the app's scanner has this button itself, and reads a picture better than the browser does
            <Button
              variant="tinted"
              icon="image"
              disabled={scanning}
              onClick={() => void fromPicture()}
              style={{ marginBottom: 12 }}
            >
              {t('Choose from gallery')}
            </Button>
          )}
          <form className="food-bc-form" onSubmit={submit}>
            <input
              className="input"
              inputMode="numeric"
              autoComplete="off"
              enterKeyHint="search"
              value={typed}
              autoFocus={!raw && !canScan()}
              onChange={e => setTyped(e.target.value.replace(/[^\d\s-]/g, ''))}
              placeholder={t('Type the barcode')}
              aria-label={t('Type the barcode')}
            />
            <Button type="submit" size="sm" variant="tinted" disabled={!digitsOnly(typed)}>
              {t('Look up')}
            </Button>
          </form>
        </>
      )}
    </div>
  )
}
