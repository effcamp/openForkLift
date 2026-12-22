// Mobile build (VITE_MOBILE=1) — the standalone app-store version (Capacitor native shell).
//
// The phone syncs with its server (lib/remote.ts), but logs without a connection, so what it
// holds is often the only copy of the newest changes: it can't depend on WebView localStorage
// alone (evicted under storage pressure). Every persist() therefore also lands in a JSON file in
// the app's private data directory, and boot() restores from it. The workout reminder uses native local notifications scheduled per future
// calendar date — no server involved, unlike Web Push in the self-hosted version.
//
// Like the demo build, MOBILE is replaced at build time, so all of this folds away in
// web bundles; the Capacitor plugins are only ever imported behind it.
import { t, tn } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import { effectiveRoutineIds } from '@forklift/core/history'
import { NUDGE_COPY, lineIndex, nudgeFor, nudgeMinute, toneOf } from '@forklift/core/nudge'
import { excusedOn } from '@forklift/core/day-notes'
import { stateJson } from './state-json.ts'
import {
  buildCheckinNotifications,
  checkinNames,
  reminderOf,
  CHECKIN_WINDOW_DAYS,
  CHECKIN_ID_BASE
} from '@forklift/core/checkin-reminder'
import type { Routine, State } from '@forklift/core/model'
import type * as Fs from '@capacitor/filesystem'
import { addDays, dayOf, instantAt, isClock } from '@forklift/core/time'

/** The profile as these reminders read it: S.reminder is the workout reminder's settings. */
type Profile = State & { reminder?: { on?: boolean; nudge?: boolean; time?: string; tone?: unknown } | null }
/** A local notification, as LocalNotifications.schedule takes it. */
export interface DayNotification {
  id: number
  title: string
  body: string
  schedule: { at: Date; allowWhileIdle: boolean }
  /** The day and wall-clock time it is meant for: ReminderZone.java moves it to them when the phone changes zone. */
  extra: { date: string; time: string }
  channelId?: string
  /** Set by lib/exact-alarm.ts withoutAlarmPrompt. */
  isExactNotification?: boolean
}
/** Where auto-backup writes on this phone (#161). */
export interface BackupFolderState {
  uri?: string
  label?: string | null
  lost?: boolean
  lostLabel?: string | null
}
interface BackupFolderPlugin {
  pick(): Promise<{ uri?: string; label?: string } | null>
  release(o: { uri: string }): Promise<void>
  check(o: { uri: string }): Promise<{ ok: boolean }>
  write(o: { uri: string; name: string; data: string }): Promise<void>
  prune(o: { uri: string; keep: number; pattern: string; written: string }): Promise<void>
}
type FsModule = typeof Fs

export const MOBILE = import.meta.env.VITE_MOBILE === '1'

// Whether this is the Android app: false on the web build, and in the mobile bundle opened in a
// dev browser, where the native plugins are not there.
//
// @capacitor/core is imported dynamically (like every other Capacitor dependency here) so it
// never lands in the web bundle. Capacitor.getPlatform() returns 'android' or 'web' here.
export async function isAndroid(): Promise<boolean> {
  if (!MOBILE) return false
  try {
    const { Capacitor } = await import('@capacitor/core')
    return Capacitor.getPlatform() === 'android'
  } catch {
    return false
  }
}

const FILE = 'opengym-state.json'

/* The files that hold what may be nowhere else (the profile, whose copy it is, the copies kept at a
   sign-out) are written whole to a second file, which then takes the first one's name. So a write
   that fails or is cut short leaves the good file as it was.

   Android's move (@capacitor/filesystem 9) deletes the file it replaces first, and copies when the
   move itself fails. Stopped in between, the second file is the only whole one: reading falls back
   to it, and the next write first finishes that move instead of writing over it.

   One read or write at a time, in the order they were asked for: the plugin runs them side by side,
   and two writes of one file would share the second one. */
const nextOf = (name: string) => name.replace(/\.json$/, '.next.json')

let turn: Promise<unknown> = Promise.resolve()
function inTurn<T>(run: (fs: FsModule) => Promise<T>): Promise<T> {
  const mine = turn.then(async () => run(await import('@capacitor/filesystem')))
  turn = mine.catch(() => {})
  return mine
}

/** One file as it stands: the object in it, or null and what text there is. */
async function readOne({ Filesystem, Directory, Encoding }: FsModule, path: string) {
  let text = ''
  try {
    // UTF-8 reads come back as a string.
    text = (await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 })).data as string
    const v: unknown = JSON.parse(text)
    return { data: v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null, text }
  } catch {
    return { data: null, text }
  }
}

// The files known to be whole under their own name; the others are looked at before they are written.
const whole = new Set<string>()

async function readWhole(fs: FsModule, name: string) {
  const main = await readOne(fs, name)
  if (main.data) {
    whole.add(name)
    return main
  }
  const next = await readOne(fs, nextOf(name))
  return next.data ? next : main
}

async function writeWhole(fs: FsModule, name: string, data: string): Promise<void> {
  const { Filesystem, Directory, Encoding } = fs
  const next = nextOf(name)
  const move = async () => {
    whole.delete(name)
    await Filesystem.rename({ from: next, to: name, directory: Directory.Data, toDirectory: Directory.Data })
    whole.add(name)
  }
  if (!whole.has(name) && !(await readOne(fs, name)).data && (await readOne(fs, next)).data) await move()
  try {
    await Filesystem.writeFile({ path: next, directory: Directory.Data, data, encoding: Encoding.UTF8 })
  } catch (e) {
    // What was written of it only takes room on a full disk.
    await Filesystem.deleteFile({ path: next, directory: Directory.Data }).catch(() => {})
    throw e
  }
  await move()
}

/** Writes one of those files. False when it did not work: the last good one is then still there. */
export function saveJsonFile(name: string, data: unknown): Promise<boolean> {
  return saveText(name, () => JSON.stringify(data))
}
function saveText(name: string, text: () => string): Promise<boolean> {
  return inTurn(fs => writeWhole(fs, name, text())).then(
    () => true,
    () => false
  )
}

/** Removes one of them, which needs no room on the disk. The second file first: it would stand in for the other. */
export function dropJsonFile(name: string): Promise<void> {
  return inTurn(async ({ Filesystem, Directory }) => {
    whole.delete(name)
    for (const path of [nextOf(name), name])
      await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => {}) // not there
  }).catch(() => {})
}

/** The phone's file. `unread`: called with its text when there is one and no copy in it can be read. */
export async function nativeLoad(unread?: (text: string) => void): Promise<Record<string, unknown> | null> {
  try {
    const { data, text } = await inTurn(fs => readWhole(fs, FILE))
    if (!data && text) unread?.(text)
    return data
  } catch {
    return null
  } // first launch, or unreadable — localStorage copy takes over
}

/** Saves the profile to the phone's file. False when it did not work (saveJsonFile). */
export const nativeSave = (state: unknown): Promise<boolean> => saveText(FILE, () => stateJson(state))

export const nativeDrop = (): Promise<void> => dropJsonFile(FILE)

// "Connect to my server" mode (lib/remote.ts): which of local-only / a paired remote account this
// device chose, kept in its own file — never inside opengym-state.json, since that file's content
// is exactly what pushState() PUTs to a server, and a device's own connection secret must never
// travel as if it were training data.
const REMOTE_FILE = 'opengym-remote.json'

// Small JSON files in the app's private data directory, for device facts that must not ride
// in S (which syncs and exports): the pairing, and how the Coach runs on this phone.
export async function readJsonFile(name: string): Promise<unknown> {
  try {
    return (await inTurn(fs => readWhole(fs, name))).data
  } catch {
    return null
  }
}
/** For what can be asked for or worked out again: written in place, so a write cut short loses it. The rest goes
    through saveJsonFile. */
export async function writeJsonFile(name: string, data: unknown): Promise<void> {
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    await Filesystem.writeFile({
      path: name,
      directory: Directory.Data,
      data: JSON.stringify(data),
      encoding: Encoding.UTF8
    })
  } catch {
    /* not a Capacitor build, or the write failed — the caller's in-memory copy stands */
  }
}

// Where the pairing lives. The device token itself is in secure storage (lib/remote.ts), but
// the file still holds it while that store will not, so it stays out of Android's cloud backup by
// name (backup_rules.xml / data_extraction_rules.xml): a phone moved through one is paired again.
export async function loadRemoteFile(): Promise<unknown> {
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    const r = await Filesystem.readFile({ path: REMOTE_FILE, directory: Directory.Data, encoding: Encoding.UTF8 })
    return JSON.parse(r.data as string)
  } catch {
    return null
  } // never decided yet
}

export async function saveRemoteFile(data: unknown): Promise<void> {
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    await Filesystem.writeFile({
      path: REMOTE_FILE,
      directory: Directory.Data,
      data: JSON.stringify(data),
      encoding: Encoding.UTF8,
      recursive: true
    })
  } catch {
    /* worst case: onboarding asks again next launch */
  }
}

// Keep enough dates queued to cover normal app use between foregrounds without creating an
// unbounded notification list. The next sync cancels and replaces this whole window.
export const REMINDER_WINDOW_DAYS = 60
const REMINDER_ID_BASE = 1000
const LEGACY_REMINDER_IDS = Array.from({ length: 7 }, (_, d) => ({ id: 100 + d }))

// Minutes after midnight as 'HH:MM'.
const clockAt = (min: number): string =>
  String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0')

// The reminder's time as 'HH:MM', 08:00 when none is set, null when it is not a time.
const reminderClock = (time: string | undefined): string | null => {
  const [h = NaN, m = NaN] = (time || '08:00').split(':').map(Number)
  const clock = clockAt(h * 60 + m)
  return isClock(clock) ? clock : null
}

// Pure date expansion for the native reminder. `now` is injectable so the calendar boundary,
// completed-day suppression, and today's past-time rule stay deterministic in tests.
// The day's routines by name, or a count past two; null on a day with none.
function routinesLabel(
  state: Parameters<typeof effectiveRoutineIds>[0],
  routines: Routine[],
  iso: string
): string | null {
  const dayRoutines = effectiveRoutineIds(state, iso, iso)
    .map(id => routines.find(x => x.id === id))
    .filter(x => !!x)
  if (!dayRoutines.length) return null
  return dayRoutines.length <= 2
    ? dayRoutines.map(r => r.name).join(' + ')
    : tn('{0} routine', '{0} routines', dayRoutines.length)
}

export function buildReminderNotifications(S: Profile | null | undefined, now: Date = new Date()): DayNotification[] {
  const r = S?.reminder
  if (!S || !r?.on) return []
  const routines = Array.isArray(S.routines) ? S.routines : []
  const completed = new Set((S.workouts || []).map(w => w.d))
  const state = { ...S, routines, week: S.week || {}, dayPlan: S.dayPlan || {} }
  const clock = reminderClock(r.time)
  if (!clock) return []
  const today = dayOf(now.getTime())
  const notifications: DayNotification[] = []
  for (let offset = 0; offset < REMINDER_WINDOW_DAYS; offset++) {
    const iso = addDays(today, offset)
    // A day you noted as sick or away (core/day-notes.ts) is off the hook, reminder included.
    if (completed.has(iso) || excusedOn(S, iso)) continue
    // A weekday can hold several routines; name them all, or fall back to a count. Each day is
    // asked as if it were today: a coach week's next session is due every day until it is done,
    // so it is reminded every day (the app re-syncs these after every workout and on open).
    const label = routinesLabel(state, routines, iso)
    if (label == null) continue
    const at = new Date(instantAt(iso, clock))
    if (at <= now) continue
    notifications.push({
      id: REMINDER_ID_BASE + offset,
      title: t('Workout day'),
      body: t('{0} is on the plan today. Let’s go!', label),
      schedule: { at, allowWhileIdle: true },
      extra: { date: iso, time: clock }
    })
  }
  return notifications
}

// The missed-workout nudge (core/nudge.ts) as native notifications: one per future date that would
// be a missed day if nothing gets logged before its evening. nudgeFor() reads only workouts up to
// that date, so asking about tomorrow and the day after already applies the back-off of a break
// that goes on — at most 3 of these are ever queued past the last workout. Logging a workout
// resyncs (every persist does), which drops the day and resets the count.
export const NUDGE_WINDOW_DAYS = 7
const NUDGE_ID_BASE = 2000
export function buildNudgeNotifications(S: Profile | null | undefined, now: Date = new Date()): DayNotification[] {
  const r = S?.reminder
  if (!S || !r?.on || !r.nudge) return []
  const at = nudgeMinute(r.time || '08:00')
  if (at == null) return []
  const routines = Array.isArray(S.routines) ? S.routines : []
  const copy = NUDGE_COPY[toneOf(r)]
  const today = dayOf(now.getTime())
  const notifications: DayNotification[] = []
  for (let offset = 0; offset < NUDGE_WINDOW_DAYS; offset++) {
    const iso = addDays(today, offset)
    // a session on screen right now is today's workout in the making, not a miss
    if (offset === 0 && S.active) continue
    const ids = nudgeFor(S, iso)
    if (!ids) continue
    const names = ids.map(id => routines.find(x => x.id === id)?.name).filter(Boolean)
    const label = names.length && names.length <= 2 ? names.join(' + ') : tn('{0} routine', '{0} routines', ids.length)
    const when = new Date(instantAt(iso, clockAt(at)))
    if (when <= now) continue
    notifications.push({
      id: NUDGE_ID_BASE + offset,
      title: t(copy.title),
      body: t(copy.lines[lineIndex(iso, copy.lines.length)], label),
      schedule: { at: when, allowWhileIdle: true },
      extra: { date: iso, time: clockAt(at) }
    })
  }
  return notifications
}

// The channel ids of the workout and check-in reminders' sounds, null for the default channel.
const reminderChannels = (S: Profile): Promise<(string | null | undefined)[]> =>
  import('./reminder-sounds.ts')
    .then(m => Promise.all([m.reminderChannel(S, 'workout'), m.reminderChannel(S, 'checkin')]))
    .catch(() => [null, null])
export const onChannel = <N extends object>(
  list: N[],
  channelId: string | null | undefined
): (N & { channelId?: string })[] => (channelId ? list.map(n => ({ ...n, channelId })) : list)

// (Re)schedule the workout-day reminder: one one-off notification per future calendar date in
// the bounded window. Cheap enough to run after any state change — the plan or the reminder time
// may just have been edited. `interactive` gates the OS permission prompt to the Settings toggle;
// a background resync never pops a dialog.
export async function syncReminder(S: Profile, interactive = false): Promise<boolean> {
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    await LocalNotifications.cancel({
      notifications: [
        ...LEGACY_REMINDER_IDS,
        ...Array.from({ length: REMINDER_WINDOW_DAYS }, (_, d) => ({ id: REMINDER_ID_BASE + d })),
        ...Array.from({ length: NUDGE_WINDOW_DAYS }, (_, d) => ({ id: NUDGE_ID_BASE + d })),
        ...Array.from({ length: CHECKIN_WINDOW_DAYS }, (_, d) => ({ id: CHECKIN_ID_BASE + d }))
      ]
    }).catch(() => {})
    const r = S.reminder
    // The check-in reminder (core/checkin-reminder.ts) is its own switch: on without the workout one.
    const checkin = reminderOf(S).on
    // The background check (lib/nudge-check.ts) follows what is scheduled: nothing, nothing to check.
    const check = (notifications: DayNotification[]): Promise<unknown> =>
      import('./nudge-check.ts').then(m => m.armNudgeCheck(S, notifications)).catch(() => {})
    if (!r?.on && !checkin) {
      await check([])
      return true
    }
    let perm = await LocalNotifications.checkPermissions()
    if (perm.display !== 'granted' && interactive) perm = await LocalNotifications.requestPermissions()
    if (perm.display !== 'granted') {
      await check([])
      return false
    }
    // Settings → Reminders → Sounds (lib/reminder-sounds.ts): each kind on the channel of its sound.
    const [workoutCh, checkinCh] = await reminderChannels(S)
    const notifications = onChannel(
      r?.on ? [...buildReminderNotifications(S), ...buildNudgeNotifications(S)] : [],
      workoutCh
    )
    const checkins = onChannel(
      checkin ? buildCheckinNotifications(S, { t, names: (keys: string[]) => checkinNames(S, keys, t) }) : [],
      checkinCh
    )
    // Exact when Android allows it; the "Alarms & reminders" screen only from the Settings switch (lib/exact-alarm.ts).
    if (notifications.length || checkins.length) {
      const { withoutAlarmPrompt } = await import('./exact-alarm.ts')
      const all: DayNotification[] = [...notifications, ...checkins]
      await LocalNotifications.schedule({
        notifications: await withoutAlarmPrompt(LocalNotifications, all, { prompt: interactive })
      })
    }
    await check(notifications)
    return true
  } catch {
    return false
  }
}

// Capacitor emits appStateChange when the native shell returns to the foreground. The visibility
// listener also covers WebView/browser transitions, and both are harmless on a non-mobile build.
let reminderSyncStarted = false
export function initReminderSync(getState: () => Profile): void {
  if (!MOBILE || reminderSyncStarted) return
  reminderSyncStarted = true
  const resync = () => {
    if (document.visibilityState === 'hidden') return
    syncReminder(getState()).catch(() => {})
  }
  document.addEventListener('visibilitychange', resync)
  // addListener is a promise of its own — it rejects when the App plugin is not behind the bridge
  // (a native project cap sync never updated, a custom platform) — so it is returned into the
  // catch below. Dropped inside a block, as it was before, that rejection went unhandled.
  import('@capacitor/app')
    .then(({ App }) =>
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) resync()
      })
    )
    .catch(() => {})
}

// Runs cb whenever the native shell returns to the foreground — the store pulls the account's
// state then, so a phone that sat in a pocket all afternoon shows what the desktop did. No-op
// off mobile; the store's own visibility/focus listeners cover the browser.
export function onAppActive(cb: () => void): void {
  if (!MOBILE) return
  // Returned, not dropped, for the same reason as in initReminderSync.
  import('@capacitor/app')
    .then(({ App }) =>
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) cb()
      })
    )
    .catch(() => {})
}

// WKWebView can't do blob-URL downloads, so the backup goes out through the OS share sheet
// (Files, AirDrop, mail, …) from a temp file instead.
export async function shareExport(json: string, filename: string): Promise<void> {
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
  const { Share } = await import('@capacitor/share')
  const w = await Filesystem.writeFile({
    path: filename,
    directory: Directory.Cache,
    data: json,
    encoding: Encoding.UTF8
  })
  await Share.share({ title: filename, url: w.uri })
}

// The same for a binary export — the backup with photos and videos (lib/backup-media.ts). The
// file crosses the native bridge as base64 in 3 MB pieces, never as one string the size of the
// whole zip, which could be a few hundred MB.
export async function shareExportBlob(blob: Blob, filename: string): Promise<void> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const { Share } = await import('@capacitor/share')
  const { toBase64 } = await import('./media-store-fs.ts')
  const CHUNK = 3 * 1024 * 1024
  for (let o = 0; o < blob.size || o === 0; o += CHUNK) {
    const data = toBase64(new Uint8Array(await blob.slice(o, o + CHUNK).arrayBuffer()))
    if (o === 0) await Filesystem.writeFile({ path: filename, directory: Directory.Cache, data })
    else await Filesystem.appendFile({ path: filename, directory: Directory.Cache, data })
    if (!blob.size) break
  }
  const { uri } = await Filesystem.getUri({ path: filename, directory: Directory.Cache })
  await Share.share({ title: filename, url: uri })
}

// Hand a self-contained HTML document (lib/report-print.ts) to the OS print flow.
// Android routes it through the system PrintManager — "Save as PDF", "Save to Drive", a real
// printer. The platform renders the PDF, so no PDF library rides in the bundle. The local `Print` plugin is
// registered natively (android MainActivity); on the web build this file's
// callers gate on MOBILE and never reach here.
// `paper` ('a4' | 'letter') is the size the sheet starts on (lib/print-doc.ts paperFor).
export async function printHtml(html: string, name: string, { paper = 'a4' }: { paper?: string } = {}): Promise<void> {
  const { registerPlugin } = await import('@capacitor/core')
  const Print = registerPlugin<{ printHtml(o: Record<string, unknown>): Promise<void> }>('Print')
  await Print.printHtml({ html, name, paper })
}

// "Auto-backup on changes" (Settings): a dated snapshot dropped into Documents/ForkLift/ —
// visible in a file manager, unlike the private mirror nativeSave keeps
// — so whatever the user points at that folder (a sync app, a manual copy) always has something
// recent. One file per day; later triggers the same day just overwrite it.
//
// The folder is ours alone (#161): until v1.3.9 the files landed in the Documents root, so a
// sync app pointed at them had to carry the whole Documents folder along, and a year of daily
// copies piled up there. Now each write keeps only the newest AUTO_BACKUP_KEEP in the folder.
// The root is never pruned: a manual export saved there carries the same name, and nothing
// tells it apart from an old automatic copy, so those stay for the person to clear (Import
// backup still reads either kind).
export const AUTO_BACKUP_DIR = 'ForkLift'
export const AUTO_BACKUP_KEEP = 14
// Only the exact names writeAutoBackup gives its files are ever pruned; anything else someone
// keeps in the folder is theirs.
// The 0.1.0 app named them opengym-backup-*; those are still its own, and pruned by their date.
const AUTO_BACKUP_NAME = /^(forklift|opengym)-backup-\d{4}-\d{2}-\d{2}(-[2-9])?\.json$/
const backupDate = (n: string): string => n.replace(/^[a-z]+-backup-/, '')

// Android's scoped storage lets an install write over, list and delete only the files it wrote
// itself. After a reinstall, or with the test build beside the real one, today's name can belong
// to the other install: writing it fails with EACCES, and that day went without a copy, silently.
// The copy then goes under the day's next name (-2 up to -9), which this install owns after its first write.
// The other install's files stay where they are; this one cannot see them to prune them.
export async function writeAutoBackup(state: unknown): Promise<void> {
  const day = todayISO()
  // A folder the person chose (Android, #161) comes first. When it can no longer be written —
  // the permission revoked, the folder deleted, the sync app gone — the copy goes to the default
  // folder after all, and Settings says so: a backup that silently stops is the one thing this
  // feature must not do.
  if (await writeToChosenFolder(state, day)) return
  let fs: FsModule
  try {
    fs = await import('@capacitor/filesystem')
  } catch {
    return
  }
  const write = (name: string) =>
    fs.Filesystem.writeFile({
      path: `${AUTO_BACKUP_DIR}/${name}`,
      directory: fs.Directory.Documents,
      data: JSON.stringify(state),
      encoding: fs.Encoding.UTF8,
      recursive: true
    })
  // The day's names in turn: a second earlier install (or a third) can own the first two, and that
  // day then went without a copy, silently, while the newest file there was another install's.
  let name: string | null = null
  for (const suffix of ['', '-2', '-3', '-4', '-5', '-6', '-7', '-8', '-9']) {
    const n = `forklift-backup-${day}${suffix}.json`
    try {
      await write(n)
      name = n
      break
    } catch {
      /* owned by another install, or the disk said no: the next name */
    }
  }
  if (!name) return // best effort — the private mirror in Directory.Data still has the data
  // Pruning waits for a successful write: a full disk must never cost the copies already there.
  await pruneAutoBackups(fs, name)
}

async function pruneAutoBackups({ Filesystem, Directory }: FsModule, written: string): Promise<void> {
  // Capacitor before 4 listed bare names; since then an object that also says what it is.
  let files: (string | { name?: string; type?: string } | null)[]
  try {
    files = (await Filesystem.readdir({ path: AUTO_BACKUP_DIR, directory: Directory.Documents })).files || []
  } catch {
    return
  }
  const older = files
    .filter(f => typeof f === 'string' || f?.type !== 'directory')
    .map(f => (typeof f === 'string' ? f : f?.name))
    // The copy just written is never a candidate, even if a clock set back makes it sort
    // below the others: it is one of the AUTO_BACKUP_KEEP whatever its date says.
    .filter((n): n is string => AUTO_BACKUP_NAME.test(n || '') && n !== written)
    // Newest first by the date in the name, which a sync app or a copy cannot disturb the way
    // it can a modification time.
    .sort((a, b) => (backupDate(a) < backupDate(b) ? 1 : backupDate(a) > backupDate(b) ? -1 : 0))
  for (const n of older.slice(AUTO_BACKUP_KEEP - 1)) {
    try {
      await Filesystem.deleteFile({ path: `${AUTO_BACKUP_DIR}/${n}`, directory: Directory.Documents })
    } catch {
      /* one stuck file does not stop the rest */
    }
  }
}
/* ------------------------------------------------- the backup folder (#161) --
   Android only: the system folder picker (Storage Access Framework) through the local
   BackupFolder plugin (android/.../BackupFolderPlugin.java), since @capacitor/filesystem cannot
   write into a picked folder. The choice is a fact of this phone, kept in its own private file
   and never in S: S syncs and exports, and a content:// address means nothing anywhere else.

   { uri, label }       the chosen folder, and its name as the picker showed it
   { lost, lostLabel }  the folder stopped accepting copies; they go to Documents/ForkLift again
   {}                   the default, Documents/ForkLift */
export const BACKUP_FOLDER_FILE = 'opengym-backup-folder.json'

// The plugin proxy lives here and is never handed through a promise: a Capacitor plugin proxy
// answers every property, `then` included, so a promise resolving to it never settles (#42/#58).
let folderPlugin: BackupFolderPlugin | null = null
async function loadFolderPlugin() {
  if (folderPlugin) return
  const { registerPlugin } = await import('@capacitor/core')
  folderPlugin = registerPlugin<BackupFolderPlugin>('BackupFolder')
}
/** The plugin, once loadFolderPlugin() has run. */
const plugin = (): BackupFolderPlugin => folderPlugin as BackupFolderPlugin

let folderState: BackupFolderState | null = null // the file's content once read; {} for the default
const folderListeners = new Set<(s: BackupFolderState) => void>()
const setFolderState = async (next: BackupFolderState): Promise<void> => {
  folderState = next
  await writeJsonFile(BACKUP_FOLDER_FILE, next)
  folderListeners.forEach(fn => {
    try {
      fn(next)
    } catch {
      /* a listener's problem */
    }
  })
}

/** Where auto-backup writes on this phone: { uri, label } | { lost, lostLabel } | {}. */
export async function backupFolder(): Promise<BackupFolderState> {
  if (!folderState) {
    const saved = await readJsonFile(BACKUP_FOLDER_FILE)
    folderState = saved && typeof saved === 'object' ? saved : {}
  }
  return folderState
}

/** Settings listens, so a fallback in the middle of a backup shows without a reload. */
export function onBackupFolderChange(fn: (s: BackupFolderState) => void): () => boolean {
  folderListeners.add(fn)
  return () => folderListeners.delete(fn)
}

/** Opens the system folder picker. Resolves to the new state, or null when cancelled. */
export async function chooseBackupFolder(): Promise<BackupFolderState | null> {
  await loadFolderPlugin()
  const picked = await plugin().pick()
  if (!picked?.uri) return null
  const before = await backupFolder()
  if (before.uri && before.uri !== picked.uri) await releaseFolder(before.uri)
  const next: BackupFolderState = { uri: picked.uri, label: picked.label || null }
  await setFolderState(next)
  return next
}

/** Back to Documents/ForkLift; also how the warning about a lost folder is put away. */
export async function resetBackupFolder(): Promise<BackupFolderState | null> {
  const before = await backupFolder()
  if (before.uri) await releaseFolder(before.uri)
  await setFolderState({})
  return folderState
}

async function releaseFolder(uri: string): Promise<void> {
  try {
    await loadFolderPlugin()
    await plugin().release({ uri })
  } catch {
    /* already gone */
  }
}

// True when today's copy is in the chosen folder. False with no folder chosen, and after a
// failure, which is recorded so Settings can say the copies went to the default folder.
async function writeToChosenFolder(state: unknown, day: string): Promise<boolean> {
  const folder = await backupFolder()
  const uri = folder.uri
  if (!uri) return false
  const name = `forklift-backup-${day}.json`
  try {
    await loadFolderPlugin()
    const { ok } = await plugin().check({ uri })
    if (!ok) throw new Error('permission lost')
    await plugin().write({ uri, name, data: JSON.stringify(state) })
  } catch {
    await setFolderState({ lost: true, lostLabel: folder.label || null })
    await releaseFolder(uri)
    return false
  }
  // Pruning waits for a successful write, and only ever touches the app's own dated names.
  try {
    await plugin().prune({ uri, keep: AUTO_BACKUP_KEEP, pattern: AUTO_BACKUP_NAME.source, written: name })
  } catch {
    /* housekeeping */
  }
  return true
}

// Tests only: forget the cached choice, as a fresh start of the app would.
export function _resetBackupFolder(): void {
  folderState = null
  folderPlugin = null
  folderListeners.clear()
}
