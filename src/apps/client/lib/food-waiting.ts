// Whose the food is that waits on this device for a connection: diary entries (food-outbox.ts), the pantry
// (food-pantry.ts), notes and pictures (food-details.ts), what a cup of a food weighs (food-weights.ts) and what it is called (food-names.ts). Each account keeps its own lists, by server and account, so
// what was logged as one is never sent as another. The profile's store says who that is (store/profile/session.ts); the
// food stores send only while someone is signed in, and take up the other lists when it changes.
//
// Tiny on purpose: the profile's store imports it as it starts, to know what a sign-out would leave behind.
import { create } from 'zustand'
import { saveUnsaved, setAside, setAsideText } from './set-aside.ts'

const KEYS = {
  outbox: 'forklift_food_outbox',
  pantry: 'forklift_food_pantry',
  details: 'forklift_food_details',
  weights: 'forklift_food_weights',
  names: 'forklift_food_names',
  /** What the server refused, until the person has seen it. It waits for nobody, so it is not counted. */
  refused: 'forklift_food_refused'
}
/** What this person calls foods, as the server said it last (food-names.ts): a copy to start from, which waits for nothing. */
export const CALLED_KEY = 'forklift_food_called'
export type FoodList = keyof typeof KEYS
const LISTS = Object.keys(KEYS) as FoodList[]
const SENT: FoodList[] = ['weights', 'outbox', 'pantry', 'details', 'names']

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
  if (uid)
    for (const from of [whoseKey(null, uid), ...(was.endsWith('|' + uid) ? [was] : [])]) {
      move(from, whose)
      calledTo(from, whose)
    }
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
/** A list as its store can use it, each item on its own. One that does not fit can never be sent, and nowhere else is it
    kept: it is set aside, and waits no longer. */
export function loadList<T>(list: FoodList, whose: string, fits: (item: unknown) => boolean): T[] {
  const key = listKey(list, whose)
  const uid = whose.slice(whose.lastIndexOf('|') + 1)
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    let all: unknown = null
    try {
      all = JSON.parse(raw)
    } catch {
      setAsideText(raw, uid, key)
    }
    if (!Array.isArray(all)) return []
    const items = all as unknown[]
    const lost = items.filter(x => !fits(x))
    if (lost.length) {
      const why = 'it cannot be sent'
      setAside(
        lost.map(data => ({ key: 'food:' + list, why, data, lost: true, gone: true })),
        'device',
        uid
      )
      if (saveUnsaved()) writeRaw(key, items.filter(fits))
    }
    return items.filter(fits) as T[]
  } catch {
    return [] // storage blocked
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
/** The kept copy of what `whose` calls foods becomes `to`'s, or goes. */
function calledTo(whose: string, to: string | null): void {
  try {
    const called = JSON.parse(localStorage.getItem(CALLED_KEY) ?? 'null') as { whose?: string } | null
    if (called?.whose !== whose || whose === to) return
    if (to) localStorage.setItem(CALLED_KEY, JSON.stringify({ ...called, whose: to }))
    else localStorage.removeItem(CALLED_KEY)
  } catch {
    /* storage blocked or full, or nothing that can be read: they are asked for again */
  }
}
/** Removes all that waits for `whose`, and what they call foods. */
export function dropFood(whose: string): void {
  for (const list of LISTS) writeRaw(listKey(list, whose), [])
  calledTo(whose, null)
}
/** A sign-out leaves no copy of what that person calls foods: the device may be shared. */
export function forgetCalled(): void {
  try {
    localStorage.removeItem(CALLED_KEY)
  } catch {
    /* storage blocked: there is none */
  }
}

/** What waits for `from`, another address of the owner's server, goes with what waits here. */
export function joinFood(from: string): void {
  move(from, foodOwner())
  changed()
}
const changed = () => {
  useFoodWaiting.setState({ count: countFood(foodOwner()) })
  for (const fn of listeners) fn()
}

/** All that lists are kept for here. */
function everyone(): Set<string> {
  const out = new Set<string>()
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) ?? ''
      for (const list of LISTS) if (key.startsWith(KEYS[list] + '|')) out.add(key.slice(KEYS[list].length + 1))
    }
  } catch {
    /* storage blocked */
  }
  return out
}

/** At the start: the lists from before they said whose they are belong to the account this device is of, if any. So does what was left under another address of the account's server. localStorage is written a moment
    after the save, so an app killed right after a change of address has the lists as they were. Not those of the `kept`
    changes, which wait for that address. */
export function claimFood(server: string | null, uid: string, kept: string[]): void {
  if (!uid) return
  move('', whoseKey(server, uid))
  if (!server) return
  for (const whose of everyone())
    if (whose.endsWith('|' + uid) && !kept.includes(whose)) move(whose, whoseKey(server, uid))
}
/** The same of a guest's, when the question of the sign-in is answered: what the answer was is not known any more. */
export const asideGuestsFood = (uid: string): number => putAside(GUEST, uid, 'it was not sent before the app closed')
/** Kept aside for `uid` to look at, and never sent. Answers how many. */
function putAside(whose: string, uid: string, why: string): number {
  let n = 0
  for (const list of LISTS) {
    const items = readRaw(listKey(list, whose))
    if (!items.length) continue
    const pieces = items.map(data => ({ key: 'food:' + list + ':' + idOf(data), why, data, lost: true, gone: true }))
    n += setAside(pieces, 'device', uid)
    // Without room for it, it stays where it is, for the next start.
    if (saveUnsaved()) writeRaw(listKey(list, whose), [])
  }
  return n
}
/** At a sign-in: food that waited while nobody was signed in under an older version. It may be another account's. */
export const asideOldFood = (uid: string): number => putAside('', uid, 'it did not say whose it is')
/** What was written down here before the sign-in goes to the account, or is kept aside, as the rest of the copy is. */
export function guestsFood(add: boolean, uid: string): number {
  if (!add) return putAside(GUEST, uid, 'not added to the profile')
  joinFood(GUEST)
  return 0
}

/** Sends what waits, and is through when it has been tried. The stores come only when there is something to send. */
export async function sendFood(): Promise<void> {
  if (!foodTurn() || !useFoodWaiting.getState().count) return
  const [weights, food, pantry, details, names] = await Promise.all([
    import('../store/useFoodWeights.ts'),
    import('../store/useFood.ts'),
    import('../store/usePantry.ts'),
    import('../store/useFoodDetails.ts'),
    import('../store/useFoodNames.ts')
  ])
  await weights.flushWeights() // the diary's entries are measured by them
  await Promise.all([food.flushOutbox(), pantry.flushPantry(), details.flushDetails(), names.flushNames()])
}

/** Tests: signed in as someone, with nothing waiting. */
export function _signFoodIn(server = 'https://food.example.com', uid = 'u'): void {
  pauseFood()
  setFoodOwner(server, uid, true)
}
