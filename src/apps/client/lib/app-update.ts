// The Android app keeping itself up to date (docs/design/APP_UPDATES.md). The web app comes from the
// server, so this is idle there.
//
// The server goes first: the app asks it which version it runs, reads that release's android.json on
// GitHub (scripts/app-release.mjs), and downloads the APK named there when it is newer than this one.
// So a phone is never offered an app its server does not know yet, and a release that changed only
// the server brings nothing.
//
// Android replaces the app once it has been out of sight for a while (AppUpdate.java), at most once a
// day and never during a workout or a rest. The first time Android wants to know whether ForkLift may
// install apps at all, and a phone may refuse a silent install: then the app offers it (UpdateCard).
import { create } from 'zustand'
import { t } from '@forklift/core/i18n'
import { api } from './api.ts'
import { nativeFetch } from './capacitor-fetch.ts'
import { MOBILE, onAppActive } from './mobile.ts'
import { logRequest } from './net-log.ts'
import { errorText, note } from './trail.ts'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'

const RELEASES = import.meta.env.VITE_UPDATES_URL || 'https://github.com/effcamp/openForkLift/releases/download'
const HOUR = 3600000
/** How often an app that stays open looks; it also looks at every start. */
const CHECK_EVERY = 3 * HOUR
/** At most one silent install a day: a little less, so it does not creep later every day. */
const INSTALL_EVERY = 20 * HOUR

/** How long a look may take: a dead network never answers. Less when something waits to be installed,
 *  because whoever taps Install then gets that. */
const LOOK_MS = 30000
const LOOK_READY_MS = 6000
/** Opening Settings, About looks too, but not again this soon. */
const LOOK_AGAIN = 60000
/** Android closes the app within seconds. After this long it never answered: its question was left open. */
const INSTALL_MS = 120000

/** A release's android.json: the app that goes with that server version. */
export interface AppRelease {
  version: string
  versionCode: number
  url: string
  sha256: string
}

/** What the phone says (AppUpdatePlugin.state). */
interface PhoneState {
  versionCode: number
  /** When this app was installed or last updated. */
  updatedAt: number
  /** The downloaded version that waits to be installed, or 0. */
  ready: number
  /** The same as people know it ("0.9.0"). */
  readyVersion?: string
  /** Android would not install that one without asking. */
  refused: boolean
  /** Android lets ForkLift install apps. */
  allowed: boolean
  /** On mobile data, or a Wi-Fi that counts as it. */
  metered: boolean
}
interface AppUpdatePlugin {
  state(): Promise<PhoneState>
  download(o: { url: string; sha256: string; versionCode: number }): Promise<void>
  plan(o: { allowed: boolean; notBefore: number }): Promise<void>
  install(): Promise<void>
  allow(): Promise<void>
  addListener(e: 'progress', fn: (p: { done: number; total: number }) => void): Promise<unknown>
  addListener(e: 'failed', fn: (p: { cancelled: boolean; message: string }) => void): Promise<unknown>
}

export interface AppUpdateState {
  /** This build updates itself. */
  on: boolean
  /** The newest app there is for this phone: the one the server goes with, or the one that waits here. */
  release: Pick<AppRelease, 'version' | 'versionCode'> | null
  step: 'idle' | 'checking' | 'downloading' | 'installing'
  /** 0 to 1 while downloading. */
  progress: number
  /** The version that is on the phone, checked. It can be an older one than `release`. */
  ready: string | null
  /** Android will not put it in silently: somebody has to tap. */
  needsTap: boolean
  /** The server's version, as it last said. */
  server: string | null
}
const IDLE: AppUpdateState = {
  on: false,
  release: null,
  step: 'idle',
  progress: 0,
  ready: null,
  needsTap: false,
  server: null
}
export const useAppUpdate = create<AppUpdateState>(() => IDLE)
const set = (s: Partial<AppUpdateState>) => useAppUpdate.setState(s)

/** A release's android.json, or null for anything else. */
export function releaseOf(v: unknown): AppRelease | null {
  const r = v as Partial<AppRelease> | null
  if (!r || typeof r !== 'object') return null
  const { version, versionCode, url, sha256 } = r
  if (typeof version !== 'string' || typeof url !== 'string' || typeof sha256 !== 'string') return null
  if (!Number.isSafeInteger(versionCode) || !/^[0-9a-f]{64}$/i.test(sha256)) return null
  return { version, versionCode: versionCode as number, url, sha256 }
}

/** When a silent install may come: a day after the last, or right away when syncing waits for it. */
export const notBefore = (updatedAt: number, syncWaits: boolean): number => (syncWaits ? 0 : updatedAt + INSTALL_EVERY)

let plugin: AppUpdatePlugin | null = null
let checkedAt = 0
let triedAt = 0
let running: Promise<boolean> | null = null
let tapped: Promise<void> | null = null
// Update was tapped, and Android's page with the switch is open: carry on when it is on.
let afterAllow = false

/** A workout is open, or a rest runs. */
const busy = () => !!useStore.getState().S.active || !!useUI.getState().timer
const syncWaits = () => useStore.getState().sync.lastError?.code === 'app-old'
const toast = (m: string) => useUI.getState().toast(m)

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** What there is to install, from what the phone has and what a look found. A server that names an older
 *  app than the one that waits changes nothing. */
function show(phone: PhoneState, found: AppRelease | null): void {
  const waits = phone.ready ? { version: phone.readyVersion ?? '', versionCode: phone.ready } : null
  const release = found && found.versionCode >= phone.ready ? found : waits
  set({
    release,
    ready: release?.versionCode === phone.ready ? release.version : (waits?.version ?? null),
    needsTap: !phone.allowed || phone.refused
  })
}

async function look(phone: PhoneState): Promise<AppRelease | null> {
  const { version } = await api<{ version?: unknown }>('/api/health')
  // A server from before it said so, or one run from a checkout.
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) return null
  set({ server: version })
  const r = await nativeFetch(`${RELEASES}/v${version}/android.json`)
  // 404: a release from before android.json.
  const release = r.ok ? releaseOf(await r.json()) : null
  return release && release.versionCode > phone.versionCode ? release : null
}

async function update(byHand: boolean): Promise<boolean> {
  if (!plugin) return false
  triedAt = Date.now()
  // A look nobody asked for leaves an update that is known as it stands, with its button.
  if (byHand || !useAppUpdate.getState().release) set({ step: 'checking' })
  try {
    let phone = await plugin.state()
    const release = await within(phone.ready ? LOOK_READY_MS : LOOK_MS, look(phone))
    checkedAt = Date.now()
    show(phone, release)
    if (release && release.versionCode > phone.ready && (byHand || !phone.metered)) {
      set({ step: 'downloading', progress: 0 })
      // Past the WebView, like nativeFetch: the network log shows it.
      logRequest(release.url, { via: 'native' })
      await plugin.download({ url: release.url, sha256: release.sha256, versionCode: release.versionCode })
      phone = await plugin.state()
      show(phone, release)
    }
    await plan(phone)
    return true
  } finally {
    // Not over an install that was started meanwhile (back from Android's switch).
    if (useAppUpdate.getState().step !== 'installing') set({ step: 'idle' })
  }
}

/** Looks for a newer app and downloads it; true when it could. One at a time. */
export function checkForUpdate(byHand = false): Promise<boolean> {
  // Android is about to close the app.
  if (useAppUpdate.getState().step === 'installing') return Promise.resolve(false)
  running ??= update(byHand)
    .catch((e: unknown) => {
      note(`app update: ${errorText(e)}`)
      return false
    })
    .finally(() => {
      running = null
    })
  return running
}

/** Settings, About was opened: it names the newest version. Mobile data is left alone. */
export function lookOnOpen(): void {
  if (plugin && Date.now() - triedAt > LOOK_AGAIN) void checkForUpdate()
}

// Whether the app may be replaced while nobody looks, kept by the phone (AppUpdate.plan).
async function plan(phone?: PhoneState): Promise<void> {
  if (!plugin) return
  const { updatedAt } = phone ?? (await plugin.state())
  await plugin.plan({ allowed: !busy(), notBefore: notBefore(updatedAt, syncWaits()) })
}

/** Looks for a newer app and downloads it, without installing it; true when one is ready, which is the one
 *  from before when there was no getting a newer one. Says so when there is none. */
export async function downloadUpdate(): Promise<boolean> {
  if (!plugin) return false
  if (useAppUpdate.getState().step === 'idle') set({ step: 'checking' })
  // A check that is running may have left the download out (mobile data): it is asked for now.
  await running
  const looked = await checkForUpdate(true)
  const { release, ready } = useAppUpdate.getState()
  if (looked && !release) {
    toast(
      syncWaits()
        ? t('There is no newer app for your server yet. Try again in a few minutes.')
        : t('This is the newest app for your server.')
    )
    return false
  }
  if (!ready) toast(t('The update could not be downloaded. Try again later.'))
  return !!ready
}

/** "Install" in Settings, and "Update" on Home and on the paused-sync line: puts in the newest there is, in
 *  one tap. A second tap meanwhile changes nothing. */
export function updateNow(): Promise<void> {
  if (useAppUpdate.getState().step === 'installing') return Promise.resolve()
  if (tapped) return tapped
  const wasBusy = busy()
  tapped = downloadUpdate()
    // A workout that was started during the download is not cut off: the update waits.
    .then(ready => (ready && (wasBusy || !busy()) ? installReady() : undefined))
    .finally(() => {
      tapped = null
    })
  return tapped
}

// Android closes the app for it, and may first want to know whether ForkLift may install apps.
async function installReady(): Promise<void> {
  if (!plugin) return
  if (!(await plugin.state()).allowed) {
    afterAllow = true
    toast(t('Turn on “Allow from this source” for ForkLift, then come back.'))
    await plugin.allow().catch(() => {
      afterAllow = false
    })
    return
  }
  await install()
}

async function install(): Promise<void> {
  if (!plugin) return
  set({ step: 'installing' })
  try {
    await plugin.install()
    setTimeout(() => {
      if (useAppUpdate.getState().step === 'installing') set({ step: 'idle' })
    }, INSTALL_MS)
  } catch {
    set({ step: 'idle' })
    toast(t('The update could not be installed.'))
  }
}

async function onActive(): Promise<void> {
  if (!plugin) return
  if (afterAllow) {
    afterAllow = false
    if ((await plugin.state()).allowed) {
      await install()
      return
    }
  }
  if (Date.now() - checkedAt > CHECK_EVERY) await checkForUpdate()
}

/** Starts the updater (start.tsx). */
export async function startAppUpdates(): Promise<void> {
  if (!MOBILE || plugin) return
  const { Capacitor, registerPlugin } = await import('@capacitor/core')
  if (!Capacitor.isPluginAvailable('AppUpdate')) return
  const p = registerPlugin<AppUpdatePlugin>('AppUpdate')
  plugin = p
  set({ on: true })
  void p.addListener('progress', ({ done, total }) => set({ progress: total > 0 ? done / total : 0 }))
  void p.addListener('failed', ({ cancelled }) => {
    const asked = useAppUpdate.getState().step === 'installing'
    set({ step: 'idle', needsTap: true })
    if (asked && !cancelled) toast(t('Android did not install the update.'))
  })
  // One from an earlier start may wait: it can go in without a network too.
  await p.state().then(
    phone => show(phone, null),
    () => {}
  )

  // After the first sync of this start: the server is there and knows this phone (lastSynced alone is
  // kept from the last start, when there is no server to ask yet). And at once when the server says
  // this app is too old for it.
  const started = Date.now()
  let synced = false
  let old = false
  const onStore = () => {
    const { user, sync } = useStore.getState()
    const tooOld = syncWaits()
    if (user && ((!synced && sync.lastSynced >= started) || (tooOld && !old))) {
      synced = true
      void checkForUpdate()
    }
    old = tooOld
  }
  let was: boolean | null = null
  const onBusy = () => {
    const now = busy()
    if (now === was) return
    was = now
    plan().catch(() => {})
  }
  useStore.subscribe(() => {
    onStore()
    onBusy()
  })
  useUI.subscribe(onBusy)
  onStore()
  onBusy()
  onAppActive(() => void onActive().catch(() => {}))
}
