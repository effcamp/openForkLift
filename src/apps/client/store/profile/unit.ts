// Settings, Units: kg or lb for the whole profile, its numbers converted or only their label changed.
import { askForUnit } from '../../lib/sync-transport.ts'
import { convertStateUnit } from '@forklift/core/units'
import { highestStamp } from '@forklift/core/sync-merge'
import { failed } from './connection.ts'
import { type Ctx } from './context.ts'
import { clone } from './defaults.ts'
import { loadRecs, timed } from './records.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent } from './session.ts'
import { type UnitAnswer } from './types.ts'

type Unit = 'kg' | 'lb'

/** With an account the server switches, all of it at once and for every device, and this one follows in the pull after
    it, as any other does (records.ts followSwitch). So it takes a connection. A device without a server switches by
    itself, before this gives back the hand. */
export async function setUnit(ctx: Ctx, to: Unit, { convert = true }: { convert?: boolean } = {}): Promise<UnitAnswer> {
  if ((ctx.get().S.unit || 'kg') === to) return 'done'
  if (!ctx.get().user || ctx.sandbox) {
    switchHere(ctx, to, convert)
    return 'done'
  }
  // One at a time: a second tap gets the answer of the first.
  ctx.switching ??= switchThere(ctx, to, convert).finally(() => {
    ctx.switching = null
  })
  return ctx.switching
}

// The choice is stamped (`unitSet`), so that a merge with a copy in the other unit brings that one over
// (core/sync-merge.ts).
function switchHere(ctx: Ctx, to: Unit, convert: boolean) {
  const S0 = ctx.get().S
  const S = clone(convert ? convertStateUnit(S0, to) : { ...S0, unit: to })
  S.unitSet = { at: Math.max(Date.now(), highestStamp(S0) + 1), convert }
  persist(ctx, S)
}

// Nothing is noted here of a switch on its way. Whether it got through and how, when no answer comes, the next pull
// tells; and asked for once more, the server changes nothing that it has done already.
async function switchThere(ctx: Ctx, to: Unit, convert: boolean): Promise<UnitAnswer> {
  const tok = currentSession(ctx)
  const inStep = async () => (await ctx.get().syncNow()).status === 'ok' && isCurrent(ctx, tok)
  if (!(await inStep())) return 'offline'
  try {
    // A server that was put back to a backup changes nothing until this device has read it.
    while (typeof (await timed(ctx, () => askForUnit(to, convert, loadRecs(ctx).heard))).putBackTo === 'number')
      if (!(await inStep())) return 'offline'
  } catch (e) {
    if (isCurrent(ctx, tok)) failed(ctx, e)
  }
  if (!(await inStep())) return 'unheard'
  return ctx.get().S.unit === to ? 'done' : 'refused'
}
