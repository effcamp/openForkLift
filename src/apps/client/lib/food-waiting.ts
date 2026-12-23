// Whose the food is that waits on this device for a connection: diary entries (food-outbox.ts), the pantry
// (food-pantry.ts), notes and pictures (food-details.ts). Each account keeps its own lists, by server and account, so
// what was logged as one is never sent as another. The profile's store says who that is (store/profile/session.ts); the
// food stores send only while someone is signed in, and take up the other lists when it changes.
//
// Tiny on purpose: the profile's store imports it as it starts, to know what a sign-out would leave behind.
import { create } from 'zustand'
import { setAside } from './set-aside.ts'

const KEYS = {
  outbox: 'forklift_food_outbox',
  pantry: 'forklift_food_pantry',
  details: 'forklift_food_details',
  /** What the server refused, until the person has seen it. It waits for nobody, so it is not counted. */
  refused: 'forklift_food_refused'
}
export type FoodList = keyof typeof KEYS
const LISTS = Object.keys(KEYS) as FoodList[]
const SENT: FoodList[] = ['outbox', 'pantry', 'details']

/** Nobody signed in: what a guest writes down, until a sign-in says what becomes of it (guestsFood). */
export const GUEST = '|'
export const whoseKey = (server: string | null | undefined, uid: string): string =>
  uid ? `${server || ''}|${uid}` : GUEST
/** Where a list of `whose` is kept; '' for one of an app from before the lists said whose they are. */
export const listKey = (list: FoodList, whose = foodOwner()): string => KEYS[list] + (whose && '|' + whose)

/** For as long as one account is signed in: `signal` ends what is being sent as soon as it no longer is. */
export interface Turn {
  whose: string
  signal: AbortSignal
}
/** `count`: how many of the owner's changes to food wait, for the screens. */
export const useFoodWaiting = create<{ whose: string; count: number }>(() => ({ whose: GUEST, count: 0 }))
export const foodOwner = (): string => useFoodWaiting.getState().whose

let sending: AbortController | null = null
/** Null when nothing may be sent: nobody is signed in, or somebody is just now. */
export const foodTurn = (): Turn | null => (sending ? { whose: foodOwner(), signal: sending.signal } : null)
/** The requests from here on may be another account's: nothing is sent until setFoodOwner says whose they are. */
export function pauseFood(): void {
  sending?.abort()
  sending = null
}

const listeners = new Set<() => void>()
/** Calls `fn` when the lists are another's, or may be sent again. */
export const onFoodOwner = (fn: () => void): void => void listeners.add(fn)

export function setFoodOwner(server: string | null, uid: string, signedIn: boolean): void {
  const was = foodOwner()
  const whose = whoseKey(server, uid)
  if (whose === was && signedIn === !!sending) return
  pauseFood()
  // The same account at another address, or one whose address was lost: the lists go along, as the copy does.
  if (uid) for (const from of [whoseKey(null, uid), ...(was.endsWith('|' + uid) ? [was] : [])]) move(from, whose)
  if (signedIn) sending = new AbortController()
  useFoodWaiting.setState({ whose, count: countFood(whose) })
  for (const fn of listeners) fn()
}

function readRaw(key: string): unknown[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
/** False when there was no room: it is in memory only then. */
function writeRaw(key: string, list: unknown[]): boolean {
  try {
    if (list.length) localStorage.setItem(key, JSON.stringify(list))
    else localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}
/** Keeps a list, and has the screens count again. */
export function saveList(list: FoodList, items: unknown[], whose = foodOwner()): void {
  writeRaw(listKey(list, whose), items)
  if (whose !== foodOwner() || list === 'refused') return
  useFoodWaiting.setState({ count: countFood(whose, { [list]: items.length }) })
}
export const countFood = (whose: string, known: Partial<Record<FoodList, number>> = {}): number =>
  SENT.reduce((n, list) => n + (known[list] ?? readRaw(listKey(list, whose)).length), 0)

type Item = { key?: string; id?: string } | null
const idOf = (x: unknown) => (x as Item)?.key ?? (x as Item)?.id
/** `from`'s lists go on as `to`'s, before what is there. */
function move(from: string, to: string): void {
  if (from === to) return
  for (const list of LISTS) {
    const items = readRaw(listKey(list, from))
    if (!items.length) continue
    const has = new Set(items.map(idOf))
    const all = [...items, ...readRaw(listKey(list, to)).filter(x => !has.has(idOf(x)))]
    // Written before the other goes: stopped in between it is there twice, and found again by its ids.
    if (writeRaw(listKey(list, to), all)) writeRaw(listKey(list, from), [])
    else {
      writeRaw(listKey(list, from), []) // two of it did not fit
      if (!writeRaw(listKey(list, to), all)) writeRaw(listKey(list, from), items)
    }
  }
}
/** Removes all that waits for `whose`. */
export function dropFood(whose: string): void {
  for (const list of LISTS) writeRaw(listKey(list, whose), [])
}

/** At the start: the lists from before they said whose they are belong to the account this device is of, if any. */
export function claimOldFood(server: string | null, uid: string): void {
  if (uid) move('', whoseKey(server, uid))
}
/** Kept aside for `uid` to look at, and never sent. Answers how many. */
function putAside(whose: string, uid: string, why: string): number {
  let n = 0
  for (const list of LISTS) {
    const items = readRaw(listKey(list, whose))
    if (!items.length) continue
    const pieces = items.map(data => ({ key: 'food:' + list + ':' + idOf(data), why, data, lost: true, gone: true }))
    n += setAside(pieces, 'device', uid)
    writeRaw(listKey(list, whose), [])
  }
  return n
}
/** At a sign-in: food that waited while nobody was signed in under an older version. It may be another account's. */
export const asideOldFood = (uid: string): number => putAside('', uid, 'it did not say whose it is')
/** What was written down here before the sign-in goes to the account, or is kept aside, as the rest of the copy is. */
export function guestsFood(add: boolean, uid: string): number {
  if (!add) return putAside(GUEST, uid, 'not added to the profile')
  move(GUEST, foodOwner())
  useFoodWaiting.setState({ count: countFood(foodOwner()) })
  for (const fn of listeners) fn()
  return 0
}

/** Sends what waits, and is through when it has been tried. The stores come only when there is something to send. */
export async function sendFood(): Promise<void> {
  if (!foodTurn() || !useFoodWaiting.getState().count) return
  const [food, pantry, details] = await Promise.all([
    import('../store/useFood.ts'),
    import('../store/usePantry.ts'),
    import('../store/useFoodDetails.ts')
  ])
  await Promise.all([food.flushOutbox(), pantry.flushPantry(), details.flushDetails()])
}

/** Tests: signed in as someone, with nothing waiting. */
export function _signFoodIn(server = 'https://food.example.com', uid = 'u'): void {
  pauseFood()
  setFoodOwner(server, uid, true)
}
