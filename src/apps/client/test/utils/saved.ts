// The app's one save (store/profile/save.ts) for tests: what is in it, and one put there as this version writes it. On
// the phone it is a file, in the files a test gives its mocks (phone-files.ts).
import { vi } from 'vitest'
import type { Save } from '../../store/profile/types.ts'
import { declaredNow } from '@forklift/core/synced'
import { isFixed, isOldName } from '@forklift/core/reading-ids'
import { NO_DEVICE } from '../../store/profile/save.ts'

export const SAVE = 'forklift.save'
export const SAVE_FILE = 'DATA/forklift-save.json'

const none = {
  v: 2,
  knows: declaredNow(),
  S: null,
  sync: null,
  user: null,
  lastSynced: 0,
  skew: 0,
  taken: [],
  ...NO_DEVICE
}
type Part = { [K in keyof Save]?: unknown }

/** What a browser has saved; null when nothing is. An edit is saved once what runs is through: after an `await`. */
export const saved = (): Save | null => JSON.parse(localStorage.getItem(SAVE) ?? 'null') as Save | null
export const savedCopy = () => saved()?.S ?? null
export const savedRecs = () => saved()?.sync ?? null
/** Changes what a browser has saved, for the next start of the app. */
export function putSave(part: Part) {
  localStorage.setItem(SAVE, JSON.stringify({ ...none, ...saved(), ...part }))
}

export const savedIn = (files: Map<string, string>): Save | null =>
  JSON.parse(files.get(SAVE_FILE) ?? 'null') as Save | null
export function putSaveIn(files: Map<string, string>, part: Part) {
  files.set(SAVE_FILE, JSON.stringify({ ...none, ...savedIn(files), ...part }))
}

/** A store of its own that starts from what is saved, as after a reload. `part`: put in the save first. */
export async function openStore(part?: Part) {
  if (part) putSave(part)
  vi.resetModules()
  return (await import('../../store/useStore.ts')).useStore
}
/** The same on a phone (VITE_MOBILE), which reads its save before the store is there (main.ts). */
export async function openPhone(files?: Map<string, string>, part?: Part) {
  if (files && part) putSaveIn(files, part)
  vi.resetModules()
  await (await import('../../store/profile/loading.ts')).loadSave()
  return (await import('../../store/useStore.ts')).useStore
}

type Store = Awaited<ReturnType<typeof openStore>>
let open: Store | null = null
function now(): Store {
  if (!open) throw new Error('No store is open: reopen() first.')
  return open
}
/** The store that is open now (`reopen`), for tests that open another one on the way. */
export const useStore: Pick<Store, 'getState' | 'setState' | 'subscribe'> = {
  getState: () => now().getState(),
  get setState() {
    return now().setState
  },
  subscribe: (...a: Parameters<Store['subscribe']>) => now().subscribe(...a)
}
/** Closes the store and opens one that starts from what is saved. */
export async function reopen(part?: Part) {
  open?.setState({ user: null, ready: false }) // nothing of it runs on
  open = await openStore(part)
}

type Row = Record<string, unknown>
/** A measurement, and a day of weigh-ins, as those versions had them. */
export const withoutId = (x: Row) =>
  typeof x.id === 'string' && isOldName(x.id) ? (({ id: _, ...rest }) => rest)(x) : x
export function dayBefore(day: Row): Row {
  if (!isFixed(day)) return day
  const start = `${day.d}.`
  const own: Row[] = (day.ins as Row[]).map(({ d: _, ...r }) => ({
    ...r,
    id: (r.id as string).startsWith(start) ? (r.id as string).slice(start.length) : r.id
  }))
  const [first] = own
  if (own.length !== 1 || first?.id !== '0' || 'at' in first) return { ...day, ins: own }
  const { id: _, ...bare } = first
  return { d: day.d, ...bare }
}

/** A copy as a version up to v0.71 had it: each weigh-in a day, and no measurement with a name of its own. */
export function asBefore(S: unknown): unknown {
  if (!S || typeof S !== 'object') return S
  const { bodyweight, measurements } = S as Partial<Record<string, Record<string, unknown>[]>>
  return {
    ...S,
    ...(Array.isArray(bodyweight) ? { bodyweight: bodyweight.map(dayBefore) } : {}),
    ...(Array.isArray(measurements) ? { measurements: measurements.map(withoutId) } : {})
  }
}

/** Leaves in a browser what the versions up to v0.65 did, instead of this one's save: a key for each part, which were
    not written together. `S` may be a text. Unless `together`, the sync's part goes with an older copy. */
export function putOldSave(part: Part, { together = false } = {}) {
  localStorage.removeItem(SAVE)
  const put = (key: string, v: unknown) => {
    if (v) localStorage.setItem(key, typeof v === 'string' ? v : v === true ? '1' : JSON.stringify(v))
  }
  put('gym_state_v1', asBefore(part.S))
  put('gym_state_wid', 'now')
  put('gym_records', part.sync && { ...part.sync, wid: together ? 'now' : 'before' })
  put('gym_user', part.user)
  put('gym_owner', part.owner)
  put('gym_owner_name', part.ownerName)
  if (Object.keys(part.stashes ?? {}).length) put('gym_stash', part.stashes)
}
