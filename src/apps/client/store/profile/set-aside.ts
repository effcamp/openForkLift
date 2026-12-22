import { inNewForm } from '../../lib/profile-records.ts'
import { type SyncedRecord } from '../../lib/record-sync.ts'
import { checkProfile, checkRecords } from '../../lib/saved-data.ts'
import { dropSetAside, listSetAside, saveUnsaved, setAside, type Source } from '../../lib/set-aside.ts'
import { type Ctx } from './context.ts'
import { say } from './say.ts'
import { t } from '@forklift/core/i18n'

// Said once, with where to find it (components/SetAside.tsx).
export function tellSetAside(ctx: Ctx, n: number) {
  if (!n) return
  ctx.set({ asideRev: ctx.get().asideRev + 1 })
  say(() =>
    saveUnsaved()
      ? t('Some saved data could not be read. The original is kept in Settings, Data & backup.')
      : t('Some saved data could not be read, and there is no room to keep it. Save it now in Settings, Data & backup.')
  )
}

/** A copy kept aside, as the app can read it, and what of it could not be read. */
export function checked<S extends object>(ctx: Ctx, doc: S, from: Source) {
  const read = checkProfile(doc)
  if (read.broken.length) tellSetAside(ctx, setAside(read.broken, from, ctx.device.owner))
  return read
}

export function readableRecords(ctx: Ctx, got: SyncedRecord[]): SyncedRecord[] {
  const { records, broken } = checkRecords(got)
  if (broken.length) tellSetAside(ctx, setAside(broken, 'server', ctx.get().user?.id || ''))
  // From a server that has not updated yet, a check-in may come in the form of before (#487).
  return records.map(r => {
    const data = inNewForm(r.kind, r.data)
    return data === r.data ? r : { ...r, data }
  })
}

/** A tap on the notification or the widget with no place in the copy. Answers false, and says nothing, when there is no
    room: the phone's queue still has it. */
export function asideTap(ctx: Ctx, tap: { id: string; changed?: object[] }): boolean {
  const piece = { key: 'tap:' + tap.id, why: 'its workout has ended', data: tap, lost: true, gone: true }
  const fresh = setAside([piece], 'device', ctx.device.owner)
  if (!saveUnsaved()) return false
  if (fresh) {
    ctx.set({ asideRev: ctx.get().asideRev + 1 })
    say(() =>
      t(
        'A set logged outside the app has no place in its workout, which has ended. It is kept in Settings, Data & backup.'
      )
    )
  }
  return true
}

export function setAsideList(ctx: Ctx) {
  return listSetAside(ctx.device.owner)
}

export function dropAside(ctx: Ctx) {
  dropSetAside(ctx.device.owner)
  ctx.set({ asideRev: ctx.get().asideRev + 1 })
}
