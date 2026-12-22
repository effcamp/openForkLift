// Picking a food to put into something: a recipe's ingredient, or a saved meal's food (nutrition's
// FoodPicker). It finds one the ways the diary does: a search, what was used lately, the
// favourites and, for a recipe, the foods of a day's meals (sheets/DiaryPick.tsx), a barcode or a
// label (the editor goes to their screens and comes back, lib/recipe-draft.ts). Opened with the
// words of a recipe line that found no food, it searches them, so a tap or two places it.
import { useState, type ChangeEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { basisOf, defaultAmount, nutrientsFor, amountLabel } from '../lib/food-amount.ts'
import { energyNum } from '../lib/food-labels.ts'
import { listNames } from '../lib/food-name.ts'
import { useFavourites, useFoodPages } from '../lib/food-queries.ts'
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
}

const VIEWS = ['recent', 'favourites', 'diary'] as const
type View = (typeof VIEWS)[number]
const VIEW_NAME: Record<View, () => string> = {
  recent: () => t('Recent'),
  favourites: () => t('Favourites'),
  diary: () => t('From your diary')
}

function FoodRows({ items, pick }: { items: Food[]; pick: (f: Food) => void }) {
  const names = listNames(items)
  return (
    <div className="sect-b food-picker-list">
      {items.map((f, i) => {
        const b = basisOf(f)
        const s = defaultAmount(b)
        const kcal = nutrientsFor(b, s.amount, s.unit)?.energy
        return (
          <button key={f.id} type="button" className="lrow tap food-entry" onClick={() => pick(f)}>
            <span className="lrow-m">
              <span className={'lrow-t' + (names[i]?.fold ? ' food-fold' : '')}>{names[i]?.text ?? f.name}</span>
              <span className="lrow-s">
                {[f.brand, amountLabel(b, s.amount, s.unit, fmtNum)].filter(Boolean).join(' · ')}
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

function Found({ q, pick }: { q: string; pick: (f: Food) => void }) {
  const query = useSettled(q, SEARCH_DELAY_MS)
  const enabled = query.length >= 2 && q.length >= 2
  // an ingredient is not one of the person's searches: not kept among them
  const found = useFoodPages({ q: query, pageSize: 15 }, { enabled })
  if (!enabled) return null
  return (
    <Listed
      items={found.items}
      error={found.error}
      pick={pick}
      empty={<EmptyState icon="magnifier" title={t('No foods found')} text={t('Try fewer or other words.')} />}
    />
  )
}

/** Barcode and Label: each leaves for its screen. */
function Ways({ more, close }: { more: PickMore; close: () => void }) {
  const { barcode, label } = more
  if (!barcode && !label) return null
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
  const [q, setQ] = useState(initial)
  const [view, setView] = useState<View>('recent')
  const words = q.trim()
  const pick = (f: Food) => {
    close()
    onPick(f)
  }
  const { entries } = more
  const views = VIEWS.filter(v => v !== 'diary' || entries)
  return (
    <div className="food-picker">
      <h3>{t('Add an ingredient')}</h3>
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
        <Found q={words} pick={pick} />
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
