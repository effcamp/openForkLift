import { inNewForm } from '../../lib/profile-records.ts'
import { type SyncedRecord } from '../../lib/record-sync.ts'
import { checkProfile, checkRecords } from '../../lib/saved-data.ts'
import { dropSetAside, listSetAside, saveUnsaved, setAside, type Source } from '../../lib/set-aside.ts'
import { type Ctx } from './context.ts'
import { say } from './say.ts'
import { ownerNow } from './storage.ts'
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

/** A copy from outside this store (the phone's file, a kept copy), as the app can read it, and what of it could
    not be read. */
export function checked<S extends object>(ctx: Ctx, doc: S, from: Source) {
  const read = checkProfile(doc)
  if (read.broken.length) tellSetAside(ctx, setAside(read.broken, from, ownerNow()))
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

export function setAsideList() {
  return listSetAside(ownerNow())
}

export function dropAside(ctx: Ctx) {
  dropSetAside(ownerNow())
  ctx.set({ asideRev: ctx.get().asideRev + 1 })
}
