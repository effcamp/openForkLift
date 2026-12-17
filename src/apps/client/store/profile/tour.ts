import type { State } from '@forklift/core/model'
import { checkRev } from './checks.ts'
import { type Ctx } from './context.ts'
import { clone } from './defaults.ts'
import { pushSoon, stopTimer } from './saving.ts'
import { syncFromSaved } from './tabs.ts'
import { registerCustom } from '@forklift/core/exercises'

export function finishPermSteps(ctx: Ctx) {
  ctx.set({ permSteps: false })
}

export function enterTourSandbox(ctx: Ctx, mut?: (S: State) => void) {
  if (ctx.sandbox) return
  // A change still waiting in the debounce goes once the tour hands the real copy back.
  ctx.sandbox = { real: ctx.get().S, owesPush: !!ctx.pushTm }
  stopTimer(ctx.pushTm)
  ctx.pushTm = null
  const S = clone(ctx.sandbox.real)
  mut?.(S)
  ctx.set({ S, tourSandbox: true })
}

export function leaveTourSandbox(ctx: Ctx) {
  if (!ctx.sandbox) return
  const { real, owesPush } = ctx.sandbox
  ctx.sandbox = null
  ctx.set({ S: real, tourSandbox: false })
  registerCustom(real.customEx)
  // What waited meanwhile: another tab's save, the server's news, a push owed from before.
  syncFromSaved(ctx)
  if (owesPush && ctx.get().user && ctx.get().ready) pushSoon(ctx)
  void checkRev(ctx, true)
}
