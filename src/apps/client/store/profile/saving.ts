import { type Ctx } from './context.ts'
import { listsOf, noteEditsOf } from './records.ts'
import { live, save, stopTimer, tellPhone } from './save.ts'
import { registerExerciseAliases } from '@forklift/core/exercise-aliases'
import { healCustomEx, registerCustom } from '@forklift/core/exercises'
import { type State } from '@forklift/core/model'

export { live, stopTimer }

// `_ts` is when this device last changed the data (addTo, for a copy that says no more). A copy merely adopted from the
// server keeps the stamp it came with.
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
  const lists = edit && prev ? listsOf(ctx) : null
  if (edit && prev && !lists) noteGone(prev, S)
  ctx.set({ S })
  if (lists) noteEditsOf(ctx, lists, prev, S)
  save(ctx)
  tellPhone(ctx)
  if (push) sendEdit(ctx)
}

/** What was deleted from a copy without lists, a guest's, for Health Connect: what the app wrote of it there goes as well
    (lib/health-connect.ts goneIds). */
function noteGone(prev: State, S: State) {
  const gone = (field: 'workouts' | 'bodyweight', key: 'id' | 'd') => {
    const names = (list: unknown) =>
      (Array.isArray(list) ? (list as (Record<string, unknown> | null)[]) : []).map(x => x?.[key])
    const here = new Set(names(S[field]))
    return Object.fromEntries(
      names(prev[field])
        .filter((id): id is string => typeof id === 'string' && !here.has(id))
        .map(id => [id, Date.now()])
    )
  }
  if (prev.workouts === S.workouts && prev.bodyweight === S.bodyweight) return
  const [workouts, bodyweight] = [gone('workouts', 'id'), gone('bodyweight', 'd')]
  if (!Object.keys(workouts).length && !Object.keys(bodyweight).length) return
  const was = S.deleted as Record<string, object | undefined> | undefined
  S.deleted = {
    ...was,
    workouts: { ...was?.workouts, ...workouts },
    bodyweight: { ...was?.bodyweight, ...bodyweight }
  }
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
export function sendEdit(ctx: Ctx) {
  if (!ctx.get().user) return
  if (ctx.get().ready) pushSoon(ctx)
  else ctx.pushPending = true
}

/** Pushes after a moment without another change. */
export function pushSoon(ctx: Ctx) {
  stopTimer(ctx.pushTm)
  ctx.pushTm = setTimeout(() => void ctx.get().pushState(), 1500)
}
