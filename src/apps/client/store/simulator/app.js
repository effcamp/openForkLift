/* All the simulator knows of the app: how it is started and used, what its screens show, and what a record looks
   like. A later version of the sync that keeps its data in another way needs nothing changed here; one that gives
   a button another way in changes it in this file. */
import { vi } from 'vitest'
import { sameWorkout } from '@forklift/core/workout-date'
import { takeIn } from '@forklift/core/scale-log'
import { instantAt } from '@forklift/core/time'
import { addWeighIn, editWeighIn, readingsOf, removeWeighIn } from '@forklift/core/weigh-ins'
import { isRecordField } from '../../lib/profile-records.ts'
import { BASE, OTHER, USER, thisApp } from './world.js'

// ---------------------------------------------------------------- the questions it asks

const asks = answers => { thisApp().app.question = answers }
/** The app's sheets (sheets.tsx), as the test puts them in place: a question waits in `p.app.question`, each of its answers
    by name, until answerIt. A device that is given no `answer` says "Add them" at once. */
export const sheets = {
  askAddDeviceData: () => (thisApp().device.answer ? new Promise(resolve => asks({ add: () => resolve(true), keep: () => resolve(false) })) : Promise.resolve(true)),
  menuSheet: ({ subtitle, items }) => asks({ says: subtitle, replace: items[0].onClick, merge: items[1].onClick }),
  confirmSheet: ({ message, onConfirm }) => asks({ says: message, replace: onConfirm }),
}
/** Whether a question is open that somebody can answer. */
export const asked = p => !!p.app?.question && !stopped(p)
/** Answers it as `like`, or with "Replace" where there is nothing to merge. */
export function answerIt(p, like) {
  const { question } = p.app
  p.app.question = null
  question[question[like] ? like : 'replace']()
}

/** Settings, Export backup: the file. */
export const exportFile = p => JSON.stringify(copyOf(p), null, 2)
/** Settings, Import backup, up to its question. */
export function importFile(p, text) {
  p.app.reading = true
  const file = { text: async () => text, slice: (a, b) => ({ arrayBuffer: async () => new TextEncoder().encode(text.slice(a, b)).buffer }) }
  p.app.readBackupFile(file).then(p.app.confirmBackupImport).catch(e => { p.app.failed = e.message }).finally(() => { p.app.reading = false })
}
/** The workout that runs, discarded. */
export const discard = p => { edit(p, S => { S.active = null }) }
/** Settings, Reset everything, confirmed. */
export const resetAll = p => { void p.app.state().resetEverything() }

/** Starts the app in the process it is called in. `noStart`: the error it did not get past. */
export async function openApp(p) {
  vi.resetModules()
  vi.stubEnv('VITE_MOBILE', p.device.phone ? '1' : '')
  if (p.device.phone) await (await import('../profile/loading.ts')).loadSave() // as main.ts
  const { useStore, DEF } = await import('../useStore.ts')
  p.app = { state: useStore.getState, DEF, away: false, noStart: null, question: null, reading: false }
  // With this start's own store, so not later on.
  if (p.device.backups) {
    p.app.confirmBackupImport = (await import('../../components/backup-restore.ts')).confirmBackupImport
    p.app.readBackupFile = (await import('../../lib/backup-media.ts')).readBackupFile
  }
  useStore.getState().boot().catch(e => { p.app.noStart = e.message })
}

export const copyOf = p => p.app.state().S
export const signedIn = p => p.app.state().user?.id === USER.id
export const asOther = p => p.app.state().user?.id === OTHER.user.id
/** Whether it says that the last edits are not saved. */
export const saysUnsaved = p => !!p.app && p.app.state().unsaved
// A browser stops there, until there is room (components/NoRoom.tsx). A phone goes on.
// The sign-in stays open.
const stopped = p => !p.device.phone && saysUnsaved(p) && signedIn(p)
/** Whether its screens are open to somebody: started, signed in, and no question on them. */
export const usable = p => !!p.app && p.app.state().ready && signedIn(p) && !p.app.state().sync.held && !p.app.away && !p.app.question && !stopped(p)
/** Whether it waits for a sign-in: nobody is signed in, or the server says that the sign-in is over. */
export function mustSignIn(p) {
  const { ready, user, sync } = p.app.state()
  return ready && !p.app.away && !stopped(p) && (!user || sync.status === 'auth')
}

export const edit = (p, change) => p.app.state().update(change)
/** Settings, Units. `p.app.switched`: what the app says became of it, once it does. */
export function switchUnit(p, to, convert) {
  p.app.switched = null
  const say = answer => { p.app.switched = answer }
  p.app.state().setUnit(to, { convert }).then(say, e => say(e.message))
}

// Until it is done, also when it fails, its screens are not to be used.
async function back(p, doing) {
  try { await doing } catch { /* it says so, and stays where it was */ } finally { p.app.away = p.app.leaving = false }
}

/** Settings, Disconnect or Sign out, "anyway" where it says that something was not sent. */
export function leave(p) {
  const s = p.app.state()
  p.app.away = p.app.leaving = true
  void back(p, p.device.phone ? s.disconnectServer({ force: true }) : s.signOut({ force: true }))
}
/** `to`: as the other account. */
export function signIn(p, to = { base: BASE, password: 'password' }) {
  const s = p.app.state()
  p.app.away = true
  void back(p, p.device.phone ? s.connectToServer(to.base, to.password, sheets.askAddDeviceData) : inBrowser(s, to.password))
}
// As components/PasswordAuth.tsx does.
async function inBrowser(s, password) {
  const { passwordLogin } = await import('../../lib/api.ts')
  s.setUser(await passwordLogin(password), { adopt: true })
  await s.adoptProfile(sheets.askAddDeviceData)
}
/** The copies kept on it for a later sign-in, or to save as a file (Settings, Changes kept for ...). */
export async function keptOn(p) {
  const s = p.app.state()
  return Promise.all((await s.keptChanges()).map(async k => ({ ...k, state: await s.keptState(k.server, k.uid) })))
}

/** What this device set aside of a record, as text. */
export const asideOn = (p, key) => p.app.state().setAsideList().pieces.filter(x => x.key === key).map(x => JSON.stringify(x.data))

/** What the app itself says: that nothing here is still to be sent, and the server answers. */
export const inStep = p => p.app.state().sync.status === 'ok' && !p.app.state().unsyncedChanges().owed

// ---------------------------------------------------------------- the profile

const LB = 2.2046226218
export const typed = (S, kg) => (S.unit === 'lb' ? Math.round(kg * LB * 2) / 2 : kg)
/** A number after a switch from one unit to the other, near enough. */
export const converted = (n, from, to) => (from === to ? n : to === 'lb' ? n * LB : n / LB)

/** What a screen shows of each record: `t` is what its last edit left there, a text no other edit leaves, and `n`
    a weight in it. A key nothing is shown for is a record that is not there. */
export function shown(S, who) {
  const out = new Map()
  for (const w of S.workouts ?? []) out.set('workout ' + w.id, noteAndWeight(w))
  for (const r of S.routines ?? []) out.set('routine ' + r.id, { t: r.name, n: r.ex?.[0]?.weight })
  for (const b of S.bodyweight ?? []) addDay(out, b)
  for (const [id, text] of Object.entries(S.exNotes ?? {})) out.set('note ' + id, { t: text })
  out.set('rest time', { t: String(S.restSec) })
  out.set('unit', { t: S.unit ?? 'kg', mark: S.unitSet?.at ?? 0 })
  if (who && S.active) out.set('running workout of the ' + who, { ...noteAndWeight(S.active), id: S.active.id })
  return out
}
const noteAndWeight = w => ({ t: w.note ?? 'no note', n: w.entries?.[0]?.sets?.[0]?.w })
// Each reading by itself, with its day and time. A day's value is the one of its first reading, and a day is there once.
function addDay(out, b) {
  const read = readingsOf(b)
  for (const r of read) out.set('weigh-in ' + r.id, { t: `${b.d} ${r.at}`, n: r.w })
  if (out.has('day ' + b.d) || b.w !== (read[0]?.w ?? null)) out.set('day ' + b.d, { t: 'is wrong' })
}
export const routineOrder = S => (S.routines ?? []).map(r => r.id)

const at = (list, i) => list[i % (list.length || 1)]
const lately = (list, i) => at(list.slice(-4), i)
const session = (id, note, w) => ({ id, d: '2026-12-01', start: 1, entries: [{ id: 'bench', sets: [{ w, r: 5, done: true }] }], note })
// Each step's own time of day, which nothing else shows: 60 to 1439 minutes.
const timeOf = n => String(1 + Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')

/** The edits, by name: `S` is changed as a screen would. `name` is a text of its own, `n` a number, `kg` a weight,
    `x` which record. False when there is nothing to do it to. */
export const EDITS = {
  'add workout': (S, { name, kg }) => { S.workouts.push({ ...session('w-' + name, name, typed(S, kg)), end: 2 }) },
  'edit workout'(S, { name, kg, x }) {
    const w = lately(S.workouts, x)
    if (!w) return false
    w.note = name
    w.entries[0].sets[0].w = typed(S, kg)
    return true
  },
  'delete workout'(S, { x }) {
    const w = lately(S.workouts, x)
    if (!w) return false
    S.workouts = S.workouts.filter(o => !sameWorkout(o, w))
    return true
  },
  'add routine': (S, { name, kg }) => { S.routines.push({ id: 'r-' + name, name, ex: [{ id: 'bench', sets: 3, reps: 5, weight: typed(S, kg) }] }) },
  'edit routine'(S, { name, kg, x }) {
    const r = lately(S.routines, x)
    if (!r) return false
    r.name = name
    r.ex[0].weight = typed(S, kg)
    return true
  },
  'delete routine'(S, { x }) {
    const r = lately(S.routines, x)
    if (!r) return false
    S.routines = S.routines.filter(o => o !== r)
    return true
  },
  'move routine'(S, { x, y }) {
    const n = S.routines.length
    if (n < 2) return false
    const from = x % n
    const [r] = S.routines.splice(from, 1)
    S.routines.splice((from + 1 + (y % (n - 1))) % n, 0, r)
    return true
  },
  // A first one on a day, another one, or one of them corrected or moved to another day.
  'weigh in'(S, { n, kg, x, y, now }) {
    const d = '2026-12-0' + (1 + (x % 4))
    const read = readingsOf(S.bodyweight.find(b => b.d === d))
    const to = { d: y % 5 ? d : '2026-12-0' + (1 + (y % 4)), at: timeOf(n), w: bodyWeight(S, kg) }
    if (read.length && y % 3) editWeighIn(S, d, at(read, y).id, to, now)
    else addWeighIn(S, { ...to, id: 'm' + n, t: now })
  },
  // From the scale: it has its moment and its values on it, and one that is there within minutes of it gets those.
  'step on the scale'(S, { n, kg, x }) {
    const t = instantAt('2026-12-0' + (1 + (x % 4)), timeOf(n))
    takeIn(S, [{ t, kg, src: 'scale', values: { fat: 20, ohm: 400 + n } }], { again: true })
  },
  'delete weigh-in'(S, { x, y, now }) {
    const day = at(S.bodyweight, x)
    if (!day) return false
    removeWeighIn(S, day.d, at(readingsOf(day), y).id, now)
    return true
  },
  'write note': (S, { name, x }) => { S.exNotes[['bench', 'squat'][x % 2]] = name },
  'delete note'(S, { x }) {
    const id = at(Object.keys(S.exNotes), x)
    if (!id) return false
    S.exNotes = Object.fromEntries(Object.entries(S.exNotes).filter(([k]) => k !== id))
    return true
  },
  'set rest time': (S, { n }) => { S.restSec = 1000 + n },
  // The workout that runs is on this device alone until it is finished.
  'start workout'(S, { name, kg }) {
    if (S.active) return false
    S.active = session('s-' + name, name, typed(S, kg))
    return true
  },
  'log a set'(S, { name, kg }) {
    if (!S.active) return false
    S.active.note = name
    S.active.entries[0].sets[0].w = typed(S, kg)
    S.active.entries[0].sets.push({ w: typed(S, kg), r: 5, done: true })
    return true
  },
  'finish workout'(S) {
    if (!S.active) return false
    S.workouts.push({ ...S.active, end: 2 })
    S.active = null
    return true
  },
}
const bodyWeight = (S, kg) => (S.unit === 'lb' ? Math.round(kg * LB * 10) / 10 : kg)

/** The profile everything starts from. */
export const PROFILE = {
  unit: 'kg',
  restSec: 90,
  workouts: ['w1', 'w2', 'w3'].map((id, i) => ({ ...session(id, 'first ' + id, 60 + 10 * i), end: 2 })),
  routines: ['r1', 'r2', 'r3'].map((id, i) => ({ id, name: 'first ' + id, ex: [{ id: 'bench', sets: 3, reps: 5, weight: 50 + 10 * i }] })),
  bodyweight: [{ d: '2026-12-01', w: 80, t: 2, ins: [{ id: 'a', d: '2026-12-01', at: '00:01', w: 80, t: 1 }, { id: 'b', d: '2026-12-01', at: '00:02', w: 81, t: 2 }] }],
  exNotes: { bench: 'first note' },
}

const sorted = v => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => [k, sorted(v[k])])) : v)
const empty = v => v == null || (typeof v === 'object' && !Object.keys(v).length)
/** What of the profile is not the same in two copies of it. A setting only one of them has counts as its default. */
export function unlike(a, b, DEF) {
  const of = (S, k) => (empty(S[k]) ? (empty(DEF[k]) ? null : DEF[k]) : S[k])
  const text = v => JSON.stringify(sorted(v))
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => isRecordField(k) && text(of(a, k)) !== text(of(b, k)))
}
