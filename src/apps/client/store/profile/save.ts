// The one save (docs/design/SYNC.md, "One save"): the copy, what the sync knows of it, whose it is, the server, the
// copies kept at a sign-out. All of it is written together, so a stop at any moment leaves what was there before or
// what is there now, and no start has to find out which parts of it go together. lib/save-file.ts says where it is.
import { readHealth, syncHealth } from '../../lib/health-sync.ts'
import { MOBILE, syncReminder } from '../../lib/mobile.ts'
import { SAVE_KEY, writeSaveFile } from '../../lib/save-file.ts'
import { stateJson } from '../../lib/state-json.ts'
import { type Ctx } from './context.ts'
import { checkSave } from './save-check.ts'
import { type Device, type Save, type Timer } from './types.ts'
import { type State } from '@forklift/core/model'
import { declaredNow } from '@forklift/core/synced'

export const NO_DEVICE: Device = {
  owner: '',
  ownerName: '',
  guest: false,
  adopt: null,
  stashes: {},
  pairing: null,
  logoutOwed: false,
  old: false
}

/** The WebView writes its storage to disk up to a second or so after it was told. */
export const ON_DISK_MS = 60000

export function stopTimer(tm: Timer | null) {
  if (tm != null) clearTimeout(tm)
}

/** The copy that is saved: not the one the tour shows meanwhile. */
export function live(ctx: Ctx): State {
  return ctx.sandbox ? ctx.sandbox.real : ctx.get().S
}

function whatIsHere(ctx: Ctx): Save {
  const { user, sync } = ctx.get()
  const { clockSkew: skew, taken, recs, device } = ctx
  ctx.lately = ctx.lately.filter(x => Math.abs(Date.now() - x.at) < ON_DISK_MS)
  const lately = ctx.lately.length ? { lately: ctx.lately } : {}
  return {
    v: 2,
    knows: declaredNow(),
    S: live(ctx),
    sync: recs,
    user,
    ...device,
    lastSynced: sync.lastSynced,
    skew,
    taken,
    ...lately
  }
}

function textOf({ S, ...rest }: Save): string {
  return '{"S":' + stateJson(S) + ',' + JSON.stringify(rest).slice(1)
}

/** Something of it changed. Saved once what runs now is through: what is changed together is saved together. */
export function save(ctx: Ctx): void {
  if (ctx.saveDue) return
  ctx.saveDue = true
  queueMicrotask(() => {
    if (ctx.saveDue) void saveNow(ctx)
  })
}

/** Only what may as well be lost changed: when the server was last heard, and its clock. It goes along with the next
    save, or as the app goes to the background. */
export function saveLater(ctx: Ctx): void {
  ctx.saveIdle = true
}

// More than the phone's two queues hold (EventQueue.java, WidgetLogger.java), so none that still waits there is forgotten.
const TAKEN_MAX = 700

/** This tap is in the copy now. In one save with what it changed, so that a stop leaves both or neither. */
export function takeTap(ctx: Ctx, id: string): void {
  ctx.taken = [...ctx.taken, id].slice(-TAKEN_MAX)
  save(ctx)
}

/** All of it as it is now, saved. What hands a change over from somewhere that keeps its own copy until told (the
    queues of the watch and of the running workout's notification) waits for this before it lets go of it. False when
    it could not be saved: the last save is there still, the app goes on in memory and says so (`unsaved`), and the
    next change tries again. Also false while a sign-out is under way: what is saved then is what that leaves. */
export async function saveNow(ctx: Ctx): Promise<boolean> {
  const { leaving } = ctx
  return (await write(ctx)) && !leaving && !ctx.leaving
}

/** The same, for what a sign-out leaves too (leaving.ts). */
export function write(ctx: Ctx): Promise<boolean> {
  ctx.saveDue = ctx.saveIdle = false
  if (import.meta.env?.MODE === 'test') checkSave(ctx, live(ctx))
  if (MOBILE) {
    ctx.saveAgain = true
    ctx.saving ??= saveInTurn(ctx)
    return ctx.saving
  }
  let saved = true
  try {
    localStorage.setItem(SAVE_KEY, textOf(ctx.leaving ?? whatIsHere(ctx)))
  } catch {
    saved = false
  }
  tellUnsaved(ctx, !saved)
  return Promise.resolve(saved)
}

// One write at a time. What changed meanwhile goes with the one after it, however much that was.
async function saveInTurn(ctx: Ctx): Promise<boolean> {
  let saved = false
  while (ctx.saveAgain) {
    ctx.saveAgain = false
    saved = await writeSaveFile(textOf(ctx.leaving ?? whatIsHere(ctx))).then(
      () => true,
      () => false
    )
    tellUnsaved(ctx, !saved)
  }
  ctx.saving = null
  return saved
}

/** The newest changes are only in memory, or no longer. On the phone that is a line on every screen
    (components/SyncBanner.tsx); a browser stops there (components/NoRoom.tsx). */
function tellUnsaved(ctx: Ctx, unsaved: boolean) {
  if (ctx.get().unsaved !== unsaved) ctx.set({ unsaved })
}

/** What else on the phone goes by the copy: the reminders of the plan, and Health Connect. A moment after the last
    change, or `now`. */
export function tellPhone(ctx: Ctx, now = false): void {
  if (!MOBILE) return
  stopTimer(ctx.phoneTm)
  ctx.phoneTm = null
  const tell = () => {
    ctx.phoneTm = null
    void syncReminder(live(ctx))
    syncHealth(live(ctx)).catch(() => {})
    readHealth(() => live(ctx)).catch(() => {})
  }
  if (now) tell()
  else ctx.phoneTm = setTimeout(tell, 800)
}
