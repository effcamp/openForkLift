// Your foods and the catalogue's categories (nutrition's Foods tab: FoodBrowser in browse mode).
// Reached from the add screen with the day and meal it was opened for: tap a food to log it there,
// the pencil to change one of your own. Your foods are in search too; this is where you add,
// change and delete them, and browse the catalogue by group.
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useFood, dayState } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { fmtNum, todayISO } from '../lib/format.js'
import { dayFrom } from '../lib/food-day.ts'
import { amountLabel, basisOf, defaultAmount, nutrientsFor } from '../lib/food-amount.ts'
import { categoryLabel } from '../lib/food-categories.ts'
import { categories, foodsInCategory, myFoods, onLibraryChange } from '../lib/food-library-api.ts'
import { logSheet } from '../components/FoodLog.ts'
import { Button, EmptyState, Icon, Segmented } from '../components/typed.ts'
import type { Food, FoodCategory } from '../types/food.ts'
import './food.css'

type View = 'mine' | 'categories'

function Row({ f, onPick, onEdit }: { f: Food; onPick: (f: Food) => void; onEdit?: (f: Food) => void }) {
  const b = basisOf(f)
  const start = defaultAmount(b)
  const kcal = nutrientsFor(b, start.amount, start.unit)?.energy
  return <div className="lrow food-lib-row">
    <button type="button" className="lrow-m tap food-entry" onClick={() => onPick(f)}>
      <span className="lrow-t">{f.name}</span>
      <span className="lrow-s">{[f.brand, amountLabel(b, start.amount, start.unit, fmtNum)].filter(Boolean).join(' · ')}</span>
    </button>
    <span className="lrow-v">{typeof kcal === 'number' ? fmtNum(Math.round(kcal)) : '–'}</span>
    {onEdit && <button type="button" className="iconbtn" aria-label={t('Edit {0}', f.name)} onClick={() => onEdit(f)}><Icon name="pencil" /></button>}
  </div>
}

/** A list read page by page: the first page on show, "More" for the next. */
function usePaged(load: (page: number) => Promise<{ items: Food[]; hasMore: boolean }>, key: string) {
  const [items, setItems] = useState<Food[] | null>(null)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => onLibraryChange(() => { setPage(1); setVersion(v => v + 1) }), [])
  useEffect(() => { setItems(null); setPage(1) }, [key])
  useEffect(() => {
    let live = true
    load(page).then(r => { if (!live) return; setItems(s => (page === 1 || !s ? r.items : [...s, ...r.items])); setHasMore(r.hasMore); setError(null) },
      e => { if (live) setError((e as Error).message) })
    return () => { live = false }
  }, [key, page, version])
  return { items, hasMore, error, more: () => setPage(p => p + 1) }
}

function List({ list, onPick, onEdit, empty }: { list: ReturnType<typeof usePaged>; onPick: (f: Food) => void; onEdit?: (f: Food) => void; empty: ReactNode }) {
  if (list.error && !list.items) return <div className="muted small food-note">{list.error}</div>
  if (!list.items) return <div className="muted food-loading">{t('Loading…')}</div>
  if (!list.items.length) return <>{empty}</>
  return <div className="sect-b">
    {list.items.map(f => <Row key={f.id} f={f} onPick={onPick} onEdit={onEdit} />)}
    {list.hasMore && <button type="button" className="lrow tap food-more" onClick={list.more}><span className="lrow-t">{t('More')}</span></button>}
  </div>
}

function Mine({ onPick, onEdit, onNew }: { onPick: (f: Food) => void; onEdit: (f: Food) => void; onNew: () => void }) {
  const list = usePaged(myFoods, 'mine')
  return <>
    <Button icon="plus" onClick={onNew}>{t('New food')}</Button>
    <div style={{ height: 12 }} />
    <List list={list} onPick={onPick} onEdit={onEdit}
      empty={<EmptyState icon="list" title={t('No foods of your own yet')} text={t('Add a product the search does not find, from its label.')} />} />
  </>
}

function Categories({ onOpen }: { onOpen: (c: string) => void }) {
  const [list, setList] = useState<FoodCategory[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { categories().then(setList, e => setError((e as Error).message)) }, [])
  if (error) return <div className="muted small food-note">{error}</div>
  if (!list) return <div className="muted food-loading">{t('Loading…')}</div>
  if (!list.length) return <EmptyState icon="grid" title={t('No categories yet')} text={t('The catalogue on this server has no groups.')} />
  return <div className="sect-b">
    {list.map(c => <button key={c.name} type="button" className="lrow tap food-entry" onClick={() => onOpen(c.name)}>
      <span className="lrow-m"><span className="lrow-t">{categoryLabel(c.name)}</span></span>
      <span className="lrow-v">{fmtNum(c.count)}</span>
      <Icon name="chevronRight" className="lrow-c" />
    </button>)}
  </div>
}

function InCategory({ name, onPick }: { name: string; onPick: (f: Food) => void }) {
  const list = usePaged(p => foodsInCategory(name, p), 'cat:' + name)
  return <List list={list} onPick={onPick} empty={<EmptyState icon="magnifier" title={t('No foods found')} />} />
}

export default function FoodLibrary() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const meal = params.get('meal')
  const view: View = params.get('view') === 'categories' ? 'categories' : 'mine'
  const category = view === 'categories' ? params.get('category') : null
  const { day } = useFood(dayState(date))
  const load = useFood(s => s.load)
  useEffect(() => { if (!day) load(date) }, [date])   // the meals to log into

  const keep = new URLSearchParams()
  if (date !== today) keep.set('date', date)
  if (meal) keep.set('meal', meal)
  const qs = keep.toString()
  const back = category ? `/food/library?${new URLSearchParams({ ...Object.fromEntries(keep), view: 'categories' })}` : '/food/add' + (qs ? '?' + qs : '')
  const dayPath = date === today ? '/food' : `/food?date=${date}`
  const go = (p: Record<string, string>) => setParams({ ...Object.fromEntries(keep), ...p })
  const here = new URLSearchParams({ ...Object.fromEntries(keep), view }).toString()

  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const pick = (f: Food) => {
    const b = basisOf(f)
    logSheet({ name: f.name, brand: f.brand, basis: b, start: defaultAmount(b), ref: { foodId: f.id }, sourceKind: 'search' },
      { date, meal, meals, done: () => nav(dayPath, { replace: true }) })
  }

  return <div className="narrow food">
    <div className="hdr">
      <button type="button" className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={category ? t('Categories') : t('Add food')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{category ? categoryLabel(category) : t('Foods')}</h1></div>
    </div>
    {!category && <>
      <Segmented value={view} onChange={v => go(v === 'mine' ? {} : { view: v })}
        options={[{ value: 'mine', label: t('Your foods') }, { value: 'categories', label: t('Categories') }]} />
      <div style={{ height: 14 }} />
    </>}
    {view === 'mine' && <Mine onPick={pick} onEdit={f => nav(`/food/foods/${f.id}?${here}`)} onNew={() => nav(`/food/foods/new?${here}`)} />}
    {view === 'categories' && !category && <Categories onOpen={c => go({ view: 'categories', category: c })} />}
    {category && <InCategory name={category} onPick={pick} />}
  </div>
}
