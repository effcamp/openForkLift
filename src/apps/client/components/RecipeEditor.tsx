// The form of a recipe: its ingredients, how many portions it makes and, if weighed, what it weighs
// cooked. The numbers are worked out from the ingredients as you type (lib/recipe.ts), never typed
// in. A new recipe can start from a recipe page's link or a pasted list of ingredients: the server
// reads it and matches each line to a food; lines it could not place wait below for you to find a
// food for them. Used for a recipe (views/RecipeEdit.tsx) and for what went into one logged portion
// (views/EntryRecipe.tsx).
import { useState, type ChangeEvent, type Dispatch, type SetStateAction } from 'react'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { uid } from '@forklift/core/format'
import { MACROS } from '../lib/food-day.ts'
import { energyNum, energyUnitLabel, macroLabel, macroNum, measureText } from '../lib/food-labels.ts'
import { ALONE } from '../lib/food-queries.ts'
import {
  computeRecipe,
  importErrorText,
  ingredientOf,
  ingredientsOf,
  isLink,
  placeDraft,
  recipeBody,
  type Ingredient
} from '../lib/recipe.ts'
import { trpcClient } from '../lib/trpc.ts'
import { foodPickerSheet } from './FoodPickerSheet.tsx'
import Icon from './Icon.tsx'
import IngredientRow from './IngredientRow.tsx'
import { Button, NumberField, Section, TextArea, TextField } from './ui.tsx'
import type { Food, Recipe, RecipeBody } from '@forklift/contract/food/types'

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
  read: () => Promise<void>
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
        <Button variant="tinted" size="sm" onClick={() => void read()} disabled={busy || source.trim().length < 2}>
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

const recipeReady = (
  name: string,
  servings: number | null,
  ings: Ingredient[],
  calc: ReturnType<typeof computeRecipe> | null
): boolean => !!name.trim() && !!servings && servings > 0 && ings.some(i => i.amount && i.amount > 0) && calc !== 'unit'

// Save (for this meal only, when it is one logged portion), save into the recipe too, delete.
function SaveButtons({
  once,
  busy,
  ready,
  submit,
  onDelete
}: {
  once: { recipe: boolean } | undefined
  busy: boolean
  ready: boolean
  submit: (recipe: boolean) => Promise<void>
  onDelete: (() => void) | undefined
}) {
  return (
    <>
      <div style={{ height: 8 }} />
      <Button variant="primary" onClick={() => void submit(!once)} disabled={busy || !ready}>
        {once ? t('Save for this meal only') : t('Save')}
      </Button>
      {once?.recipe && (
        <>
          <div style={{ height: 10 }} />
          <Button variant="tinted" onClick={() => void submit(true)} disabled={busy || !ready}>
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

export default function RecipeEditor({
  start,
  once,
  save,
  onDelete
}: {
  /** null for a new one */
  start: RecipeStart | null
  /** one logged portion: its name stays, and it is saved for that meal, or into the recipe too */
  once?: { recipe: boolean }
  /** Saves it and leaves; `recipe` when the recipe itself is to change. */
  save: (body: RecipeBody, recipe: boolean) => Promise<void>
  onDelete?: () => void
}) {
  const [name, setName] = useState(start?.name ?? '')
  const [servings, setServings] = useState<number | null>(start?.servings ?? 2)
  const [cooked, setCooked] = useState<number | null>(start?.cookedWeightG ?? null)
  const [ings, setIngs] = useState<Ingredient[]>(() => (start ? ingredientsOf(start) : []))
  const [source, setSource] = useState('')
  const [from, setFrom] = useState<string | null>(null)
  const [unplaced, setUnplaced] = useState<Unplaced[]>([])
  const [busy, setBusy] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)

  const calc = servings ? computeRecipe(ings, servings, cooked) : null
  const patch = (key: string, p: Partial<Ingredient>) => setIngs(s => s.map(x => (x.key === key ? { ...x, ...p } : x)))
  const add = (f: Food, line?: string) => {
    setIngs(s => [...s, ingredientOf(f, uid(), line)])
    if (line) setUnplaced(u => u.filter(x => x.line !== line))
  }

  const read = async () => {
    const text = source.trim()
    if (text.length < 2) return
    setBusy(true)
    setImportError(null)
    try {
      const d = await trpcClient.food.recipes.import.mutate(isLink(text) ? { url: text } : { text }, ALONE)
      const { placed, unplaced: left } = placeDraft(d, uid)
      if (!name.trim() && d.name) setName(d.name)
      if (d.servings) setServings(d.servings)
      if (d.url) setFrom(d.url)
      setIngs(s => [...s, ...placed])
      setUnplaced(left)
      setSource('')
      toast(t('Found a food for {0} of {1} lines', placed.length, d.ingredients.length))
    } catch (e) {
      setImportError(importErrorText(e as { status?: number; code?: string; message?: string }))
    } finally {
      setBusy(false)
    }
  }

  const ready = recipeReady(name, servings, ings, calc)
  const submit = async (recipe: boolean) => {
    if (!ready || !servings) return
    setBusy(true)
    try {
      await save(recipeBody(name, servings, cooked, ings, !start && from ? from : undefined), recipe)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const n = calc && calc !== 'unit' ? calc : null
  const details = (
    <RecipeDetails
      once={!!once}
      name={name}
      setName={setName}
      servings={servings}
      setServings={setServings}
      cooked={cooked}
      setCooked={setCooked}
    />
  )
  return (
    <>
      {!once && details}

      {!start && (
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
        {ings.map(i => (
          <IngredientRow
            key={i.key}
            i={i}
            onChange={p => patch(i.key, p)}
            onRemove={() => setIngs(s => s.filter(x => x.key !== i.key))}
          />
        ))}
        <button type="button" className="lrow tap food-entry food-add-ing" onClick={() => foodPickerSheet(f => add(f))}>
          <span className="lrow-i">
            <Icon name="plus" />
          </span>
          <span className="lrow-m">
            <span className="lrow-t">{t('Add an ingredient')}</span>
          </span>
        </button>
      </Section>

      {unplaced.length > 0 && <Unplaced unplaced={unplaced} add={add} setUnplaced={setUnplaced} />}

      {once && details}
      {calc === 'unit' && (
        <p className="muted small food-note" role="alert">
          {t('An amount cannot be worked out in its unit. Pick another unit.')}
        </p>
      )}
      {n && <PortionSummary n={n} />}
      {!ings.length && (
        <p className="muted small food-note">{t('Add what goes in, and the numbers per portion show up here.')}</p>
      )}

      <SaveButtons once={once} busy={busy} ready={ready} submit={submit} onDelete={onDelete} />
    </>
  )
}
