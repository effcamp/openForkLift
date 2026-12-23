// The connection to the server, as the screens show it and act on it: the persistent indicator
// (SyncBanner.tsx), the "Server & sync" block in Settings, and the question a sign-out or a
// disconnect asks when the server has not got everything yet. The store decides the state
// (store/profile/connection.ts statusOf); this file only words it and offers what to do.
import { useEffect, useState, type ReactNode } from 'react'
import { useStore, type KeptCopy, type LeaveResult, type StoreState } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t, tn } from '@forklift/core/i18n'
import { fmtAgo, changeCount, todayISO } from '@forklift/core/format'
import { MOBILE, shareExport } from '../lib/mobile.ts'
import { useAppUpdate } from '../lib/app-update.ts'
import { useFoodWaiting } from '../lib/food-waiting.ts'
import { syncMedia } from '../lib/media-sync.ts'
import { DEMO } from '../lib/demo.ts'
import { menuSheet, confirmSheet } from '../sheets.tsx'
import { ConnectSheet, CfAccessSheet } from '../views/MobileOnboarding.tsx'
import { openPasswordSignIn } from './PasswordAuth.tsx'
import { Section, Row, Button } from './ui.tsx'

/** The store's `sync` (store/profile/connection.ts statusOf), as far as these screens read it. */
export interface SyncInfo {
  status?: string
  server?: string | null
  lastSynced?: number | null
  pending?: boolean
  lastError?: { code?: string; status?: number } | null
}
export type ConnectionTone = 'ok' | 'wait' | 'off' | 'bad' | 'quiet'
export type ConnectionAction = 'retry' | 'reload' | 'update' | 'pair' | 'signin' | 'connect'
/** One state of `sync`, in words (connectionView). */
export interface ConnectionView {
  tone: ConnectionTone
  icon: string
  line: string
  banner: string | null
  action: ConnectionAction | null
  label?: string | null
}
type LeaveKind = 'disconnect' | 'signout' | 'everywhere'
interface LeaveHandlers {
  exportBackup: () => void
  exportBackupZip?: (() => void) | null | undefined
  done: (r: LeaveResult) => void
}
const store = () => useStore.getState()

const ui = () => useUI.getState()
const toast = (m: string) => ui().toast(m)

// "gym.example.com" out of the base URL the store keeps (a subpath stays: it is part of which
// server this is). Anything unparseable is shown as it is.
export const hostOf = (base: string) => {
  try {
    const u = new URL(base)
    return u.host + u.pathname.replace(/\/$/, '')
  } catch {
    return base || ''
  }
}

// Whether the device says it has a network at all. fetch fails the same way for a phone with no
// network and for a server that is down, or behind a proxy whose error page carries no CORS
// header (the phone app is another origin): only this tells "offline" from "your server".
export const isOnline = () => typeof navigator === 'undefined' || navigator.onLine
// The same, for a screen that has to change its words when the network comes or goes.
export function useOnline() {
  const [online, setOnline] = useState(isOnline)
  useEffect(() => {
    const on = () => setOnline(isOnline())
    window.addEventListener('online', on)
    window.addEventListener('offline', on)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', on)
    }
  }, [])
  return online
}

type Err = NonNullable<SyncInfo['lastError']>

// No network on the device, or no answer from the server.
function offlineView(online: boolean, err: Err, pending: SyncInfo['pending']): ConnectionView {
  // The phone's secure storage is slow or locked (lib/remote.ts): tried again by itself, and signing in again helps where
  // it stays that way.
  if (err.code === 'token-unread')
    return {
      tone: 'off',
      icon: 'cloudSlash',
      action: 'pair',
      line: t('This phone can’t read its saved sign-in right now.'),
      banner: t('This phone can’t read its saved sign-in right now. It keeps trying, and your changes are kept here.')
    }
  if (online)
    return {
      tone: 'off',
      icon: 'cloudSlash',
      action: 'retry',
      line: err.code === 'timeout' ? t('The server did not answer in time.') : t('The server cannot be reached'),
      banner: pending
        ? t('Your server can’t be reached. Your changes are saved on this device and sync once it answers again.')
        : t('Your server can’t be reached. Showing the last copy synced with it.')
    }
  return {
    tone: 'off',
    icon: 'cloudSlash',
    action: 'retry',
    line: err.code === 'timeout' ? t('The server did not answer in time.') : t('Offline. The server can’t be reached'),
    banner: pending
      ? t('Offline. Your changes are saved on this device and sync when you’re back online.')
      : t('Offline. Showing the last copy synced with the server.')
  }
}

// A breaking change on one side only (docs/API_CONTRACT.md): nothing syncs until the other has it.
function appOldView(mobile: boolean, updates: boolean): ConnectionView {
  return mobile
    ? {
        tone: 'wait',
        icon: 'reset',
        // A build from a store is updated there: nothing to tap here.
        ...(updates ? { action: 'update' as const } : { action: 'retry' as const, label: null }),
        line: t('Syncing is paused until you update ForkLift'),
        banner: t('Update ForkLift to keep syncing. Your changes are saved on this phone until then.')
      }
    : {
        tone: 'wait',
        icon: 'reset',
        action: 'reload',
        line: t('Syncing is paused until you refresh'),
        banner: t('ForkLift was updated. Refresh to keep syncing. Your changes are saved here until then.')
      }
}

// The server answered, with something that is not a sync.
function errorView(err: Err, mobile: boolean, updates: boolean): ConnectionView {
  // Cloudflare Access in front of the server said no (#1529): its token, not the server.
  if (err.code === 'cf-access')
    return {
      tone: 'bad',
      icon: 'lock',
      action: 'retry',
      line: t('Cloudflare Access refused the request'),
      banner: mobile
        ? t(
            'Cloudflare Access in front of your server refused this phone. Check the service token under Cloudflare Access. Your changes are kept here.'
          )
        : t(
            'Cloudflare Access in front of your server refused this browser. Reload the page to sign in again. Your changes are kept here.'
          )
    }
  if (err.code === 'app-old') return appOldView(mobile, updates)
  if (err.code === 'server-old')
    return {
      tone: 'wait',
      icon: 'reset',
      action: 'retry',
      line: t('Syncing is paused until your server is updated'),
      banner: t('Your server is older than this app. Your changes are saved here and sync once it is updated.')
    }
  return err.code === 'bad-response'
    ? {
        tone: 'bad',
        icon: 'warning',
        action: 'retry',
        line: t('Not a ForkLift answer (HTTP {0})', err.status),
        banner: t(
          'Your server’s address answered with something other than ForkLift (HTTP {0}). Your changes are kept here.',
          err.status
        )
      }
    : {
        tone: 'bad',
        icon: 'warning',
        action: 'retry',
        line: t('Server error (HTTP {0})', err.status),
        banner: t('Your server answered with an error (HTTP {0}). Your changes are kept here.', err.status)
      }
}

// The server refuses this device.
function authView(err: Err, mobile: boolean): ConnectionView {
  if (!mobile)
    return {
      tone: 'bad',
      icon: 'lock',
      action: 'signin',
      line: t('The server refuses this browser'),
      banner: t('Your server no longer accepts this browser. Your changes are kept here.')
    }
  // A phone an earlier version unpaired kept no address and no token: nothing refuses it,
  // there is simply nothing to ask.
  return err.code === 'not-paired'
    ? {
        tone: 'bad',
        icon: 'lock',
        action: 'pair',
        line: t('This phone is not connected to a server.'),
        banner: t('This phone is no longer paired with your server. Your changes are kept here.')
      }
    : {
        tone: 'bad',
        icon: 'lock',
        action: 'pair',
        line: t('The server refuses this phone'),
        banner: t('Your server no longer accepts this phone. Your changes are kept here.')
      }
}

// 'local': no server. A phone is only here between disconnecting and connecting again (the
// connect screen comes next); a guest in a browser hears that its data stays in this browser.
function localView(mobile: boolean): ConnectionView {
  return mobile
    ? {
        tone: 'quiet',
        icon: 'lock',
        action: 'connect',
        line: t('On this phone only, not connected to a server'),
        banner: null
      }
    : {
        tone: 'quiet',
        icon: 'lock',
        action: 'signin',
        line: t('Guest mode: your data lives only in this browser.'),
        banner: t('Guest mode: your data lives only in this browser.')
      }
}

const foodOwed = (n: number) =>
  tn(
    '{0} change to your food has not reached your server yet.',
    '{0} changes to your food have not reached your server yet.',
    n
  )

/* One state of `sync`, in words:
     tone    'ok' | 'wait' | 'off' | 'bad' | 'quiet' — the colour, from fine to deliberate local use
     line    the short status line: Settings, and the toast after "Sync now"
     banner  the sentence the persistent indicator shows, or null when there is nothing to say
     action  what the indicator offers: 'retry' | 'reload' | 'update' | 'pair' | 'signin' | 'connect' | null
   `mobile` is the build (a phone pairs, a browser signs in); `online` whether the device has a
   network, which decides whether "offline" is the device or the server. Every state that is not
   'ok' says the changes are kept on this device — that is the one thing the person needs to hear
   first. `food`: how much of it waits on its own lists (lib/food-waiting.ts), so not all is synced. */
export function connectionView(
  sync: SyncInfo | null | undefined,
  {
    mobile = MOBILE,
    online = isOnline(),
    updates = useAppUpdate.getState().on,
    food = useFoodWaiting.getState().count
  } = {}
): ConnectionView | null {
  if (!sync) return null
  const err = sync.lastError ?? {}
  // A device that says it has no network is offline whatever the last request found: said the
  // moment it goes, not at the next sync attempt, which may be a poll away. Only the states that
  // claim a working connection give way; a refusal or an error keeps its own words.
  const status = !online && (sync.status === 'ok' || sync.status === 'pending') ? 'offline' : sync.status
  switch (status) {
    case 'ok':
      if (food) return { tone: 'wait', icon: 'reset', line: foodOwed(food), banner: null, action: 'retry' }
      return { tone: 'ok', icon: 'cloud', line: t('All synced'), banner: null, action: null }
    case 'pending': // the sentence already says "tap to retry": no second word for it
      return {
        tone: 'wait',
        icon: 'reset',
        line: t('Waiting to sync'),
        banner: t('Not synced yet. Tap to retry.'),
        action: 'retry',
        label: null
      }
    // A sign-in's question about this device's workouts is still open (useStore adoptProfile):
    // nothing syncs until it is answered, and "retry" — Sync now — asks it again.
    case 'held':
      return {
        tone: 'wait',
        icon: 'reset',
        line: t('Waiting for your answer about this device’s workouts'),
        banner: t('Nothing syncs until you say whether this device’s workouts go into your profile. Tap to answer.'),
        action: 'retry',
        label: null
      }
    case 'offline':
      return offlineView(online, err, sync.pending || food > 0)
    case 'error':
      return errorView(err, mobile, updates)
    case 'auth':
      return authView(err, mobile)
    default:
      return localView(mobile)
  }
}

// The word on the indicator's button: the view's own `label` when it has one (null for none),
// else the action's.
export const actionLabel = (view: { label?: string | null; action: string | null }) =>
  view.label !== undefined
    ? view.label
    : (view.action &&
        (
          {
            retry: t('Try again'),
            reload: t('Refresh'),
            update: t('Update'),
            pair: t('Sign in'),
            signin: t('Sign in'),
            connect: t('Connect')
          } as Record<string, string | undefined>
        )[view.action]) ||
      null

// "Sync now": whatever is waiting goes, the server's copy is checked, and the answer is said.
export async function syncNowWithToast() {
  const sync = await store().syncNow()
  const view = connectionView(sync)
  if (view) toast(view.line)
  return sync
}

// A phone whose server refuses it, or that an earlier version unpaired: the connect sheet, with
// the address it had where it still has one, asking for the password again. The same account
// merges what the phone kept.
export function pairAgain() {
  const server = useStore.getState().sync?.server || ''
  ui().openSheet((close: () => void) => <ConnectSheet close={close} initialUrl={server} again />)
}
export function connectServer() {
  ui().openSheet((close: () => void) => <ConnectSheet close={close} />)
}

// A browser whose session ended, or a guest: the password sign-in, and the same account merges
// what this browser kept (adoptProfile).
export const signInAgain = () => openPasswordSignIn()

/* ---------------------------------------------------------- leaving the server ---------------
   Disconnect (phone), Sign out and Sign out everywhere (browser) never wipe changes the server
   has not received (store/profile/leaving.ts). When some are owed, the store refuses and says how many; this
   asks what to do: try again, export a backup, or go ahead anyway — which keeps the changes on
   the device until it reaches this server as this account again. `done(result)` runs once the
   device has actually left. */
const LEAVE: Record<
  LeaveKind,
  {
    run: (st: StoreState, o?: { force?: boolean }) => Promise<LeaveResult | null>
    anyway: () => string
    failed: () => string
  }
> = {
  disconnect: {
    run: (st, o) => st.disconnectServer(o),
    anyway: () => t('Disconnect anyway'),
    failed: () => t('Couldn’t disconnect. You’re still connected.')
  },
  signout: {
    run: (st, o) => st.signOut(o),
    anyway: () => t('Sign out anyway'),
    failed: () => t('Couldn’t sign out. You’re still signed in.')
  },
  everywhere: {
    run: (st, o) => st.signOutAll(o),
    anyway: () => t('Sign out anyway'),
    failed: () => t('Couldn’t sign out everywhere. You’re still signed in.')
  }
}
async function attempt(kind: LeaveKind, opts?: { force?: boolean }) {
  try {
    return await LEAVE[kind].run(store(), opts)
  } catch {
    // only a local failure lands here (signOut swallows a failed logout request); each says which action it was
    toast(LEAVE[kind].failed())
    return null
  }
}
export async function leaveServer(kind: LeaveKind, { exportBackup, exportBackupZip, done }: LeaveHandlers) {
  const r = await attempt(kind)
  if (!r) return
  if (r.owed && !r.stashed) {
    ui().openSheet(
      (close: () => void) => (
        <OwedSheet
          kind={kind}
          count={r.count}
          media={r.media || 0}
          food={r.food || 0}
          exportBackup={exportBackup}
          exportBackupZip={exportBackupZip}
          done={done}
          close={close}
        />
      ),
      { kind: 'center', locked: true }
    )
    return
  }
  done(r)
}

function WhatIsOwed({ count, media, food }: { count: number | null | undefined; media: number; food: number }) {
  return (
    <>
      {(count !== 0 || !(media + food)) && (
        <div style={{ marginBottom: 6, fontWeight: 600 }}>
          {count != null && count > 0
            ? t('Not on your server yet: {0}', changeCount(count))
            : t('Some changes on this device have not reached your server.')}
        </div>
      )}
      {media > 0 && (
        <div style={{ marginBottom: 6, fontWeight: 600 }}>
          {tn(
            '{0} photo or video has not reached your server yet.',
            '{0} photos or videos have not reached your server yet.',
            media
          )}
        </div>
      )}
      {food > 0 && <div style={{ marginBottom: 6, fontWeight: 600 }}>{foodOwed(food)}</div>}
    </>
  )
}
// It names the button below it: Try again, or Sign in where the server refuses.
function advice(onlyFood: boolean, refused: boolean) {
  if (onlyFood)
    return t(
      'Going ahead anyway keeps it on this device until it connects to this server as this account again. Then it’s sent.'
    )
  return refused
    ? t(
        'Sign in again, or export a backup first. Going ahead anyway keeps a copy of these changes on this device until it connects to this server as this account again. Then they’re added back.'
      )
    : t(
        'Try again, or export a backup first. Going ahead anyway keeps a copy of these changes on this device until it connects to this server as this account again. Then they’re added back.'
      )
}

// `media`: photos or videos of custom exercises the server has not confirmed (useStore
// unsyncedChanges). They are owed like any change, so the sheet names them; while there are any,
// its export writes the backup with them (the plain JSON would leave exactly those out).
export function OwedSheet({
  kind,
  count: count0,
  media: media0 = 0,
  food: food0 = 0,
  exportBackup,
  exportBackupZip,
  done,
  close
}: LeaveHandlers & {
  kind: LeaveKind
  count?: number | null
  media?: number
  food?: number
  close: () => void
}) {
  const sync = useStore(s => s.sync)
  const [count, setCount] = useState(count0)
  const [media, setMedia] = useState(media0)
  const [food, setFood] = useState(food0)
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const view = connectionView(sync, { food: 0 }) // that is said on its own
  // A backup file has no food in it, so where only that waits there is none to offer.
  const onlyFood = food > 0 && count === 0 && !media
  // Refused because it is paired or signed in to a server that no longer takes it: trying
  // again cannot work, and pairing or signing in again brings the changes to the server.
  const refused = sync?.status === 'auth'
  const finish = (r: LeaveResult) => {
    close()
    done(r)
  }
  const retry = async () => {
    setBusy(true)
    await store().syncNow()
    // Past the refusals too, as the Settings row does: a proxy's limit or the server's caps may
    // have been fixed since, and a file refused for good would otherwise hold this sheet open on
    // every try.
    await syncMedia({ force: true, retryRejected: true })
    const r = await attempt(kind)
    setBusy(false)
    if (!r) return
    if (!r.owed || r.stashed) return finish(r)
    setCount(r.count)
    setMedia(r.media || 0)
    setFood(r.food || 0)
    setTried(true)
  }
  const anyway = async () => {
    setBusy(true)
    const r = await attempt(kind, { force: true })
    setBusy(false)
    if (!r) return
    if (r.owed && !r.stashed) {
      toast(t('Couldn’t keep a copy of the changes on this device. Nothing was removed.'))
      return
    }
    finish(r)
  }
  return (
    <div style={{ textAlign: 'center', padding: '4px 0' }}>
      <h3 style={{ marginBottom: 8 }}>{t('Not everything is on your server yet')}</h3>
      <WhatIsOwed count={count} media={media} food={food} />
      {(tried || refused) && view && view.tone !== 'ok' && (
        <div className="small" style={{ color: 'var(--red)', marginBottom: 6 }}>
          {view.line}
        </div>
      )}
      <div className="muted small" style={{ marginBottom: 18, lineHeight: 1.5 }}>
        {advice(onlyFood, refused)}
      </div>
      {refused && (
        <>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => {
              close()
              if (MOBILE) pairAgain()
              else signInAgain()
            }}
          >
            {t('Sign in')}
          </button>
          <div style={{ height: 8 }} />
        </>
      )}
      {!refused && (
        <>
          <button className="btn primary" disabled={busy} onClick={() => void retry()}>
            {busy ? t('Syncing…') : t('Try again')}
          </button>
          <div style={{ height: 8 }} />
        </>
      )}
      {onlyFood ? null : media > 0 && exportBackupZip ? (
        <Button icon="share" disabled={busy} onClick={exportBackupZip}>
          {t('Export with photos & videos (.zip)')}
        </Button>
      ) : (
        <Button icon="share" disabled={busy} onClick={exportBackup}>
          {t('Export backup (JSON)')}
        </Button>
      )}
      <div style={{ height: 8 }} />
      <button className="btn danger" disabled={busy} onClick={() => void anyway()}>
        {LEAVE[kind].anyway()}
      </button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" disabled={busy} onClick={close}>
        {t('Cancel')}
      </Button>
    </div>
  )
}

/* ---------------------------------------------------------------- Settings ------------------- */
const TINT: Record<ConnectionTone, string> = {
  ok: 'var(--green)',
  wait: 'var(--orange)',
  off: 'var(--grey)',
  bad: 'var(--red)',
  quiet: 'var(--grey)'
}

// Settings → "Server & sync", for a device signed in or paired: which server, which account, how
// things stand, since when, what is still waiting, and "Sync now". `children` are the account's
// own rows (the phone's Admin and Disconnect), which belong in the same block.
export function ServerSyncSection({ children }: { children?: ReactNode }) {
  const user = useStore(s => s.user)
  const sync = useStore(s => s.sync)
  useStore(s => s.S) // the count of waiting changes follows every edit
  const unsynced = useStore(s => s.unsyncedChanges)
  const food = useFoodWaiting(s => s.count)
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  // "Last synced: 3 minutes ago" goes stale on an open screen; a re-render now and then keeps it true.
  const [, tick] = useState(0)
  useEffect(() => {
    const iv = setInterval(() => tick(n => n + 1), 30000)
    return () => clearInterval(iv)
  }, [])
  if (!user || !sync) return null
  const view = connectionView(sync, { online, food })
  if (!view) return null
  // While everything is fine, a change still in its short debounce is not news; once anything
  // is wrong, how much is waiting is exactly what the person needs.
  const owed: { owed: boolean; count?: number | null; food?: number } =
    sync.status !== 'ok' && typeof unsynced === 'function' ? unsynced() : { owed: false }
  const sub = [
    sync.lastSynced ? t('Last synced: {0}', fmtAgo(sync.lastSynced)) : t('Not synced with this server yet'),
    owed.owed &&
      (owed.count != null && owed.count > 0
        ? t('Not on your server yet: {0}', changeCount(owed.count))
        : owed.count == null
          ? t('Some changes on this device have not reached your server.')
          : null),
    owed.food ? foodOwed(owed.food) : null
  ]
    .filter(Boolean)
    .join(' · ')
  const now = async () => {
    if (busy) return
    setBusy(true)
    try {
      await syncNowWithToast()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title={t('Server & sync')}>
      {/* No address: a phone an earlier version unpaired. The status row below already says it is
        not connected; this row only says which server, and there is none to name. */}
      <Row
        icon="globe"
        iconTint="var(--blue)"
        title={sync.server ? hostOf(sync.server) : t('Server address unknown')}
        subtitle={t('Signed in as {0}', user.name)}
      />
      <Row icon={view.icon} iconTint={TINT[view.tone]} title={view.line} subtitle={sub} className="sync-status" />
      <Row icon="reset" iconTint="var(--acc)" title={busy ? t('Syncing…') : t('Sync now')} onClick={() => void now()} />
      {MOBILE && (
        <Row
          icon="key"
          iconTint="var(--orange)"
          title={t('Cloudflare Access')}
          accessory="chevron"
          onClick={() =>
            ui().openSheet((close: () => void) => <CfAccessSheet close={close} server={sync.server || ''} />)
          }
        />
      )}
      {sync.status === 'auth' && (
        <Row
          icon="key"
          iconTint="var(--blue)"
          title={t('Sign in')}
          subtitle={t('Your changes are kept here, and sent once you are signed in again.')}
          accessory="chevron"
          onClick={MOBILE ? pairAgain : signInAgain}
        />
      )}
      {/* another account's, kept when this one signed in over a copy that still owed them */}
      <KeptChangesRows />
      {children}
    </Section>
  )
}

// The changes a forced sign-out or disconnect kept on this device, waiting for their server and
// account — so a device that went ahead anyway still says what it holds and for whom.
export function KeptChangesRows() {
  const kept = useStore(s => s.keptChanges)
  const rev = useStore(s => s.keptRev)
  const user = useStore(s => s.user)
  const [rows, setRows] = useState<KeptCopy[]>([])
  // Asked again when the account changes and whenever the kept changes do — the ones handed
  // back on a sign-in go some moments after it.
  useEffect(() => {
    let gone = false
    if (typeof kept === 'function')
      kept()
        .then(r => {
          if (!gone) setRows(r ?? [])
        })
        .catch(() => {})
    return () => {
      gone = true
    }
  }, [kept, user?.id, rev])
  if (DEMO) return null
  // A copy kept for an account that may never come back here (its server lost it, or it was
  // deleted) is saved as a backup file, to import into another profile with "Merge them in".
  const save = async (k: KeptCopy) => {
    const state = await store().keptState(k.server, k.uid, k.at)
    if (!state) return
    const json = JSON.stringify(state, null, 2)
    const name = 'opengym-kept-' + (k.name || k.uid).replace(/[^\w-]+/g, '_') + '-' + todayISO() + '.json'
    if (MOBILE) {
      try {
        await shareExport(json, name)
        useUI.getState().toast(t('Backup exported'))
      } catch {
        /* share sheet dismissed */
      }
      return
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    useUI.getState().toast(t('Backup exported'))
  }
  // A server that will never come back (#1269) leaves these waiting forever: they can go, after
  // a warning that says what is lost, with the backup file one tap away in the same menu.
  const remove = (k: KeptCopy) =>
    confirmSheet({
      title: t('Remove the changes kept for {0}?', k.name || k.uid),
      message: t(
        'They are gone for good. This device will not add them back, even if that account connects again. Save them as a backup file first if you might want them.'
      ),
      confirmText: t('Remove'),
      danger: true,
      onConfirm: async () => {
        const ok = await store().dropKept(k.server, k.uid, k.at)
        useUI.getState().toast(ok ? t('Kept changes removed') : t('Something went wrong. Try again.'))
      }
    })
  // Kept for the account that is signed in, under an address its server had before. Whether it has moved, or this is another
  // copy of it, only the person knows.
  const add = (k: KeptCopy) =>
    confirmSheet({
      title: t('Has your server moved?'),
      message: t(
        'These changes were made for {0}. If that server is now at {1}, they can be added here. If both are running, sign in at the old address instead.',
        hostOf(k.server ?? ''),
        hostOf(useStore.getState().sync.server ?? '')
      ),
      confirmText: t('Yes, add them'),
      onConfirm: async () => {
        const ok = await store().takeKept(k.server, k.uid)
        useUI.getState().toast(ok ? t('Added to your account') : t('Something went wrong. Try again.'))
      }
    })
  return rows.map(k => (
    <Row
      key={k.uid + '|' + k.at}
      icon="history"
      iconTint="var(--orange)"
      title={t('Changes kept for {0}', k.name || k.uid)}
      subtitle={
        k.uid.startsWith('device-')
          ? t('Not in your profile. Save it as a backup file to import it.')
          : (k.server ? hostOf(k.server) + ' · ' : '') +
            t('Added back when this device connects as that account again.') +
            (k.food ? ' ' + tn('With {0} change to food.', 'With {0} changes to food.', k.food) : '')
      }
      accessory="chevron"
      onClick={() =>
        menuSheet({
          title: t('Changes kept for {0}', k.name || k.uid),
          items: [
            ...(k.elsewhere ? [{ icon: 'reset', label: t('My server has moved here'), onClick: () => add(k) }] : []),
            { icon: 'download', label: t('Save as a backup file'), onClick: () => save(k) },
            { icon: 'trash', label: t('Remove'), danger: true, onClick: () => remove(k) }
          ]
        })
      }
    />
  ))
}
