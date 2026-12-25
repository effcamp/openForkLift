// The form of a recipe: its ingredients, how many portions it makes and, if weighed, what it weighs
// cooked. The numbers are worked out from the ingredients as you type (lib/recipe.ts), never typed
// in. A new recipe can start from a recipe page's link or a pasted list of ingredients: the server
// reads it and matches each line to a food; lines it could not place wait below for you to find a
// food for them. Used for a recipe (views/RecipeEdit.tsx) and for what went into one logged portion
// (views/EntryRecipe.tsx). An ingredient comes the ways a diary entry does (sheets/FoodPickerSheet.tsx):
// for a barcode or a label the form is kept while their screens find the food (lib/recipe-draft.ts).
// A new recipe can also start from a meal of the diary, or be offered its foods, and take their place
// (RecipeFromMeal.tsx).
import { useEffect, useRef, useState, type ChangeEvent, type Dispatch, type SetStateAction } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { uid } from '@forklift/core/format'
import { MACROS } from '../lib/food-day.ts'
import { energyNum, energyUnitLabel, foodsCount, macroLabel, macroNum, measureText } from '../lib/food-labels.ts'
import { readRecipe } from '../lib/food-queries.ts'
import {
  computeRecipe,
  importErrorText,
  ingredientOf,
  ingredientOfEntry,
  ingredientsOf,
  isLink,
  placeDraft,
  recipeBody,
  type Ingredient
} from '../lib/recipe.ts'
import { replacedEntries } from '../lib/recipe-meal.ts'
import { draftFor, editorPath, forgetDraft, leaveRecipe, type RecipeDraft } from '../lib/recipe-draft.ts'
import { measuredBy } from '../lib/food-weights.ts'
import { useFoodNames } from '../store/useFoodNames.ts'
import { useFoodWeights } from '../store/useFoodWeights.ts'
import { sameForm, useUnsaved } from '../lib/unsaved.ts'
import { useSave } from '../lib/use-save.ts'
import { foodPickerSheet, type PickMore } from '../sheets.tsx'
import { startBarcode, startLabel } from './FoodScan.ts'
import Icon from './Icon.tsx'
import IngredientRow from './IngredientRow.tsx'
import { MealOffer, MealReplace, MealSkipped, madeFrom, type FromMeal } from './RecipeFromMeal.tsx'
import { Button, NumberField, Section, TextArea, TextField } from './ui.tsx'
import type { DiaryEntry, Food, Recipe, RecipeBody } from '@forklift/contract/food/types'

const toast = (msg: string) => useUI.getState().toast(msg)

/** What the form starts from: a recipe, or what went into one logged portion of it. */
export type RecipeStart = Pick<Recipe, 'name' | 'servings' | 'cookedWeightG'> & Parameters<typeof ingredientsOf>[0]

type SetNum = (v: number | null) => void
type Unplaced = { line: string; query: string }
type Calc = Exclude<ReturnType<typeof computeRecipe>, 'unit' | null>

// Name, portions and cooked weight.
function RecipeDetails({
  once,
  name,
  setName,
  servings,
  setServings,
  cooked,
  setCooked
}: {
  once: boolean
  name: string
  setName: (v: string) => void
  servings: number | null
  setServings: SetNum
  cooked: number | null
  setCooked: SetNum
}) {
  return (
    <Section footer={t('The cooked weight is optional. With it, a portion is worked out from what the pot weighs.')}>
      {!once && (
        <div className="lrow food-form-row">
          <label className="lrow-m" htmlFor="rc-name">
            <span className="lrow-t">{t('Name')}</span>
          </label>
          <TextField
            id="rc-name"
            className="food-form-in"
            value={name}
            maxLength={120}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
          />
        </div>
      )}
      <div className="lrow food-form-row">
        <label className="lrow-m" htmlFor="rc-serv">
          <span className="lrow-t">{t('Portions')}</span>
        </label>
        <NumberField id="rc-serv" className="food-form-n" value={servings} nullable onChange={setServings} />
      </div>
      <div className="lrow food-form-row">
        <label className="lrow-m" htmlFor="rc-cooked">
          <span className="lrow-t">{t('Cooked weight')}</span>
        </label>
        <NumberField
          id="rc-cooked"
          className="food-form-n"
          value={cooked}
          nullable
          placeholder="–"
          onChange={setCooked}
        />
        <span className="muted small food-form-u">g</span>
      </div>
    </Section>
  )
}

// A recipe page's link or a pasted list, read by the server into ingredients.
function ImportBox({
  source,
  setSource,
  importError,
  setImportError,
  busy,
  read
}: {
  source: string
  setSource: (v: string) => void
  importError: string | null
  setImportError: (v: string | null) => void
  busy: boolean
  read: () => void
}) {
  return (
    <Section
      title={t('From a link or a list')}
      footer={t(
        'Paste a recipe page’s link, or the list of ingredients, one per line. Each line is matched to a food; check the amounts before you save.'
      )}
    >
      <div className="food-import">
        <TextArea
          value={source}
          rows={source.includes('\n') ? 5 : 2}
          aria-label={t('A link or a list of ingredients')}
          placeholder={t('A link or a list of ingredients')}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
            setSource(e.target.value)
            setImportError(null)
          }}
        />
        {importError && (
          <div className="small food-miss" role="alert">
            {importError}
          </div>
        )}
        <Button variant="tinted" size="sm" onClick={read} disabled={busy || source.trim().length < 2}>
          {isLink(source) || !source.trim() ? t('Read the page') : t('Match the list')}
        </Button>
      </div>
    </Section>
  )
}

// The lines the server could not match to a food, each waiting for one.
function Unplaced({
  unplaced,
  add,
  setUnplaced
}: {
  unplaced: Unplaced[]
  add: (f: Food, line?: string) => void
  setUnplaced: Dispatch<SetStateAction<Unplaced[]>>
}) {
  return (
    <Section title={t('No food found yet')} footer={t('Find a food for each line, or remove it.')}>
      {unplaced.map(u => (
        <div key={u.line} className="lrow">
          <span className="lrow-m">
            <span className="lrow-t">{u.line}</span>
          </span>
          <Button size="xs" variant="tinted" onClick={() => foodPickerSheet(f => add(f, u.line), u.query)}>
            {t('Find')}
          </Button>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('Remove {0}', u.line)}
            onClick={() => setUnplaced(x => x.filter(y => y !== u))}
          >
            <Icon name="xmark" />
          </button>
        </div>
      ))}
    </Section>
  )
}

// What one portion and the whole pot hold.
function PortionSummary({ n }: { n: Calc }) {
  const partial = MACROS.some(c => n.flags[c] === 'partial')
  return (
    <div className="card food-recipe-sum" aria-live="polite">
      <div className="food-meal-h">
        <h2 className="sect-t">{t('Per portion')}</h2>
        <span className="muted small">
          {t('Whole recipe')}: {n.flags.energy === 'partial' ? '≥ ' : ''}
          {typeof n.total.energy === 'number' ? energyNum(n.total.energy) : '–'} {energyUnitLabel()}
          {n.weightG ? ` · ${measureText(n.weightG, 'g')}` : ''}
        </span>
      </div>
      <div className="food-amount-macros">
        {MACROS.map(code => {
          const v = n.perServing[code]
          return (
            <div key={code}>
              <b>{(n.flags[code] === 'partial' ? '≥ ' : '') + (typeof v === 'number' ? macroNum(code, v) : '–')}</b>
              <span className="muted small">{macroLabel(code)}</span>
            </div>
          )
        })}
      </div>
      {partial && <div className="muted small">{t('≥ means some foods do not say how much they hold.')}</div>}
    </div>
  )
}

function MissingAmounts({ ings }: { ings: Ingredient[] }) {
  if (ings.every(i => i.amount)) return null
  return <p className="small food-note food-miss">{t('An ingredient without an amount is not counted or saved.')}</p>
}

/** What there is to show: nothing without portions, or with an amount that has no number in its unit. */
const numbersOf = (calc: ReturnType<typeof computeRecipe> | null): Calc | null => (calc === 'unit' ? null : calc)

const recipeReady = (
  name: string,
  servings: number | null,
  ings: Ingredient[],
  calc: ReturnType<typeof computeRecipe> | null
): boolean => !!name.trim() && !!servings && servings > 0 && ings.some(i => i.amount && i.amount > 0) && calc !== 'unit'

// Save (for this meal only, when it is one logged portion), save into the recipe too, delete.
function SaveButtons({
  once,
  label,
  busy,
  ready,
  submit,
  onDelete
}: {
  once: { recipe: boolean } | undefined
  /** what Save says, when it does more than save */
  label?: string
  busy: boolean
  ready: boolean
  submit: (recipe: boolean) => void
  onDelete: (() => void) | undefined
}) {
  return (
    <>
      <div style={{ height: 8 }} />
      <Button variant="primary" onClick={() => submit(!once)} disabled={busy || !ready}>
        {once ? t('Save for this meal only') : (label ?? t('Save'))}
      </Button>
      {once?.recipe && (
        <>
          <div style={{ height: 10 }} />
          <Button variant="tinted" onClick={() => submit(true)} disabled={busy || !ready}>
            {t('Save and change the recipe too')}
          </Button>
        </>
      )}
      {onDelete && (
        <>
          <div style={{ height: 10 }} />
          <Button variant="ghost" icon="trash" onClick={onDelete} disabled={busy}>
            {t('Delete')}
          </Button>
        </>
      )}
    </>
  )
}

/** The router state of a form left for a barcode's or a label's screen. */
const LEFT = 'recipe-left'

/**
 * The form's address, and what it held when it left for a barcode's or a label's screen: back with
 * ?draft=1, it starts from that (the found food added) instead of `start`. So it does when Android's
 * back left that screen: `leave` marks the form's place in the history, and only that place gets it back.
 */
function useDraft(): { path: string; draft: RecipeDraft | null; leave: (to: string) => void } {
  const here = useLocation()
  const nav = useNavigate()
  const path = editorPath(here.pathname, here.search)
  const back = new URLSearchParams(here.search).has('draft')
  const [draft] = useState(() => (back || here.state === LEFT ? draftFor(path) : null))
  useEffect(() => {
    if (draft) forgetDraft()
    if (back) void nav(path, { replace: true })
  }, [back, draft, nav, path])
  const leave = (to: string) => {
    void nav(path, { replace: true, state: LEFT })
    void nav(to)
  }
  return { path, draft, leave }
}

/** The ways to add an ingredient besides a search; `keep` is what the form holds, kept as it leaves. */
function waysOf(
  path: string,
  keep: () => RecipeDraft,
  changed: boolean,
  addEntries: (es: DiaryEntry[]) => void,
  nav: (to: string) => void
): PickMore {
  return {
    entries: addEntries,
    barcode: () => {
      leaveRecipe(path, keep(), changed)
      void startBarcode(nav, { date: null, meal: null, for: path })
    },
    label: (button, close) => {
      leaveRecipe(path, keep(), changed)
      startLabel(
        button,
        to => {
          close()
          nav(to)
        },
        '/food/foods/new?' + new URLSearchParams({ for: path }).toString()
      )
    }
  }
}

/** What the form starts with: the draft it left, or else `start` or the meal's, or else nothing. */
function firstOf(draft: RecipeDraft | null, start: RecipeStart | null, meal?: FromMeal): RecipeDraft {
  if (draft) return draft
  if (meal && !meal.offered) return meal.draft
  if (!start) return { name: '', servings: 2, cooked: null, from: null, ings: [], unplaced: [] }
  return {
    name: start.name,
    servings: start.servings,
    cooked: start.cookedWeightG ?? null,
    from: null,
    ings: ingredientsOf(start),
    unplaced: []
  }
}

export default function RecipeEditor({
  start,
  once,
  meal,
  save,
  onDelete
}: {
  /** null for a new one */
  start: RecipeStart | null
  /** one logged portion: its name stays, and it is saved for that meal, or into the recipe too */
  once?: { recipe: boolean }
  /** a new one made from a meal of the diary, or offered its foods */
  meal?: FromMeal | undefined
  /**
   * Saves it and leaves; `recipe` when the recipe itself is to change. `replace` are the meal's
   * entries one portion of it is to take the place of, when the person chose that.
   */
  save: (body: RecipeBody, recipe: boolean, replace?: DiaryEntry[]) => Promise<void>
  onDelete?: () => void
}) {
  useFoodNames() // its lines and the picker show foods by them
  const { path, draft, leave } = useDraft()
  const first = firstOf(draft, start, meal)
  const [name, setName] = useState(first.name)
  const [servings, setServings] = useState<number | null>(first.servings)
  const [cooked, setCooked] = useState<number | null>(first.cooked)
  const [ings, setIngs] = useState<Ingredient[]>(first.ings)
  const [source, setSource] = useState('')
  const [from, setFrom] = useState<string | null>(first.from)
  const [unplaced, setUnplaced] = useState<Unplaced[]>(first.unplaced)
  const [importError, setImportError] = useState<string | null>(null)
  const [replace, setReplace] = useState(false)
  // against what is saved, or an empty form: not the draft, which is what was changed before it left
  const [saved] = useState(() => ({ ...firstOf(null, start, meal), source: '' }))
  const changed = !sameForm({ name, servings, cooked, from, ings, unplaced, source: source.trim() }, saved)
  useUnsaved(changed)
  // portions typed or read from a page stay when the meal's foods come in
  const portionsGiven = useRef(first.servings !== 2) // 2 is where an empty form starts
  const givePortions = (v: number | null) => {
    portionsGiven.current = true
    setServings(v)
  }
  const made = madeFrom(meal, ings)
  const swap = made && replace ? replacedEntries(ings, made.entries) : null

  // each by what this person says a cup of it weighs, also when that is said right here
  const { weights } = useFoodWeights()
  const measured = ings.map(i => ({ ...i, basis: measuredBy(i.basis, weights.get(i.foodId)) }))
  const calc = servings ? computeRecipe(measured, servings, cooked) : null
  const patch = (key: string, p: Partial<Ingredient>) => setIngs(s => s.map(x => (x.key === key ? { ...x, ...p } : x)))
  const add = (f: Food, line?: string) => {
    setIngs(s => [...s, ingredientOf(f, uid(), line, weights.get(f.id))])
    if (line) setUnplaced(u => u.filter(x => x.line !== line))
  }

  const addEntries = (es: DiaryEntry[]) => {
    const more = es.flatMap(e => ingredientOfEntry(e, uid()) ?? [])
    setIngs(s => [...s, ...more])
    toast(t('Added {0}', foodsCount(more.length)))
  }
  const takeMeal = (d: RecipeDraft) => {
    setIngs(d.ings)
    setName(n => (n.trim() ? n : d.name))
    // the meal is one portion
    if (!portionsGiven.current) setServings(d.servings)
  }
  const ways = waysOf(path, () => ({ name, servings, cooked, from, ings, unplaced }), changed, addEntries, leave)

  const running = useRef(false)
  const reading = useSave(
    {
      mutationFn: (text: string) => readRecipe(isLink(text) ? { url: text } : { text }),
      onSuccess: d => {
        const { placed, unplaced: left } = placeDraft(d, uid)
        // a name given before, or typed while the page was read, stays
        setName(n => (n.trim() ? n : d.name || n))
        if (d.servings) givePortions(d.servings)
        if (d.url) setFrom(d.url)
        setIngs(s => [...s, ...placed])
        setUnplaced(left)
        setSource('')
        toast(t('Found a food for {0} of {1} lines', placed.length, d.ingredients.length))
      },
      onError: e => setImportError(importErrorText(e))
    },
    running
  )
  const read = () => {
    const text = source.trim()
    if (text.length < 2) return
    setImportError(null)
    reading.save(text)
  }

  const ready = recipeReady(name, servings, ings, calc)
  const saving = useSave(
    {
      mutationFn: async (i: { body: RecipeBody; recipe: boolean; replace?: DiaryEntry[] }) => {
        await save(i.body, i.recipe, i.replace)
        forgetDraft() // one a cancelled scan left: it is saved now
      },
      onError: e => toast(e.message)
    },
    running
  )
  const submit = (recipe: boolean) => {
    if (!ready || !servings) return
    const body = recipeBody(name, servings, cooked, ings, !start && from ? from : undefined)
    saving.save({ body, recipe, replace: swap?.length ? swap : undefined })
  }
  const busy = reading.busy || saving.busy

  const n = numbersOf(calc)
  const details = (
    <RecipeDetails
      once={!!once}
      name={name}
      setName={setName}
      servings={servings}
      setServings={givePortions}
      cooked={cooked}
      setCooked={setCooked}
    />
  )
  return (
    <>
      {!once && details}

      {!start && (!meal || meal.offered) && (
        <ImportBox
          source={source}
          setSource={setSource}
          importError={importError}
          setImportError={setImportError}
          busy={busy}
          read={read}
        />
      )}

      <Section title={t('Ingredients')}>
        {measured.map(i => (
          <IngredientRow
            key={i.key}
            i={i}
            onChange={p => patch(i.key, p)}
            onRemove={() => setIngs(s => s.filter(x => x.key !== i.key))}
          />
        ))}
        <button
          type="button"
          className="lrow tap food-entry food-add-ing"
          onClick={() => foodPickerSheet(f => add(f), '', ways)}
        >
          <span className="lrow-i">
            <Icon name="plus" />
          </span>
          <span className="lrow-m">
            <span className="lrow-t">{t('Add an ingredient')}</span>
          </span>
        </button>
        <MealOffer meal={meal} ings={ings} onUse={takeMeal} />
      </Section>

      {made && <MealSkipped meal={made} />}
      {unplaced.length > 0 && <Unplaced unplaced={unplaced} add={add} setUnplaced={setUnplaced} />}

      {once && details}
      {calc === 'unit' && (
        <p className="muted small food-note" role="alert">
          {t('An amount cannot be worked out in its unit. Pick another unit.')}
        </p>
      )}
      {n && <PortionSummary n={n} />}
      <MissingAmounts ings={ings} />
      {!ings.length && (
        <p className="muted small food-note">{t('Add what goes in, and the numbers per portion show up here.')}</p>
      )}

      {made && <MealReplace meal={made} ings={ings} servings={servings} on={replace} setOn={setReplace} />}
      <SaveButtons
        once={once}
        label={swap?.length ? t('Save and put it in {0}', made?.label ?? '') : undefined}
        busy={busy}
        ready={ready}
        submit={submit}
        onDelete={onDelete}
      />
    </>
  )
}
