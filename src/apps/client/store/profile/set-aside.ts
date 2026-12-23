import { inNewForm } from '../../lib/profile-records.ts'
import { type TimedRecord } from '../../lib/edit-list.ts'
import { checkProfile, checkRecords } from '../../lib/saved-data.ts'
import { asideSince, dropSetAside, listSetAside, saveUnsaved, setAside, type Source } from '../../lib/set-aside.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { type Ctx } from './context.ts'
import { ON_DISK_MS } from './save.ts'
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

/** Food that waited here and may not be this account's (an older version of the app did not say whose it is), or may not be
    wanted. */
export function tellOldFood(ctx: Ctx, n: number) {
  if (!n) return
  ctx.set({ asideRev: ctx.get().asideRev + 1 })
  say(() => t('Some food here was never sent. It is kept in Settings, Data & backup.'))
}

// Said once, as the app starts: long enough to be read by one who is not looking yet.
const AT_START = { ms: 10_000 }

/** What a version of the app from before v1.0 deleted and never sent, this one cannot always tell the server (before.ts). */
export function tellUndone() {
  say(
    () => t('ForkLift was updated from an old version. Something you deleted just before that may be back.'),
    AT_START
  )
}

/** The old version had a later copy in a file, with nothing to say whose. */
export function tellOldFile() {
  say(
    () =>
      t('ForkLift was updated from an old version and found two copies. The other one is kept in Settings, Account.'),
    AT_START
  )
}

/** A copy kept aside, as the app can read it, and what of it could not be read. */
export function checked<S extends object>(ctx: Ctx, doc: S, from: Source) {
  const read = checkProfile(doc)
  if (read.broken.length) tellSetAside(ctx, setAside(read.broken, from, ctx.device.owner))
  return read
}

export function readableRecords(ctx: Ctx, got: TimedRecord[]): TimedRecord[] {
  const { records, broken } = checkRecords(got)
  if (broken.length) tellSetAside(ctx, setAside(broken, 'server', ctx.get().user?.id || ''))
  // From a server that has not updated yet, a check-in may come in the form of before (#487).
  return records.map(r => {
    const data = inNewForm(r.kind, r.data)
    return data === r.data ? r : { ...r, data }
  })
}

/** What was edited here and is not to be: a later edit elsewhere won, or the server cannot keep it. It is kept as it was
    here, and that is said once. */
export function keepLost(ctx: Ctx, lost: { key: string; data: unknown }[], why: string) {
  const all = lost.map(({ key, data }) => ({ key, data, why, lost: true, gone: true }))
  const [owner, at] = [ctx.get().user?.id || '', Date.now()]
  if (!setAside(all, 'lost', owner)) return
  // Killed in the next second, a phone would have the save without it, and the storage as it was before.
  if (MOBILE) ctx.lately = [...ctx.lately, ...lost.map(x => ({ ...x, why, owner, at }))]
  const kept = saveUnsaved()
  ctx.set({ asideRev: ctx.get().asideRev + 1 })
  say(() => {
    if (!kept)
      return t(
        'A change made here was replaced, and there is no room to keep it. Save it now in Settings, Data & backup.'
      )
    if (why === LATER)
      return t('A later change from elsewhere replaced one made here. Yours is kept in Settings, Data & backup.')
    if (why === BACKUP_VERSION)
      return t(
        'Some of the backup was another version of what is here. That version is kept in Settings, Data & backup.'
      )
    return why === OTHER_VERSION
      ? t(
          'Your profile and this device had different versions of something. The one not used is kept in Settings, Data & backup.'
        )
      : t('The server could not take a change made here. It is kept in Settings, Data & backup.')
  })
}
export const LATER = 'a later change elsewhere'
export const OTHER_VERSION = 'there was another version'
export const BACKUP_VERSION = 'a backup had another version'

/** A tap on the notification or the widget with no place in the copy. True once what is kept of it is on disk for sure:
    until a look a minute later the phone's queue has it too, and a kill in between loses nothing. */
export function asideTap(ctx: Ctx, tap: { id: string; changed?: object[] }): boolean {
  const { owner } = ctx.device
  const key = 'tap:' + tap.id
  const since = asideSince(owner, key)
  if (since) return since < 0 || Math.abs(Date.now() - since) > ON_DISK_MS
  const fresh = setAside([{ key, why: 'its workout has ended', data: tap, lost: true, gone: true }], 'device', owner)
  if (saveUnsaved() && fresh) {
    ctx.set({ asideRev: ctx.get().asideRev + 1 })
    say(() =>
      t(
        'A set logged outside the app has no place in its workout, which has ended. It is kept in Settings, Data & backup.'
      )
    )
  }
  return false
}

export function setAsideList(ctx: Ctx) {
  return listSetAside(ctx.device.owner)
}

export function dropAside(ctx: Ctx) {
  dropSetAside(ctx.device.owner)
  ctx.set({ asideRev: ctx.get().asideRev + 1 })
}
