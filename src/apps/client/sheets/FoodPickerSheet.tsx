// Picking a food to put into something: a recipe's ingredient, a saved meal's food or the pantry (nutrition's
// FoodPicker). It finds one the ways the diary does: a search, what was used lately, the pantry, the
// favourites and, for a recipe, the foods of a day's meals (sheets/DiaryPick.tsx), a barcode or a
// label (the editor goes to their screens and comes back, lib/recipe-draft.ts). Opened with the
// words of a recipe line that found no food, it searches them, so a tap or two places it.
import { useState, type ChangeEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useFoodNames, useShownNames } from '../store/useFoodNames.ts'
import { useFoodWeights } from '../store/useFoodWeights.ts'
import { usePantry } from '../store/usePantry.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { basisOf, defaultAmount, nutrientsFor, amountLabel } from '../lib/food-amount.ts'
import { energyNum } from '../lib/food-labels.ts'
import { calledText } from '../lib/food-names.ts'
import { listNames } from '../lib/food-name.ts'
import { inPantryLike } from '../lib/food-pantry.ts'
import { measuredBy } from '../lib/food-weights.ts'
import { useFavourites, useFoodPages, withNamed } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { useSettled } from '../lib/use-settled.ts'
import EmptyState from '../components/EmptyState.tsx'
import { Button, SearchField } from '../components/ui.tsx'
import DiaryPick from './DiaryPick.tsx'
import type { DiaryEntry, Food } from '@forklift/contract/food/types'

const SEARCH_DELAY_MS = 250

/** The ways besides a search, where the editor has them. */
export interface PickMore {
  /** foods of the diary, at the amounts logged */
  entries?: (entries: DiaryEntry[]) => void
  /** a barcode, scanned or typed on its screen */
  barcode?: () => void
  /** a label, photographed for a new food: the button the photo's menu hangs from, and what closes this sheet */
  label?: (button: HTMLElement, close: () => void) => void
  /** a food that is in no list: its form */
  create?: () => void
  /** what the sheet is for, when it is not an ingredient */
  title?: string
  /** false where the pantry is what it is picked for */
  pantry?: boolean
}

const VIEWS = ['recent', 'pantry', 'favourites', 'diary'] as const
type View = (typeof VIEWS)[number]
const VIEW_NAME: Record<View, () => string> = {
  recent: () => t('Recent'),
  pantry: () => t('Pantry'),
  favourites: () => t('Favourites'),
  diary: () => t('From your diary')
}

function FoodRows({ items, pick }: { items: Food[]; pick: (f: Food) => void }) {
  const names = listNames(items, useShownNames())
  const { weights } = useFoodWeights()
  return (
    <div className="sect-b food-picker-list">
      {items.map((f, i) => {
        const b = measuredBy(basisOf(f), weights.get(f.id))
        const s = defaultAmount(b)
        const kcal = nutrientsFor(b, s.amount, s.unit)?.energy
        return (
          <button key={f.id} type="button" className="lrow tap food-entry" onClick={() => pick(f)}>
            <span className="lrow-m">
              <span className={'lrow-t' + (names[i]?.fold ? ' food-name' : '')}>{names[i]?.text ?? f.name}</span>
              <span className="lrow-s">
                {[
                  calledText(f, names[i]?.text ?? f.name),
                  names[i]?.real,
                  f.brand,
                  amountLabel(b, s.amount, s.unit, fmtNum)
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="lrow-v">{typeof kcal === 'number' ? energyNum(kcal) : '–'}</span>
          </button>
        )
      })}
    </div>
  )
}

/** A list, or that it is loading, failed, or is empty. */
function Listed({
  items,
  error,
  empty,
  pick
}: {
  items: Food[] | undefined
  error: { message: string } | null
  empty: ReactNode
  pick: (f: Food) => void
}) {
  if (items?.length) return <FoodRows items={items} pick={pick} />
  if (items) return <>{empty}</>
  if (error) return <div className="muted small food-note">{error.message}</div>
  return <div className="muted food-loading">{t('Loading…')}</div>
}

function Recent({ pick }: { pick: (f: Food) => void }) {
  const { data, error } = useQuery(trpc.food.foods.recent.queryOptions(undefined, { select: r => r.items }))
  return (
    <Listed
      items={data}
      error={error}
      pick={pick}
      empty={<div className="muted small food-note">{t('What you log or put in a recipe shows up here.')}</div>}
    />
  )
}

function Favourites({ pick }: { pick: (f: Food) => void }) {
  const { data, error } = useFavourites()
  return (
    <Listed
      items={data}
      error={error}
      pick={pick}
      empty={
        <div className="muted small food-note">{t('No favourites yet. Tap the star on a food to keep it here.')}</div>
      }
    />
  )
}

function Pantry({ pick }: { pick: (f: Food) => void }) {
  const { home, known, error } = usePantry()
  return (
    <Listed
      items={known || home.length ? home.map(r => r.food) : undefined}
      error={error}
      pick={pick}
      empty={
        <div className="muted small food-note">
          {t('Nothing in your pantry yet. Put things there from Food, Foods, Pantry.')}
        </div>
      }
    />
  )
}

function Found({ q, pick, pantry }: { q: string; pick: (f: Food) => void; pantry: boolean }) {
  const query = useSettled(q, SEARCH_DELAY_MS)
  const enabled = query.length >= 2 && q.length >= 2
  // an ingredient is not one of the person's searches: not kept among them
  const found = useFoodPages({ q: query, pageSize: 15 }, { enabled })
  // what is at home comes first, and once
  const names = useShownNames()
  const atHome = inPantryLike(usePantry(pantry).home, pantry ? q : '', names)
  if (!enabled) return null
  const others = withNamed(found.items, names, q)?.filter(f => !atHome.some(x => x.id === f.id))
  return (
    <>
      {atHome.length > 0 && (
        <>
          <h2 className="sect-t">{t('In your pantry')}</h2>
          <FoodRows items={atHome} pick={pick} />
          <div style={{ height: 12 }} />
        </>
      )}
      <Listed
        items={others}
        error={found.error}
        pick={pick}
        empty={
          atHome.length ? null : (
            <EmptyState icon="magnifier" title={t('No foods found')} text={t('Try fewer or other words.')} />
          )
        }
      />
    </>
  )
}

/** Barcode and Label: each leaves for its screen. */
function Ways({ more, close }: { more: PickMore; close: () => void }) {
  const { barcode, label, create } = more
  if (!barcode && !label && !create) return null
  return (
    <div className="food-pick-ways">
      {barcode && (
        <Button
          variant="tinted"
          size="sm"
          icon="barcode"
          onClick={() => {
            close()
            barcode()
          }}
        >
          {t('Scan a barcode')}
        </Button>
      )}
      {label && (
        <Button variant="tinted" size="sm" icon="camera" onClick={e => label(e.currentTarget, close)}>
          {t('Scan a label')}
        </Button>
      )}
      {create && (
        <Button
          variant="tinted"
          size="sm"
          icon="plus"
          onClick={() => {
            close()
            create()
          }}
        >
          {t('New food')}
        </Button>
      )}
    </div>
  )
}

function Picker({
  initial,
  onPick,
  more,
  close
}: {
  initial: string
  onPick: (f: Food) => void
  more: PickMore
  close: () => void
}) {
  useFoodNames() // every part shows foods by them
  const [q, setQ] = useState(initial)
  const [view, setView] = useState<View>('recent')
  const words = q.trim()
  const pick = (f: Food) => {
    close()
    onPick(f)
  }
  const { entries } = more
  const withPantry = more.pantry !== false
  const views = VIEWS.filter(v => (v !== 'diary' || entries) && (v !== 'pantry' || withPantry))
  return (
    <div className="food-picker">
      <h3>{more.title ?? t('Add an ingredient')}</h3>
      <Ways more={more} close={close} />
      {/* .picker-search: the field stays at the top while the sheet, the only thing that scrolls, moves under it */}
      <div className="picker-search">
        <SearchField
          value={q}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value)}
          onClear={() => setQ('')}
          placeholder={t('Search foods')}
          aria-label={t('Search foods')}
          // the keyboard would cover the recent foods: only a line to place starts typed in
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the sheet opened to search these words
          autoFocus={!!initial}
          enterKeyHint="search"
        />
      </div>
      {words ? (
        <Found q={words} pick={pick} pantry={withPantry} />
      ) : (
        <>
          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a strip of chips, as everywhere in the app */}
          <div className="chips food-strip" role="group" aria-label={t('Show')}>
            {views.map(v => (
              <button
                key={v}
                type="button"
                className={'chip nocap' + (v === view ? ' on' : '')}
                aria-pressed={v === view}
                onClick={() => setView(v)}
              >
                {VIEW_NAME[v]()}
              </button>
            ))}
          </div>
          {view === 'recent' && <Recent pick={pick} />}
          {view === 'pantry' && <Pantry pick={pick} />}
          {view === 'favourites' && <Favourites pick={pick} />}
          {view === 'diary' && entries && (
            <DiaryPick
              onAdd={es => {
                close()
                entries(es)
              }}
            />
          )}
        </>
      )}
    </div>
  )
}

/** Opens it; `initial` is the words to search first, `more` the ways besides a search. */
export function foodPickerSheet(onPick: (f: Food) => void, initial = '', more: PickMore = {}): void {
  useUI
    .getState()
    .openSheet((close: () => void) => <Picker initial={initial} onPick={onPick} more={more} close={close} />)
}
