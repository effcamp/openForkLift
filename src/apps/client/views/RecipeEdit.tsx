// A recipe: its ingredients, how many portions it makes and, if weighed, what it weighs cooked
// (nutrition's recipes/[id] page). The numbers are worked out from the ingredients as you type
// (lib/recipe.ts), never typed in. A new recipe can start from a recipe page's link or a pasted
// list of ingredients: the server reads it and matches each line to a food; lines it could not
// place wait below for you to find a food for them.
import { useState, type ChangeEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, uid } from '@forklift/core/format'
import { unitName, unitOptions } from '../lib/food-amount.ts'
import { MACROS } from '../lib/food-day.ts'
import { energyNum, energyUnitLabel, macroLabel, macroNum, measureText } from '../lib/food-labels.ts'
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
import { ALONE, ONCE, createRecipe, deleteRecipe, updateRecipe } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import { confirmSheet } from '../sheets.tsx'
import { foodPickerSheet } from '../components/FoodPickerSheet.tsx'
import Icon from '../components/Icon.tsx'
import { Button, MenuButton, NumberField, Section, TextArea, TextField } from '../components/ui.tsx'
import type { Food, Recipe } from '@forklift/contract/food/types'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

function IngredientRow({
  i,
  onChange,
  onRemove
}: {
  i: Ingredient
  onChange: (p: Partial<Ingredient>) => void
  onRemove: () => void
}) {
  const units = unitOptions(i.basis)
  if (!units.some(o => o.value === i.unit)) units.unshift({ value: i.unit, label: unitName(i.unit) })
  return (
    <div className="lrow food-ing">
      <span className="lrow-m">
        <span className="lrow-t">{i.name}</span>
        {(i.line || i.brand) && (
          <span className="lrow-s">{[i.line ? `“${i.line}”` : null, i.brand].filter(Boolean).join(' · ')}</span>
        )}
        <span className="food-ing-amt">
          <NumberField
            value={i.amount}
            nullable
            onChange={v => onChange({ amount: v })}
            aria-label={t('Amount of {0}', i.name)}
            className="food-form-n"
          />
          <MenuButton title={t('Unit')} value={i.unit} options={units} onChange={u => onChange({ unit: u })} />
        </span>
        {!i.amount && <span className="lrow-s food-miss">{t('Set an amount')}</span>}
      </span>
      <button type="button" className="iconbtn" aria-label={t('Remove {0}', i.name)} onClick={onRemove}>
        <Icon name="trash" />
      </button>
    </div>
  )
}

function Editor({ recipe, back }: { recipe: Recipe | null; back: string }) {
  const nav = useNavigate()
  const [name, setName] = useState(recipe?.name ?? '')
  const [servings, setServings] = useState<number | null>(recipe?.servings ?? 2)
  const [cooked, setCooked] = useState<number | null>(recipe?.cookedWeightG ?? null)
  const [ings, setIngs] = useState<Ingredient[]>(() => (recipe ? ingredientsOf(recipe) : []))
  const [source, setSource] = useState('')
  const [from, setFrom] = useState<string | null>(null)
  const [unplaced, setUnplaced] = useState<{ line: string; query: string }[]>([])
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

  const ready =
    !!name.trim() && !!servings && servings > 0 && ings.some(i => i.amount && i.amount > 0) && calc !== 'unit'
  const save = async () => {
    if (!ready) return
    setBusy(true)
    try {
      const body = recipeBody(name, servings!, cooked, ings, !recipe && from ? from : undefined)
      if (recipe) await updateRecipe(recipe.id, body)
      else await createRecipe(body)
      toast(recipe ? t('Saved') : t('Recipe saved'))
      nav(back, { replace: true })
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const remove = () =>
    confirmSheet({
      title: t('Delete this recipe?'),
      message: t('Days you logged it on keep their numbers.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        try {
          await deleteRecipe(recipe!.id)
          toast(t('Deleted'))
          nav(back, { replace: true })
        } catch (e) {
          toast((e as Error).message)
        }
      }
    })

  const n = calc && calc !== 'unit' ? calc : null
  const partial = n && MACROS.some(c => n.flags[c] === 'partial')
  return (
    <>
      <Section footer={t('The cooked weight is optional. With it, a portion is worked out from what the pot weighs.')}>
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

      {!recipe && (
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

      {unplaced.length > 0 && (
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
      )}

      {calc === 'unit' && (
        <p className="muted small food-note" role="alert">
          {t('An amount cannot be worked out in its unit. Pick another unit.')}
        </p>
      )}
      {n && (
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
      )}
      {!ings.length && (
        <p className="muted small food-note">{t('Add what goes in, and the numbers per portion show up here.')}</p>
      )}

      <div style={{ height: 8 }} />
      <Button variant="primary" onClick={save} disabled={busy || !ready}>
        {t('Save')}
      </Button>
      {recipe && (
        <>
          <div style={{ height: 10 }} />
          <Button variant="ghost" icon="trash" onClick={remove} disabled={busy}>
            {t('Delete')}
          </Button>
        </>
      )}
    </>
  )
}

export default function RecipeEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  const back = '/food/library' + (params.toString() ? '?' + params.toString() : '?view=recipes')
  const { data: recipe = null, error } = useQuery(
    trpc.food.recipes.get.queryOptions({ id: id ?? '' }, { ...ONCE, enabled: !isNew, select: r => r.recipe })
  )

  return (
    <div className="narrow food">
      <div className="hdr">
        <button type="button" className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={t('Recipes')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{isNew ? t('New recipe') : (recipe?.name ?? t('Recipe'))}</h1>
        </div>
      </div>
      {error && <div className="card food-error">{error.message}</div>}
      {!isNew && !recipe && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {(isNew || recipe) && <Editor key={recipe?.id ?? 'new'} recipe={recipe} back={back} />}
    </div>
  )
}
