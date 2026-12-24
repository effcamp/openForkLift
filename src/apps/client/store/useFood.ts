// The part of food this device keeps itself: diary writes made without a connection, which wait in
// an outbox (lib/food-outbox.ts) until the server answers, and the person's units, remembered for
// the first screen after a restart. What the server owns is read with TanStack Query
// (lib/food-queries.ts); useFoodDay puts the two together, a day with what waits on top.
// The diary's writes are here too, since each of them may have to wait.
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { DEFAULT_PREFS, prefsOf, setFoodPrefs, type FoodPrefs } from '@forklift/core/food-prefs'
import { t } from '@forklift/core/i18n'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient, type AppRouterInputs } from '../lib/trpc.ts'
import { keepDay } from '../lib/food-days.ts'
import { basisOf } from '../lib/food-amount.ts'
import { againOf, frozenOf, sameNumbers } from '../lib/food-copy.ts'
import {
  ALONE,
  setTargets,
  dayQuery,
  daysChanged,
  diaryChanged,
  shoppingChanged,
  targetsChanged,
  targetsQuery,
  userQuery
} from '../lib/food-queries.ts'
import {
  datesOf,
  enqueueAdd,
  enqueueDelete,
  enqueueUpdate,
  flush,
  isOffline,
  isPending,
  isRefused,
  loadOutbox,
  PENDING,
  pendingEntry,
  saveOutbox,
  sentAgo,
  settle,
  waitingDay,
  withPending,
  type OutboxItem
} from '../lib/food-outbox.ts'
import { foodOwner, foodTurn, onFoodOwner } from '../lib/food-waiting.ts'
import { basisNow, flushWeights, weightWaits, weightsSent } from './useFoodWeights.ts'
import type {
  DayTargets,
  DiaryDay,
  DiaryEntry,
  EntryPatch,
  Food,
  FoodUser,
  NewEntry,
  NutritionBasis,
  RecipeBody,
  SavedMeal,
  TargetsInfo
} from '@forklift/contract/food/types'

interface FoodState {
  /** kcal or kJ, metric or imperial, as last read (or remembered on this device) */
  prefs: FoodPrefs
  /** Diary writes waiting for the server, oldest first (lib/food-outbox.ts). */
  outbox: OutboxItem[]
  /**
   * What the waiting foods sent since the app started became, by their key: an Undo or a sheet opened
   * before that still has the waiting one's id, and a day read before they are off the list has both.
   */
  sent: ReadonlyMap<string, string>
  /** What the server refused once it was sent, as it was typed; kept on this device until the person has seen it. */
  refused: OutboxItem[]
  clearRefused: () => void
}

// ------------------------------------------------------------------ the units --

// The settings are remembered on this device, so the first screen after a restart shows the
// person's units before nutrition's user is read again.
const PREFS_KEY = 'forklift_food_prefs'
function rememberedPrefs(): FoodPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY)
    if (raw) return prefsOf(JSON.parse(raw) as Parameters<typeof prefsOf>[0])
  } catch {
    /* nothing usable remembered */
  }
  return DEFAULT_PREFS
}
function remember(p: FoodPrefs): void {
  try {
    globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify({ energyUnit: p.energyUnit, unitSystem: p.unitSystem }))
  } catch {
    /* private mode */
  }
}
const startPrefs = rememberedPrefs()
setFoodPrefs(startPrefs)

export const useFood = create<FoodState>(set => ({
  prefs: startPrefs,
  outbox: loadOutbox(),
  sent: new Map(),
  refused: loadOutbox('refused'),
  clearRefused() {
    saveOutbox([], 'refused')
    set({ refused: [] })
  }
}))

function takePrefs(user: FoodUser): void {
  const prefs = prefsOf(user)
  const was = useFood.getState().prefs
  setFoodPrefs(prefs)
  remember(prefs)
  if (JSON.stringify(prefs) !== JSON.stringify(was)) useFood.setState({ prefs })
}

// What the server answers is also kept here: the units, and the days for the next start without a
// connection. An answer to a day says the server is there, so what waits is sent.
const DAY = trpc.food.diary.day.pathKey()[0].join('.')
const TARGETS = trpc.food.targets.get.pathKey()[0].join('.')
const ME = trpc.food.me.get.pathKey()[0].join('.')
queryClient.getQueryCache().subscribe(e => {
  if (e.type !== 'updated' || e.action.type !== 'success') return
  const [path, about] = e.query.queryKey as [unknown, { input?: { date?: string } }?]
  if (!Array.isArray(path) || path[0] !== 'food') return
  const { data } = e.query.state
  const of = path.join('.')
  const date = about?.input?.date
  if (of === ME) takePrefs((data as { user: FoodUser }).user)
  else if (of === DAY && date) {
    keepDay(date, { day: data as DiaryDay })
    if (useFood.getState().outbox.length) void flushOutbox()
  } else if (of === TARGETS && date) keepDay(date, { info: data as TargetsInfo })
})

/**
 * The person's food settings, for a screen that shows energy or amounts: re-renders when
 * they change, and reads nutrition's user if nothing has yet.
 */
export function useFoodPrefs(): FoodPrefs {
  useQuery(userQuery())
  return useFood(s => s.prefs)
}

/** Changes kcal or kJ, metric or imperial, and settings; each setting given replaces that one whole. */
export async function patchMe(body: AppRouterInputs['food']['me']['update']): Promise<FoodUser> {
  const r = await trpcClient.food.me.update.mutate(body)
  queryClient.setQueryData(trpc.food.me.get.queryKey(), r)
  if (body.settings) {
    // the meals change what a day reads like
    if (body.settings.mealSlots) void daysChanged()
    if (body.settings.mealSlots || body.settings.mealPlan) shoppingChanged()
    // training days, the body, the pace: what the targets and the check-in are worked out from
    await targetsChanged()
  }
  return r.user
}
type Settings = NonNullable<AppRouterInputs['food']['me']['update']['settings']>
export const patchSettings = (settings: Settings) => patchMe({ settings })

/** New targets from a day on, with the settings that go with them, if any. */
export async function saveTargets(from: string, targets: DayTargets, settings?: Settings): Promise<void> {
  await setTargets(from, targets)
  try {
    if (settings) await patchSettings(settings)
    else await targetsChanged()
  } catch (e) {
    void targetsChanged() // the targets themselves were saved
    throw e
  }
}

// -------------------------------------------------------------------- reading --

/** One day of the diary with what waits to be sent on top, or null until it is read. */
export function useDiaryDay(date: string): DiaryDay | null {
  const day = useQuery(dayQuery(date)).data ?? null
  const outbox = useFood(s => s.outbox)
  const sent = useFood(s => s.sent)
  return useMemo(() => withPending(day, outbox, date, sent), [day, outbox, date, sent])
}

export interface FoodDay {
  /** null: nothing is known of it, not even something of it that waits here */
  day: DiaryDay | null
  /** Whether the server's day was ever read: if not, `day` has only what waits on this device. */
  read: boolean
  targets: DayTargets | null
  /** Whether the targets were read: without them, null only means "not known yet". */
  targetsKnown: boolean
  /** a training day (true), a rest day (false) or neither (null), and what that adds to the energy */
  training: TargetsInfo['day'] | null
  loading: boolean
  error: string | null
  reload: () => void
}

/** One day and its targets. The last copy stays on screen while they are read again. */
export function useFoodDay(date: string): FoodDay {
  const q = useQuery(dayQuery(date))
  const info = useQuery(targetsQuery(date)).data
  const read = useDiaryDay(date)
  const outbox = useFood(s => s.outbox)
  // the names of the meals, if this device has them: not asked for here
  const slots = useQuery({ ...userQuery(), enabled: false }).data?.settings.mealSlots
  const waits = useMemo(() => (read ? null : waitingDay(outbox, date, slots)), [read, outbox, date, slots])
  return {
    day: read ?? waits,
    read: !!read,
    targets: info?.current ?? null,
    targetsKnown: info !== undefined,
    training: info?.day ?? null,
    loading: q.isFetching,
    error: !q.error
      ? null
      : q.data && isOffline(q.error)
        ? t('You are offline. This is the day as this device last saw it.')
        : q.error.message,
    reload: () => void q.refetch()
  }
}

// --------------------------------------------------------------------- outbox --

const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
const nameOf = (e: NewEntry) => e.custom?.name ?? e.snapshot?.name ?? t('Food')

// `whose`: a write belongs to who was signed in as it was made. The answer to one may come after another signed in.
const outboxOf = (whose: string) => (whose === foodOwner() ? useFood.getState().outbox : loadOutbox('outbox', whose))
const setOutbox = (outbox: OutboxItem[], whose: string) => {
  saveOutbox(outbox, 'outbox', whose)
  if (whose === foodOwner()) useFood.setState({ outbox })
}
const wait = (whose: string, fn: (list: OutboxItem[]) => OutboxItem[]) => {
  setOutbox(fn(outboxOf(whose)), whose)
  schedule()
}

let flushing: Promise<void> | null = null
let timer: ReturnType<typeof setTimeout> | null = null
// while something waits, try again every half minute; going online or back to the app tries at once
function schedule() {
  if (timer || !useFood.getState().outbox.length) return
  timer = setTimeout(() => {
    timer = null
    void flushOutbox()
  }, 30_000)
}
const asSent = (e: DiaryEntry): DiaryEntry => {
  const id = isPending(e.id) ? useFood.getState().sent.get(e.id.slice(PENDING.length)) : undefined
  return id ? { ...e, id } : e
}
const changeWaits = (id: string) => useFood.getState().outbox.some(x => x.op === 'update' && x.id === id)

// The key makes a write that is sent twice (its answer was lost) count once on the server. A nutrient
// nobody knows is undefined in the app's maps and simply absent in what is sent.
type Update = AppRouterInputs['food']['diary']['update']
const patchBody = (p: EntryPatch, id: string, agoMs?: number) =>
  ({ ...p, id, ...(agoMs === undefined ? {} : { agoMs }) }) as Update
const addBody = (e: NewEntry, key: string) => ({ ...e, key }) as AppRouterInputs['food']['diary']['add']
/** A food whose cup the server has not heard of yet: it goes when that has arrived, and holds up none of the others. */
const measuredLater = (x: OutboxItem): boolean =>
  x.op === 'add'
    ? !!x.body.foodId && weightWaits(x.body.foodId)
    : x.op === 'update' && !!x.patch.unit && weightWaits(null)
const send = async (x: OutboxItem, made: Map<string, DiaryEntry>, signal: AbortSignal) => {
  const { diary } = trpcClient.food
  if (measuredLater(x)) throw Object.assign(new Error('its weight waits'), { status: 500 })
  const how = { ...ALONE, signal } // on its own: a batch goes on for as long as one call in it does
  if (x.op === 'add') {
    const { entry } = await diary.add.mutate(addBody(x.body, x.key), how)
    // one that was taken back: the key says which entry the server has for it, or makes it now
    if (x.gone) await diary.remove.mutate({ id: entry.id }, how)
    else {
      made.set(x.key, entry)
      // at once, as a day can be read while the next ones are still being sent
      useFood.setState(s => ({ sent: new Map([...s.sent, [x.key, entry.id]]) }))
    }
  }
  // with its age: the server keeps a newer change, made on another device
  else if (x.op === 'update') await diary.update.mutate(patchBody(x.patch, x.id, sentAgo(x)), how)
  else await diary.remove.mutate({ id: x.id }, how)
}

/** Keeps what the server refused, unless it was deleted or changed again here meanwhile. */
function keepRefused(items: OutboxItem[], whose: string) {
  const wanted = new Set(outboxOf(whose).flatMap(x => (x.op === 'add' && x.gone ? [] : [x.key])))
  const fresh = items.filter(x => wanted.has(x.key))
  if (!fresh.length) return
  const keys = new Set(fresh.map(x => x.key))
  const here = whose === foodOwner()
  const before = here ? useFood.getState().refused : loadOutbox('refused', whose)
  const refused = [...before.filter(x => !keys.has(x.key)), ...fresh]
  saveOutbox(refused, 'refused', whose)
  if (here) useFood.setState({ refused })
}

/** Sends what waits, if the server answers. */
export function flushOutbox(): Promise<void> {
  flushing ??= (async () => {
    const list = useFood.getState().outbox
    const turn = foodTurn()
    if (!turn || !list.length) return
    if (weightWaits(null)) await flushWeights()
    const made = new Map<string, DiaryEntry>()
    const r = await flush(list, x => send(x, made, turn.signal))
    const done = [...r.sent, ...r.refused]
    keepRefused(r.refused, turn.whose)
    // off the list once the days have them, or the food would be gone from the screen in between
    if (done.length) await diaryChanged(...done.flatMap(datesOf))
    const left = settle(outboxOf(turn.whose), r, made, newKey)
    setOutbox(left, turn.whose)
    schedule()
  })().finally(() => {
    flushing = null
  })
  return flushing
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushOutbox())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushOutbox()
  })
}
queueMicrotask(() => void flushOutbox())
onFoodOwner(() => {
  useFood.setState({ outbox: loadOutbox(), refused: loadOutbox('refused') })
  void Promise.resolve(flushing).then(flushOutbox)
})

// --------------------------------------------------------------------- writing --

/** Logs one food; without a connection it waits in the outbox and a waiting entry comes back. */
async function log(e: NewEntry, name?: string, basis?: NutritionBasis, whose = foodOwner()): Promise<DiaryEntry> {
  const key = newKey()
  try {
    if (whose !== foodOwner()) throw new Error('another account') // waits for its own
    if (e.foodId && weightWaits(e.foodId) && !(await weightsSent())) throw new Error('its weight waits')
    if (whose !== foodOwner()) throw new Error('another account')
    return (await trpcClient.food.diary.add.mutate(addBody(e, key))).entry
  } catch (err) {
    if (!isOffline(err)) throw err
    const list = enqueueAdd(outboxOf(whose), e, name ?? nameOf(e), key, basis)
    wait(whose, () => list)
    return pendingEntry(list[list.length - 1] as Extract<OutboxItem, { op: 'add' }>)
  }
}

/** A recipe made differently that day, logged from the recipe as `entry`: made that way again. Null when it was not, or can't be. */
async function madeAgain(was: DiaryEntry, entry: DiaryEntry): Promise<DiaryEntry | null> {
  const { made } = was.snapshot
  if (!made) return null
  const ingredients = made.ingredients.flatMap(({ foodId, snapshot, amount, unit }) => {
    const id = foodId ?? snapshot.foodId
    return id ? [{ foodId: id, amount, unit }] : []
  })
  try {
    return await diary.remake(entry, { ...made, ingredients })
  } catch {
    return null // its numbers are not the ones it had, so restore goes on with those
  }
}

/** The diary's writes. Each resolves once the days on screen show it. */
export const diary = {
  /**
   * `name` is what the entry shows while it waits for a connection, and `basis` what its amount is
   * measured in: without it, a waiting food cannot go into a recipe.
   */
  async add(e: NewEntry, name?: string, basis?: NutritionBasis): Promise<DiaryEntry> {
    const entry = await log(e, name, basis)
    if (!isPending(entry.id)) await diaryChanged(e.date)
    return entry
  },
  /** Several foods, one after the other (describe your meal), then the days are read once. */
  async addMany(list: NewEntry[], foods?: { name: string; basis: NutritionBasis }[]): Promise<void> {
    const logged: string[] = []
    const whose = foodOwner()
    try {
      for (const [i, e] of list.entries())
        if (!isPending((await log(e, foods?.[i]?.name, foods?.[i]?.basis, whose)).id)) logged.push(e.date)
    } finally {
      if (logged.length) await diaryChanged(...logged)
    }
  },
  async update(shown: DiaryEntry, patch: EntryPatch): Promise<void> {
    const e = asSent(shown)
    const at = Date.now()
    const whose = foodOwner()
    const later = () => wait(whose, list => enqueueUpdate(list, e, patch, newKey(), at))
    if (isPending(e.id)) return later()
    // sent past one that waits, this one would make that one too old for the server: they go together
    if (changeWaits(e.id)) {
      later()
      await flushing
      return flushOutbox()
    }
    try {
      if (patch.unit && weightWaits(e.foodId) && !(await weightsSent())) throw new Error('its weight waits')
      if (whose !== foodOwner()) throw new Error('another account')
      const { entry } = await trpcClient.food.diary.update.mutate(patchBody(patch, e.id))
      await diaryChanged(e.date, entry.date)
    } catch (err) {
      if (!isOffline(err)) throw err
      later()
    }
  },
  /** What went into a logged recipe this time. Needs a connection: the server works its numbers out. */
  async remake(e: DiaryEntry, r: Pick<RecipeBody, 'servings' | 'cookedWeightG' | 'ingredients'>): Promise<DiaryEntry> {
    const { servings, cookedWeightG, ingredients } = r
    await weightsSent()
    if (changeWaits(e.id)) await flushOutbox() // it was made before this one
    const { entry } = await trpcClient.food.diary.update.mutate({
      id: e.id,
      recipe: { servings, cookedWeightG, ingredients }
    })
    await diaryChanged(e.date)
    return entry
  },
  async remove(shown: DiaryEntry): Promise<void> {
    const e = asSent(shown)
    const whose = foodOwner()
    const later = () => wait(whose, list => enqueueDelete(list, e, newKey()))
    if (isPending(e.id)) return later()
    try {
      await trpcClient.food.diary.remove.mutate({ id: e.id })
      await diaryChanged(e.date)
    } catch (err) {
      if (!isOffline(err)) throw err
      later()
    }
  },
  /** Several entries (Undo after a copy), then their days are read once. */
  async removeMany(list: DiaryEntry[]): Promise<void> {
    try {
      for (const e of list) await trpcClient.food.diary.remove.mutate({ id: e.id })
    } finally {
      await diaryChanged(...list.map(e => e.date))
    }
  },
  /** Logs a deleted entry again, as it was. */
  async restore(e: DiaryEntry): Promise<DiaryEntry> {
    const whose = foodOwner()
    const asItWas = () => diary.add(frozenOf(e), e.name, basisOf(e.snapshot))
    let entry: DiaryEntry
    try {
      entry = await diary.add(againOf(e), e.name, basisOf(e.snapshot))
    } catch (err) {
      // the food can't be measured that way any more: a cup whose weight was forgotten, or that was taken as grams
      if (!e.foodId || !isRefused(err) || whose !== foodOwner()) throw err
      return asItWas()
    }
    if (!(e.recipeId ?? e.foodId) || isPending(entry.id)) return entry
    const same = (e.recipeId ? await madeAgain(e, entry) : null) ?? entry
    if (sameNumbers(same, e) || whose !== foodOwner()) return same
    // the food, the recipe or a food in it was changed or deleted since: this portion keeps what it was logged with
    await diary.remove(entry)
    return asItWas()
  },
  /** The same entry again, next to it. */
  async duplicate(e: DiaryEntry): Promise<DiaryEntry> {
    const { entry } = await trpcClient.food.diary.duplicate.mutate({ id: e.id, key: newKey() })
    await diaryChanged(e.date)
    return entry
  },
  /** Copies a meal, or a whole day when no meal is given, into `toDate`. */
  async copy(c: { fromDate: string; toDate: string; fromMeal?: string; toMeal?: string }): Promise<DiaryEntry[]> {
    const { entries } = await trpcClient.food.diary.copy.mutate({ ...c, key: newKey() })
    await diaryChanged(c.toDate)
    return entries
  },
  /** Eat again: a food logged before, at the portion logged last time. */
  async logLast(f: Food, date: string, mealSlot: string): Promise<DiaryEntry | null> {
    if (!f.last) return null
    return diary.add(
      { date, mealSlot, foodId: f.id, amount: f.last.amount, unit: f.last.unit, sourceKind: 'recent' },
      f.name,
      basisNow(f)
    )
  },
  /** Every food of a saved meal, into a meal of a day. */
  async logMeal(id: string, date: string, mealSlot: string): Promise<DiaryEntry[]> {
    const { entries } = await trpcClient.food.savedMeals.log.mutate({ id, date, mealSlot, key: newKey() })
    await diaryChanged(date)
    return entries
  },
  /** Saves a meal's entries as a meal to log again. */
  async saveMeal(name: string, entries: DiaryEntry[]): Promise<Pick<SavedMeal, 'id'>> {
    const { meal } = await trpcClient.food.savedMeals.create.mutate({
      name,
      entryIds: entries.map(e => e.id),
      key: newKey()
    })
    void queryClient.invalidateQueries(trpc.food.savedMeals.pathFilter())
    // the entries it was made from now count as that meal
    await diaryChanged(...entries.map(e => e.date))
    return meal
  },
  /** Changes a saved meal: foods it has by their place in it, new ones by their id. */
  async changeMeal(
    id: string,
    name: string,
    items: AppRouterInputs['food']['savedMeals']['update']['items']
  ): Promise<void> {
    await weightsSent()
    await trpcClient.food.savedMeals.update.mutate({ id, name, items })
    shoppingChanged()
    await queryClient.invalidateQueries(trpc.food.savedMeals.pathFilter())
  },
  /** The same foods again, as a meal of its own to change. */
  async duplicateMeal(id: string, name: string): Promise<string> {
    const { meal } = await trpcClient.food.savedMeals.duplicate.mutate({ id, name, key: newKey() })
    await queryClient.invalidateQueries(trpc.food.savedMeals.pathFilter())
    return meal.id
  },
  /** Deletes a saved meal; it leaves the meal plan with it. */
  async removeMeal(id: string): Promise<void> {
    await trpcClient.food.savedMeals.remove.mutate({ id })
    shoppingChanged()
    queryClient.setQueryData(
      trpc.food.savedMeals.list.queryKey(),
      r => r && { items: r.items.filter(m => m.id !== id) }
    )
    void queryClient.invalidateQueries(trpc.food.me.pathFilter())
  }
}
