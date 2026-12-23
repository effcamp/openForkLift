import { type Ctx } from './context.ts'
import { noteChange } from './records.ts'
import { live, save, stopTimer, tellPhone } from './save.ts'
import { registerExerciseAliases } from '@forklift/core/exercise-aliases'
import { healCustomEx, registerCustom } from '@forklift/core/exercises'
import { type State } from '@forklift/core/model'

export { live, stopTimer }

// `_ts` is when this device last changed the data; the entry stamps the merges of two copies
// read (core/sync-merge.ts) build on it. A copy merely adopted from the server
// keeps the stamp it came with: re-stamping a read would make an unchanged copy look newer than
// a real change made on another device. A change is never stamped before the copy it builds on.
//
// `edit`: what differs from the copy it replaces was changed here, now (lib/edit-list.ts), and not
// brought by the server.
export function persist(ctx: Ctx, S: State, push = true, stamp = true, edit = stamp) {
  if (ctx.sandbox) {
    ctx.set({ S })
    return
  }
  const prev = ctx.get()?.S
  if (stamp) S._ts = Math.max(Date.now(), Number(S._ts) || 0)
  register(S)
  ctx.set({ S })
  if (edit && prev) noteChange(ctx, prev, S)
  save(ctx)
  tellPhone(ctx)
  if (push) sendEdit(ctx)
}

// Every copy that enters the store — an edit, a pull, an adoption, a restored backup — has its
// custom exercises marked as such (#378): an older plan import stored some without the flag
// (healCustomEx). That is no edit: the server gets it with the next edit of the exercise.
export function register(S: State) {
  S.customEx = healCustomEx(S.customEx)
  registerCustom(S.customEx)
  registerExerciseAliases(S.exAliases, S.exShownName)
}

// A change on its way to the server. Before boot has pulled, the copy in hand may be older than the
// server's: a push now would send changes on records it has not seen. It waits for finishBoot.
function sendEdit(ctx: Ctx) {
  if (!ctx.get().user) return
  if (ctx.get().ready) pushSoon(ctx)
  else ctx.pushPending = true
}

/** Pushes after a moment without another change. */
export function pushSoon(ctx: Ctx) {
  stopTimer(ctx.pushTm)
  ctx.pushTm = setTimeout(() => void ctx.get().pushState(), 1500)
}
