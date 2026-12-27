import { recordHintsOn } from '../lib/set-records.ts'
import { setRecoveryHint } from '../lib/recovery-hint.ts'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate, useParams, Navigate, type NavigateFunction } from 'react-router-dom'
import { useStore, DEF } from '../store/useStore.ts'
import {
  healthStatus,
  loadHealth,
  enableHealth,
  disableHealth,
  openHealthConnect,
  onHealthChange,
  enableRead,
  disableRead
} from '../lib/health-sync.ts'
import { HealthUpload } from '../components/HealthUpload.tsx'
import type { HealthFile, HealthStatus } from '../lib/health-sync.ts'
import { workoutControls } from '../lib/workout-controls.ts'
import { speedUnitOf } from '@forklift/core/speed'
import { activeVersion, runsBuiltIn } from '@forklift/exercise-catalogue'
import { formulaOf, FORMULA_NAMES } from '@forklift/core/onerm'
import { copyText } from '../lib/clipboard.ts'
import { useUI } from '../store/useUI.ts'
import { activeGym, gymLabel, switchGym } from '../lib/gym-inventory.ts'
import { todayISO, localTZ, weekStartOf, MONDAY, SUNDAY, SATURDAY, fmtClockTime, fmtPlate } from '@forklift/core/format'
import { inventoryFor, ownsPlates } from '@forklift/core/plates'
import { BAR_TYPES, ownBarDefault } from '@forklift/core/bar'
import { dumbbellsOf, ownsNoDumbbells } from '@forklift/core/dumbbells'
import { activeProfile as activeEquipment, benchKindOf, withBench, profileEquipment, ACC_V } from '../lib/equipment.ts'
import { effortOf, warmupEffortOn } from '@forklift/core/history'
import NewExDefaultsSheet, { newExLine } from '../components/NewExDefaultsSheet.tsx'
import WarmupRampSheet, { rampLine } from '../components/WarmupRampSheet.tsx'
import { unlock, chime, playOnSilentSupported, vibrateSupported, appleTouchDevice } from '../lib/sound.ts'
import { REST_SOUND_IDS, restSoundOf } from '../lib/rest-sounds.ts'
import { setSlot, slotChoice, toneFor, kindChoice, setKindSound, REST_KINDS } from '../lib/user-sounds.ts'
import { confirmBackupImport } from '../components/backup-restore.ts'
import { DeloadRows } from '../components/DeloadCard.tsx'
import { deleteWorkoutsSheet } from '../components/DeleteWorkouts.tsx'
import { CheckinReminderRow } from '../components/CheckinReminder.tsx'
import { scheduleModeOf, chooseRotation } from '@forklift/core/rotation'
import { queueOf } from '@forklift/core/queue'
import { weekTargetOf } from '@forklift/core/week-left'
import { bandsSheet } from '../components/Bands.tsx'
import { bandsOf } from '@forklift/core/bands'
import { muscleTargetsSheet } from '../components/WeeklySets.tsx'
import { aboutYouSheet } from '../components/StrengthLevel.tsx'
import { api, IS_ANDROID } from '../lib/api.ts'
import { pushSupported, enablePush, disablePush, sendTestPush, syncPushSubscription } from '../lib/push.ts'
import { wakeLockSupported } from '../lib/wakelock.ts'
import { t, tn, dateLocale } from '@forklift/core/i18n'
import { said } from '../lib/a11y-name.ts'
import { DEMO, REPO } from '../lib/demo.ts'
import { MOBILE, isAndroid, shareExport, shareExportBlob, syncReminder } from '../lib/mobile.ts'
import { NUDGE_COPY, NUDGE_TONES, toneOf } from '@forklift/core/nudge'
import { referencedFiles } from '@forklift/core/media-refs'
import { mediaStore } from '../lib/media-store.ts'
import { syncMedia, fetchToStore } from '../lib/media-sync.ts'
import { getMediaStatus, subscribeMediaStatus, pendingRefCount, localOnlyRefCount } from '../lib/media-owed.ts'
import { fmtMB, MB } from '../lib/media-limits.ts'
import { layoutSheet } from '../components/PageLayout.tsx'
import { useAppUpdate } from '../lib/app-update.ts'
import { UpdateRow } from '../components/UpdateCard.tsx'
import { RestRows, restSummary } from '../components/RestRows.tsx'
import { WARMUP_REST_LIKE_WORK, warmupRestChoice } from '@forklift/core/rest-defaults'
import {
  REST_MAX,
  REST_PAUSE_MIN,
  REST_PAUSE_MAX,
  REST_PAUSE_TIMES,
  WARMUP_TIMES,
  fmtRest,
  fmtDuration
} from '../lib/duration.ts'
import {
  confirmSheet,
  equipmentProfileSheet,
  plateInventorySheet,
  dumbbellInventorySheet,
  barDefaultsSheet,
  menuSheet
} from '../sheets.tsx'
import Icon from '../components/Icon.tsx'
import { durationSheet } from '../components/DurationPicker.tsx'
import { showsConnection, showsLocalLine } from '../components/SyncBanner.tsx'
import BackupFolderRow, { useBackupFolder, autoBackupSubtitle } from '../components/BackupFolderRow.tsx'
import { SetAsideSection } from '../components/SetAside.tsx'
import { ServerSyncSection, KeptChangesRows, leaveServer } from '../components/ServerSync.tsx'
import {
  PasswordRow,
  SessionsRow,
  SignInsRow,
  openPasswordSignIn,
  openPasswordRegister
} from '../components/PasswordAuth.tsx'
import FoodSettings from './FoodSettings.tsx'
import { useFood } from '../store/useFood.ts'
import { foodExport, withFood } from '../lib/backup-food.ts'
import { useSave } from '../lib/use-save.ts'
import { type UnitAnswer } from '../store/profile/types.ts'
import { warmupAutoOf } from '@forklift/core/warmup-ramp'
import { MACHINE_EQ, machinesSummary } from '../lib/machine-kinds.ts'
import { Section, Row, SelectRow, Switch, Segmented, Button } from '../components/ui.tsx'
import LiveWidgetSettings, { LiveWidgetCustomise } from '../components/LiveWidgetSettings.tsx'
import { countInSecFor } from '../lib/auto-holds.ts'
import { countInOptions } from '../lib/count-in-options.ts'
import { liveOff } from '../lib/live-activity.ts'
import LookRows from '../components/LookRows.tsx'
import ForgottenRows from '../components/ForgottenRows.tsx'
import { DefaultRuleRows, ProgressionRules } from '../components/ProgressionRules.tsx'
import { TimedModes, TimedModesRow } from '../components/TimedModes.tsx'
import { STEPS, profileStep, stepOverrides, applyStepToAll, fmtStepLabel } from '../lib/weight-step.ts'
import { PAGES, ROOT_GROUPS, pageVisible, onRoot } from './settings-pages.ts'
import ScaleSettings from './ScaleSettings.tsx'
import { refreshScale, useScale } from '../store/useScale.ts'
import { platformNow } from '../lib/platform-now.ts'
import { pathBefore } from '../lib/nav.ts'
import IntegrationsPage from './Integrations.tsx'
import ApiTokensPage from './ApiTokens.tsx'
import { isOn } from '@forklift/core/modules'
import { csvExportSheet } from '../components/CsvExportSheet.tsx'
import { dailyModeOf, settleAll, type WeighInState } from '@forklift/core/weigh-ins'
import { readOrientation, setOrientation } from '../lib/orientation.ts'
import { AvatarFace, AvatarSection } from '../components/Avatar.tsx'
import { reportProblem } from '../lib/report-problem.ts'
import NetworkLogPage, { NetworkLogRow } from './NetworkLog.tsx'
import ReminderSounds from '../components/ReminderSounds.tsx'
import FoodReminderSettings from '../components/FoodReminderSettings.tsx'
import DisplayRows from '../components/DisplayRows.tsx'
import { backToFixedWeek } from '../lib/fixed-week.ts'
import type { EquipProfile, State, WeightUnit } from '@forklift/core/model'
import { noonOf } from '@forklift/core/time'

/** What the store's update takes, and the toast. */
type Update = (fn: (s: State) => void) => void
type Toast = (msg: string) => void

/** The workout-day reminder and its nudge (S.reminder). */
interface Reminder {
  on?: boolean
  time?: string
  tz?: string | null
  nudge?: boolean
  tone?: string
}
const reminderOf = (S: State) => S.reminder as Reminder | undefined

/* Settings (v1.3.11). The root is one screen: an account card and a row per page under four
   headings (/settings/<page>). Rare things live one level further down (Workout → Fine-tuning).
   settings-pages.ts says which page holds what. `page` is the open page (null for the root). */

// The route: /settings and /settings/<page>. An unknown page, or one this device does not have,
// goes back to the root.
export function SettingsRoute() {
  const { page } = useParams()
  // A page of an area this build lacks (core/modules.ts) goes back to the root too.
  const apiTokens = useStore(s => !!s.config?.api_tokens)
  const ctx = {
    user: useStore(s => s.user),
    mobile: MOBILE,
    demo: DEMO,
    apiTokens,
    android: MOBILE, // the health page itself says when there is no Health Connect
    scale: useScale(s => s.supported) ?? undefined,
    mod: (id: string) => isOn(null, id)
  }
  const meta = page ? PAGES[page] : undefined
  if (page && (!meta || !pageVisible(meta.parent || page, ctx) || !pageVisible(page, ctx)))
    return <Navigate to="/settings" replace />
  return <Settings key={page || 'root'} page={page || null} />
}

const scalePage = () => <ScaleSettings />
/** Whether this phone can read a scale over Bluetooth, which the root asks it; undefined until it has answered. */
function useScaleThere(ask: boolean): boolean | undefined {
  useEffect(() => {
    if (MOBILE && ask) void refreshScale()
  }, [ask])
  return useScale(s => s.supported) ?? undefined
}

// The Food row's value: "kcal · g", "kJ · oz".
const foodPreview = (p: { energyUnit?: string; unitSystem?: string }) =>
  (p.energyUnit === 'kj' ? 'kJ' : t('kcal')) + ' · ' + (p.unitSystem === 'imperial' ? 'oz' : 'g')

// "Mon" / "Sun", for the Plan & schedule row's preview.
const shortWeekday = (day: number) => {
  try {
    return new Intl.DateTimeFormat(dateLocale(), { weekday: 'short' }).format(
      noonOf(day === 0 ? '2024-01-07' : '2024-01-01')
    )
  } catch {
    return day === 0 ? 'Sun' : 'Mon'
  }
}

// Running as an installed app (home-screen web app or the phone app): no install tip then.
const standalone = () => {
  try {
    return !!(window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)
  } catch {
    return false
  }
}

// Apple devices, the iPad included (it says Macintosh): the install tip's Safari wording. Read here
// rather than from lib/api.ts, whose test mocks across the Settings suites only carry IS_ANDROID.
const APPLE_UA = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)

const rulesPage = () => <ProgressionRules />
const timersPage = () => <TimedModes />

/* ---------------- what the pages do, outside the screen ---------------- */

const say = (message: string) => useUI.getState().toast(message)

type UnitChoice = { unit: WeightUnit; convert: boolean }
/** What to say of a switch that the screen does not show by itself. */
const unitNews = (): Record<Exclude<UnitAnswer, 'done'>, string> => ({
  offline: t('Switching kg and lb needs a connection to your server. Nothing was changed.'),
  unheard: t('No answer from your server. If it did switch, this device follows once it is connected again.'),
  refused: t('Your server did not switch the unit. Try again.')
})

// Two honest choices on a unit switch (issue #22): convert the numbers, or keep them and only
// change the label — the old behaviour, still right for someone who logged in lb all along
// under a kg label. Closing the sheet leaves the unit as it was.
function askUnitSwitch(S: State, v: WeightUnit, choose: (to: UnitChoice) => void) {
  if (v === S.unit) return
  menuSheet({
    title: t('Convert to {0}?', v),
    subtitle: t(
      'Every stored weight (logged sets, working weights, routine targets, body weight, bar weights) is in {0}. Convert the numbers, or keep them and only change the label?',
      S.unit
    ),
    items: [
      { icon: 'calculator', label: t('Convert the numbers'), onClick: () => choose({ unit: v, convert: true }) },
      {
        icon: 'pencil',
        label: t('Keep the numbers, change the label'),
        onClick: () => choose({ unit: v, convert: false })
      }
    ]
  })
}

// Fixed Week or Rotation. A live queue always wins (scheduleModeOf, core/rotation.ts) — a queue
// written by a planner switches the app to Rotation on its own — but choosing Rotation with
// nothing built yet has no queue to derive from, so S.scheduleMode is what keeps it selected
// (and the weekday grid hidden, on both Home and Plan) until the first routine is added.
// Fixed Week behaves as on Plan (views/Plan.tsx setMode), with the same words: with no loop
// running there is nothing to lose and it switches at once; a running loop asks first.
function chooseScheduleMode(S: State, v: string, update: Update) {
  const liveQ = queueOf(S)
  if (v === scheduleModeOf(S)) return
  if (v === 'week') {
    // A planner's own queue is never this app's to drop — this control is text-only while one
    // is live (below), but the guard stays here too rather than trust the render alone.
    backToFixedWeek(!!liveQ)
    return
  }
  // The same switch as Plan's "How you train" (core/rotation.ts). With nothing to start (no
  // saved sequence, or a malformed queue Plan has to sort out) the choice holds and you stay
  // here: the page then offers the way to Plan (below), so picking a value never leaves it.
  update((s: State) => {
    chooseRotation(s)
  })
}

// One file for gym and food: the profile, plus the food diary's export when the server gives it
// (lib/backup-food.ts). Signed out or offline, the backup is the profile alone; `done` is what to say once it is saved.
async function backupWithFood() {
  const st = useStore.getState()
  const food = st.user ? await foodExport() : null
  const noFood = !!st.user && food == null
  const done = noFood ? t('Backup exported without your food. Try again online.') : t('Backup exported')
  return { backup: withFood(useStore.getState().S, food), noFood, done }
}
// Reads the store at the moment of the tap: the sheet that asks before a sign-out offers it too,
// and the copy it exports is the one that has not reached the server.
async function doExport() {
  const { backup, done } = await backupWithFood()
  const json = JSON.stringify(backup, null, 2)
  const name = 'forklift-backup-' + todayISO() + '.json'
  // WKWebView can't download blob URLs — the native build hands the file to the share sheet.
  if (MOBILE) {
    try {
      await shareExport(json, name)
      say(done)
    } catch {
      /* share sheet dismissed */
    }
    return
  }
  const blob = new Blob([json], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
  say(done)
}
// "Export with photos & videos": the same JSON plus every file the state refers to, in a zip
// (lib/backup-media.ts). Signed in, a file this device never downloaded is fetched for it; one
// nobody has is left out and counted. The sign-out sheet offers it while media are waiting.
async function doExportZip() {
  const { exportBackupZip } = await import('../lib/backup-media.ts')
  const st = useStore.getState()
  const signedIn = !!(st.user && st.config?.media)
  const { backup, noFood, done } = await backupWithFood()
  let out
  try {
    out = await exportBackupZip(backup, { fetchOne: signedIn ? fetchToStore : null })
  } catch {
    say(t('Something went wrong'))
    return
  }
  const name = 'forklift-backup-' + todayISO() + '.zip'
  if (out.missing) {
    const files = tn('{0} file could not be included', '{0} files could not be included', out.missing)
    say(noFood ? `${files}. ${done}` : files)
  }
  if (MOBILE) {
    try {
      await shareExportBlob(out.blob, name)
      if (!out.missing) say(done)
    } catch {
      /* share sheet dismissed */
    }
    return
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(out.blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  if (!out.missing) say(done)
}
// Import takes the JSON backup and the zip alike, told apart by their first bytes. A zip's
// files go into the local store only once the import is confirmed, each checked against its
// name first; the state's media refs and links pass the usual gates (lib/backup-media.ts).
async function doImport(ev: React.ChangeEvent<HTMLInputElement>) {
  const f = ev.target.files![0]
  if (!f) return
  ev.target.value = ''
  let read
  try {
    const { readBackupFile } = await import('../lib/backup-media.ts')
    read = await readBackupFile(f)
  } catch (e) {
    const { backupImportError } = await import('../lib/backup-media.ts')
    say(backupImportError(e))
    return
  }
  await confirmBackupImport(read)
}

/** Disconnect, the two sign-outs and the reset, each behind its confirm. */
function leaveActions(S: State, user: unknown, nav: NavigateFunction, resetAll: Store['resetEverything']) {
  /* Disconnect (phone), Sign out, Sign out everywhere. None of them wipes this device while the
     server is missing a change: the confirm no longer promises a sync it never checked, and when
     something is owed, a second sheet says how much and offers to try again, to export a backup,
     or to go ahead anyway with the changes kept on this device (components/ServerSync.tsx).
     "Sign out everywhere" also ends every phone's device token: they sign in again with the
     password, and the confirm says so. Failing, it touches
     nothing local: still signed in here, and the toast says so. */
  const kept = t(
    'The changes your server has not seen are kept on this device, and added back when it connects as this account again.'
  )
  // A workout running here is kept aside by the sign-out (useStore stashActive): the confirm says so.
  const running = () =>
    S.active ? ' ' + t('You have a workout running. It waits on this device until you’re back on this account.') : ''
  const leave = (kind: 'disconnect' | 'signout' | 'everywhere', after?: string) =>
    leaveServer(kind, {
      exportBackup: doExport,
      exportBackupZip: doExportZip,
      done: r => {
        nav('/home')
        if (r.stashed) say(kept)
        else if (after) say(after)
      }
    })
  const disconnect = () =>
    confirmSheet({
      title: t('Disconnect from your server?'),
      message:
        t(
          'This phone disconnects from your server and its copy of your account is removed. First it checks that your server has every change. If not, you choose what happens to them.'
        ) + running(),
      confirmText: t('Disconnect'),
      danger: true,
      onConfirm: () => leave('disconnect', t('Disconnected. Connect again to keep using ForkLift.'))
    })
  const signOutHere = () =>
    confirmSheet({
      title: t('Sign out?'),
      message:
        t(
          'Your data is removed from this browser; your profile on the server keeps it. First it checks that the server has every change. If not, you choose what happens to them.'
        ) + running(),
      confirmText: t('Sign out'),
      danger: true,
      onConfirm: () => leave('signout')
    })
  const signOutEverywhere = () =>
    confirmSheet({
      title: t('Sign out everywhere?'),
      message:
        t('Signs this profile out on every browser and phone, including this one. Sign in again with your password.') +
        running(),
      confirmText: t('Sign out everywhere'),
      danger: true,
      onConfirm: () => leave('everywhere', t('Signed out on all devices'))
    })
  // Signed in, the empty state is pushed to the profile like any other change, so the wipe
  // reaches the server and every device that syncs with it — the dialog has to say so.
  const resetEverything = () =>
    confirmSheet({
      title: t('Reset everything?'),
      message: user
        ? t(
            'Deletes your plan, workouts, body weight, photos and videos from your profile on this server and on every signed-in device. This cannot be undone. Everything under Food stays.'
          )
        : useStore.getState().copyOwner()
          ? t(
              'Deletes your plan, workouts, body weight, photos and videos on this device, and from your profile on your server once you sign in again. This cannot be undone. Everything under Food stays.'
            )
          : t('Deletes your plan, workouts, body weight, photos and videos on this device. This cannot be undone.'),
      confirmText: t('Delete everything'),
      danger: true,
      onConfirm: () => {
        resetAll()
        nav('/home')
        say(t('All data reset'))
        clearMediaAfterReset(!!user).catch(() => {})
      }
    })
  return { disconnect, signOutHere, signOutEverywhere, resetEverything }
}

/** What the pages and the search need to know about this device (settings-pages.ts). */
function searchCtxOf(o: {
  S: State
  user: unknown
  sync: unknown
  config: { api_tokens?: unknown } | null | undefined
  android: boolean
  wakeOK: boolean
  hasMedia: boolean
  signupOpen: boolean
  canVibrate: boolean
  externalQ: boolean
}) {
  const { S, user, sync, config, android, wakeOK, hasMedia, signupOpen, canVibrate, externalQ } = o
  return {
    user,
    mobile: MOBILE,
    android,
    demo: DEMO,
    wakeOK,
    hasMedia,
    signupOpen,
    sound: !!S.sound,
    playOnSilent: playOnSilentSupported(),
    canVibrate,
    vibrate: S.vibrate !== false,
    recordHints: recordHintsOn(S),
    effortScale: effortOf(S) !== 'none',
    profiles: (S.equipProfiles || []).length > 0,
    pushOK: !MOBILE && pushSupported(),
    reminderOn: !!reminderOf(S)?.on,
    nudge: !!reminderOf(S)?.nudge,
    autoBackup: !!S.autoBackup,
    synced: !!sync,
    installTip: !MOBILE && !standalone(),
    androidWeb: IS_ANDROID,
    desktopWeb: !IS_ANDROID && !APPLE_UA,
    apiTokens: !!config?.api_tokens,
    rotation: scheduleModeOf(S) === 'rotation' && !externalQ,
    // Which feature areas this build has (pageVisible asks it, core/modules.ts).
    mod: (id: string) => isOn(S, id)
  }
}

// The value a root row shows, so most questions are answered without opening the page.
function previewsOf(S: State, canVibrate: boolean, foodPrefs: { energyUnit?: string; unitSystem?: string }) {
  const mode = scheduleModeOf(S)
  const activeProfile = (S.equipProfiles || []).find(p => p.id === S.activeEquipId)
  const themeLabel =
    ({ dark: t('Dark'), light: t('Light'), system: t('System') } as Record<string, string>)[S.theme || 'dark'] ||
    t('Dark')
  const preview: Record<string, (() => string) | undefined> = {
    workout: () => restSummary(S),
    alerts: () =>
      [
        S.sound ? t('Sound') : null,
        canVibrate && S.vibrate !== false ? t('Vibrate') : null,
        S.timerFlash ? t('Flash') : null
      ]
        .filter(Boolean)
        .join(' · ') || t('Silent'),
    reminders: () => (reminderOf(S)?.on ? fmtClockTime(reminderOf(S)?.time || DEF.reminder.time) : t('Off')),
    plan: () => (mode === 'rotation' ? t('Rotation') : t('Fixed Week')) + ' · ' + shortWeekday(weekStartOf(S)),
    units: () => S.unit || 'kg',
    equipment: () =>
      S.equipFilterOn && activeProfile ? (activeProfile.name ?? '') : activeEquipment(S)?.name || t('Everything'),
    look: () => themeLabel,
    food: () => foodPreview(foodPrefs),
    data: () => '',
    integrations: () => '',
    scale: () => (useScale.getState().on ? t('On') : t('Off')),
    about: () => 'v' + __APP_VERSION__
  }
  return preview
}

// Default for a rest-pause burst added live on a plain set. A planned exercise's own "Rest (s)"
// (in its drop set / burst config) overrides it, the same way the main rest timer is the
// fallback for an exercise without a rest of its own. From 5 s to 5 min: the burst's
// rest is never 0 (core/history.ts keeps it at 5 s at least).
function RestPauseRow({ S, update }: { S: State; update: Update }) {
  return (
    <Row
      icon="bolt"
      iconTint="var(--orange)"
      title={t('Rest-pause rest')}
      value={fmtDuration(S.restPauseSec || 15)}
      accessory="chevron"
      onClick={() =>
        durationSheet({
          title: t('Rest-pause rest'),
          value: S.restPauseSec || 15,
          times: REST_PAUSE_TIMES,
          min: REST_PAUSE_MIN,
          max: REST_PAUSE_MAX,
          footer: t('The short break between the bursts of a rest-pause set.'),
          onDone: v =>
            update((s: State) => {
              s.restPauseSec = v
            })
        })
      }
    />
  )
}

// The rest between warm-up sets for every exercise without its own (Discord: seals' "separate
// warm-up rest"). Absent is half the work sets' rest (core/rest-defaults.ts warmupRestChoice).
function WarmupRestRow({ S, update }: { S: State; update: Update }) {
  const warmAll = warmupRestChoice(S.warmupRestSec)
  const setWarm = (v: number | null) =>
    update((s: State) => {
      if (v === null) delete s.warmupRestSec
      else s.warmupRestSec = v
    })
  return (
    <Row
      icon="timer"
      iconTint="var(--yellow)"
      title={t('Rest between warm-ups')}
      accessory="chevron"
      subtitle={t('The last warm-up still gets the full rest before your first work set.')}
      value={
        warmAll === 'half'
          ? t('Half the work sets')
          : warmAll === 'work'
            ? t('Like the work sets')
            : warmAll > 0
              ? fmtRest(warmAll)
              : t('No timer')
      }
      onClick={() =>
        menuSheet({
          title: t('Rest between warm-ups'),
          items: [
            { icon: 'timer', label: t('Half the work sets'), on: warmAll === 'half', onClick: () => setWarm(null) },
            {
              icon: 'timer',
              label: t('Like the work sets'),
              on: warmAll === 'work',
              onClick: () => setWarm(WARMUP_REST_LIKE_WORK)
            },
            { icon: 'pause', label: t('No timer'), on: warmAll === 0, onClick: () => setWarm(0) },
            {
              icon: 'clock',
              label: t('Pick a time'),
              on: typeof warmAll === 'number' && warmAll > 0,
              onClick: () =>
                durationSheet({
                  title: t('Rest between warm-ups'),
                  value: typeof warmAll === 'number' && warmAll > 0 ? warmAll : 30,
                  times: WARMUP_TIMES,
                  max: REST_MAX,
                  off: t('No timer'),
                  onDone: v => setWarm(v > 0 ? v : 0)
                })
            }
          ]
        })
      }
    />
  )
}

// The rest into the next exercise for every exercise without its own (D#487). Absent is like
// the work sets, 0 no timer (core/supersetFlow.ts transitionRestFor).
function NextRestRow({ S, update }: { S: State; update: Update }) {
  const nextAll = typeof S.nextRestSec === 'number' ? S.nextRestSec : null
  const setNext = (v: number | null) =>
    update((s: State) => {
      if (v === null) delete s.nextRestSec
      else s.nextRestSec = v
    })
  return (
    <Row
      icon="timer"
      iconTint="var(--teal)"
      title={t('Rest before the next exercise')}
      accessory="chevron"
      subtitle={t('After the last set of an exercise, while you walk to the next machine.')}
      value={nextAll === null ? t('Like the work sets') : nextAll > 0 ? fmtRest(nextAll) : t('No timer')}
      onClick={() =>
        menuSheet({
          title: t('Rest before the next exercise'),
          items: [
            { icon: 'timer', label: t('Like the work sets'), on: nextAll === null, onClick: () => setNext(null) },
            { icon: 'pause', label: t('No timer'), on: nextAll === 0, onClick: () => setNext(0) },
            {
              icon: 'clock',
              label: t('Pick a time'),
              on: nextAll !== null && nextAll > 0,
              onClick: () =>
                durationSheet({
                  title: t('Rest before the next exercise'),
                  value: nextAll !== null && nextAll > 0 ? nextAll : 120,
                  max: REST_MAX,
                  off: t('No timer'),
                  onDone: v => setNext(v > 0 ? v : 0)
                })
            }
          ]
        })
      }
    />
  )
}

/**
 * Whether there may be photos or videos: the rows about them only show then. The profile does not say
 * whether a food has a picture, so a server that keeps those counts as well.
 */
const holdsMedia = (S: State, config: { media?: Record<string, unknown> | null } | null): boolean =>
  referencedFiles(S).length > 0 || !!config?.media?.food

export default function Settings({ page = null }: { page?: string | null }) {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const sync = useStore(s => s.sync)
  const config = useStore(s => s.config)
  // One profile per server: creating it is offered only while the server has none.
  const signupOpen = config?.signup_open === true
  const { update, resetEverything: resetAll, resetDemo } = useStore()
  const toast = useUI(s => s.toast)
  const fileRef = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const wakeOK = wakeLockSupported()
  // Per device (lib/orientation.ts), so local state and not S.
  const [orient, setOrient] = useState(readOrientation)

  // A planner's own queue (no rotationId, or one that doesn't match the saved rotation here) is
  // not this app's to switch off or overwrite. The Scheduling row goes read-only for it.
  const liveQ = queueOf(S)
  const externalQ = !!liveQ && (!S.rotation || liveQ.rotationId !== S.rotation.id)

  const [android, setAndroid] = useState(() => MOBILE && platformNow() === 'android')
  const selfUpdate = useAppUpdate(s => s.on)
  // Where auto-backup writes on this Android phone, for the Auto-backup row's own subtitle.
  const [backupDir] = useBackupFolder(MOBILE && android && !!S.autoBackup)

  useEffect(() => {
    if (MOBILE) void isAndroid().then(setAndroid)
  }, [page])

  const hasMedia = holdsMedia(S, config)
  const { disconnect, signOutHere, signOutEverywhere, resetEverything } = leaveActions(S, user, nav, resetAll)
  const canVibrate = vibrateSupported()
  const ctx = {
    ...searchCtxOf({ S, user, sync, config, android, wakeOK, hasMedia, signupOpen, canVibrate, externalQ }),
    scale: useScaleThere(!page)
  }
  const on = (id: string) => isOn(S, id)
  const mode = scheduleModeOf(S)
  const foodPrefs = useFood(s => s.prefs)
  const preview = previewsOf(S, canVibrate, foodPrefs)

  const open = (id: string) => {
    nav('/settings/' + id)
  }
  // Back the way you came when there is a way (the browser's back, Android's back, this button
  // all do the same); a page opened from a link with nothing behind it goes up to its parent.
  const back = () => {
    const parentId = page ? PAGES[page]?.parent : undefined
    const up = parentId ? '/settings/' + parentId : '/settings'
    if ((window.history.state?.idx || 0) > 0) nav(-1)
    else nav(up, { replace: true })
  }

  /* ---------------- the pages ---------------- */
  const p: PageCtx = {
    nav,
    S,
    user,
    signupOpen,
    update,
    resetDemo,
    toast,
    fileRef,
    wakeOK,
    orient,
    setOrient,
    liveQ,
    externalQ,
    android,
    selfUpdate,
    backupDir,
    hasMedia,
    canVibrate,
    on,
    mode,
    open,
    disconnect,
    signOutHere,
    signOutEverywhere,
    resetEverything,
    setScheduleMode: (v: string) => chooseScheduleMode(S, v, update),
    restPauseRow: <RestPauseRow S={S} update={update} />,
    warmupRestRow: <WarmupRestRow S={S} update={update} />,
    nextRestRow: <NextRestRow S={S} update={update} />
  }
  const pages = {
    integrations: () => <IntegrationsPage />,
    'api-tokens': () => <ApiTokensPage />,
    // The phone's health store (#200, #544): its switches, moved here from Data & backup in 1.4.4.
    'health-connect': () => <HealthPage S={S} toast={toast} />,
    network: () => <NetworkLogPage />,
    rules: rulesPage,
    timers: timersPage,

    live: () => <LiveWidgetSettings />,
    food: () => <FoodSettings />,
    scale: scalePage,
    'live-custom': () => <LiveWidgetCustomise />,
    workout: () => <WorkoutPage p={p} />,

    advanced: () => <AdvancedPage p={p} />,

    alerts: () => <AlertsPage p={p} />,

    reminders: () => <RemindersPage p={p} />,

    plan: () => <PlanPage p={p} />,

    units: () => <UnitsPage p={p} />,

    equipment: () => <EquipmentCard S={S} update={update} />,

    look: () => <LookPage p={p} />,

    data: () => <DataPage p={p} />,

    about: () => <AboutPage p={p} />,

    account: () => <AccountPage p={p} />
  }

  /* ---------------- a page ---------------- */
  const shown = page ? PAGES[page] : undefined
  const pageOf = page ? (pages as Record<string, (() => React.ReactNode) | undefined>)[page] : undefined
  if (page && shown && pageOf) {
    const parent = shown.parent
    return (
      <div className="narrow" ref={body}>
        <div className="sp-nav">
          {/* Named by what it says ("Settings", "Workout"), so a voice command for the visible
            word finds it; the chevron is hidden from assistive tech. */}
          <button
            className="sp-back"
            data-tour="sp-back"
            data-back={
              ((window.history.state?.idx || 0) > 0 ? pathBefore() : null) ||
              (parent ? '/settings/' + parent : '/settings')
            }
            onClick={back}
          >
            <Icon name="chevronLeft" />
            <span>{parent ? t(PAGES[parent]?.title ?? '') : t('Settings')}</span>
          </button>
          <h1 className="sp-title">{t(shown.title)}</h1>
        </div>
        {pageOf()}
      </div>
    )
  }

  /* ---------------- the root ---------------- */
  return <SettingsRoot ctx={ctx} preview={preview} open={open} user={user} sync={sync} home={() => nav('/home')} />
}

type Store = ReturnType<typeof useStore.getState>
type Leave = ReturnType<typeof leaveActions>
/** What Settings hands every page. */
interface PageCtx {
  nav: NavigateFunction
  S: State
  user: Store['user']
  signupOpen: boolean
  update: Update
  resetDemo: Store['resetDemo']
  toast: ReturnType<typeof useUI.getState>['toast']
  fileRef: React.RefObject<HTMLInputElement | null>
  wakeOK: boolean
  orient: ReturnType<typeof readOrientation>
  setOrient: (v: ReturnType<typeof readOrientation>) => void
  liveQ: ReturnType<typeof queueOf>
  externalQ: boolean
  android: boolean
  selfUpdate: ReturnType<typeof useAppUpdate.getState>['on']
  backupDir: ReturnType<typeof useBackupFolder>[0]
  hasMedia: boolean
  canVibrate: boolean
  on: (id: string) => boolean
  mode: ReturnType<typeof scheduleModeOf>
  open: (id: string) => void
  disconnect: Leave['disconnect']
  signOutHere: Leave['signOutHere']
  signOutEverywhere: Leave['signOutEverywhere']
  resetEverything: Leave['resetEverything']
  setScheduleMode: (v: string) => void
  restPauseRow: React.ReactNode
  warmupRestRow: React.ReactNode
  nextRestRow: React.ReactNode
}
function WorkoutPage({ p }: { p: PageCtx }) {
  const { S, update, on, open, restPauseRow, warmupRestRow, nextRestRow } = p
  return (
    <>
      {/* Warm-ups that build themselves from the work weight (#156, core/warmup-ramp.ts). Off by
        default, so nothing changes until someone asks; an exercise can still pick Auto, its own
        rows or none in its settings, and one with its own number of ramp sets keeps them. */}
      {on('plates') && (
        <Section
          title={t('Warm-ups')}
          footer={t(
            'Built from your work weight and rounded to this gym’s plates and dumbbells. An exercise can pick its own in its settings.'
          )}
        >
          <SelectRow
            icon="sunrise"
            iconTint="var(--orange)"
            title={t('Automatic warm-ups')}
            value={warmupAutoOf(S)}
            onChange={v =>
              update((s: State) => {
                s.warmupAuto = v
              })
            }
            options={[
              { value: 'off', label: t('Off'), subtitle: t('Only the warm-ups you plan yourself.') },
              {
                value: 'compounds',
                label: t('Compound lifts'),
                subtitle: t('Squats, presses, rows and friends get a ramp. Curls and raises start cold.')
              },
              {
                value: 'all',
                label: t('Every loaded lift'),
                subtitle: t('Heavy lifts get more rungs, light ones one or none.')
              }
            ]}
          />
        </Section>
      )}
      <Section
        title={t('Rest')}
        footer={t('Each exercise can have its own rest too. Set it in the exercise settings of a routine.')}
      >
        <RestRows />
        {warmupRestRow}
        {nextRestRow}
        {restPauseRow}
      </Section>
      <LoggingSection p={p} />
      <BeforeSection p={p} />
      {/* A workout left running (lib/forgotten-workout.ts): the phone app asks and ends it. */}
      {MOBILE && <ForgottenRows />}
      <Section>
        {/* The running workout away from the app: the phone's notification (components/LiveWidgetSettings.tsx). */}
        <Row
          icon="layout"
          iconTint="var(--green)"
          title={t('Live widget')}
          subtitle={t('Notification')}
          value={MOBILE && liveOff() ? t('Off') : undefined}
          accessory="chevron"
          onClick={() => open('live')}
        />
        <Row
          icon="wrench"
          iconTint="var(--grey)"
          title={t('Fine-tuning')}
          subtitle={t('Buttons, timed sets')}
          accessory="chevron"
          onClick={() => open('advanced')}
        />
      </Section>
    </>
  )
}

function LoggingSection({ p }: { p: PageCtx }) {
  const { S, update, on } = p
  return (
    <>
      <Section title={t('Logging')}>
        {/* Two names for the same judgement, so the column asks in the scale you already think in.
          The (i) sits before the control: you read it on the way to the choice, not after it. */}
        {on('effort') && (
          <Row icon="gauge" iconTint="var(--purple)" title={t('Effort per set')}>
            <button className="helpbtn" aria-label={t('What are RIR and RPE?')} onClick={effortHelpSheet}>
              <Icon name="info" />
            </button>
            <Segmented
              className="seg-inline"
              options={[
                { value: 'none', label: t('Off') },
                { value: 'rir', label: t('RIR') },
                { value: 'rpe', label: t('RPE') }
              ]}
              value={effortOf(S)}
              onChange={v =>
                update((s: State) => {
                  s.effort = v
                  delete s.showRir
                })
              }
            />
          </Row>
        )}
        {/* Off: warm-up rows lose their effort cell, in every layout and Focus (#1374). */}
        {effortOf(S) !== 'none' && (
          <Row
            icon="sunrise"
            iconTint="var(--orange)"
            title={t('Rate warm-ups too')}
            subtitle={t('Off keeps RIR or RPE for the sets that count.')}
          >
            <Switch
              aria-label={t('Rate warm-ups too')}
              checked={warmupEffortOn(S)}
              onChange={v =>
                update((s: State) => {
                  s.warmupEffort = v
                })
              }
            />
          </Row>
        )}
        {/* The line under each exercise that the rows are held against (#173). Tapping the line in
          a workout switches it too; this is where the choice can be found without knowing that. */}
        <SelectRow
          icon="history"
          iconTint="var(--blue)"
          title={t('Shown under each exercise')}
          value={S.logRef === 'best' ? 'best' : 'last'}
          onChange={v =>
            update((s: State) => {
              s.logRef = v
            })
          }
          options={[
            { value: 'last', label: t('Last time'), subtitle: t('What you did the last time, in that routine.') },
            {
              value: 'best',
              label: t('Best set'),
              subtitle: t('Your heaviest set of the exercise, from any workout.')
            }
          ]}
        />
        {/* Each finished set against the same set last time (#907, lib/set-trend.ts), in the
          workout and in History. On unless switched off. */}
        <Row
          icon="arrowUp"
          iconTint="var(--green)"
          title={t('Compare sets with last time')}
          subtitle={t('A small ↑, = or ↓ on each set you finish, in the workout and in History.')}
        >
          <Switch
            aria-label={t('Compare sets with last time')}
            checked={S.setTrend !== false}
            onChange={v =>
              update((s: State) => {
                s.setTrend = v
              })
            }
          />
        </Row>
        {/* Records on the set (lib/set-records.ts): the trophy the moment a set beats a record, the
          same mark in History, and the quiet line before a set. All on unless switched off. */}
        <Row
          icon="trophy"
          iconTint="var(--yellow)"
          title={t('Record trophies')}
          subtitle={t('A trophy and a buzz the moment a set beats a record, and the same mark in History.')}
        >
          <Switch
            aria-label={t('Record trophies')}
            checked={S.liveRecords !== false}
            onChange={v =>
              update((s: State) => {
                s.liveRecords = v
              })
            }
          />
        </Row>
        {S.liveRecords !== false && (
          <Row
            icon="bell"
            iconTint="var(--orange)"
            title={t('Cheer on a record')}
            subtitle={t('Two happy notes after the tick, when sounds are on.')}
          >
            <Switch
              aria-label={t('Cheer on a record')}
              checked={S.recordSound !== false}
              onChange={v =>
                update((s: State) => {
                  s.recordSound = v
                })
              }
            />
          </Row>
        )}
        <Row
          icon="target"
          iconTint="var(--blue)"
          title={t('How close to a record')}
          subtitle={t('Under the next set: its share of your best e1RM and the reps a record needs.')}
        >
          <Switch
            aria-label={t('How close to a record')}
            checked={S.recordHints !== false}
            onChange={v =>
              update((s: State) => {
                s.recordHints = v
              })
            }
          />
        </Row>
        {/* QOL Q10: 2 × 8 instead of 3 × 10 for everything you add (core/history.ts newExDefaultsOf). */}
        <Row
          icon="plus"
          iconTint="var(--green)"
          title={t('New exercises start with')}
          value={newExLine(S)}
          accessory="chevron"
          onClick={() => useUI.getState().openSheet((close: () => void) => <NewExDefaultsSheet close={close} />)}
        />
        {/* #1423: one warm-up ramp of your own instead of the built-in one (core/warmup-ramp.ts rampOf). */}
        {on('plates') && (
          <Row
            icon="sunrise"
            iconTint="var(--orange)"
            title={t('Your warm-up ramp')}
            value={rampLine(S)}
            accessory="chevron"
            onClick={() => useUI.getState().openSheet((close: () => void) => <WarmupRampSheet close={close} />)}
          />
        )}
      </Section>
    </>
  )
}

function BeforeSection({ p }: { p: PageCtx }) {
  const { S, update, wakeOK, orient, setOrient, android, on } = p
  return (
    <>
      <Section title={t('Before and during')}>
        {/* #976: a planned session opens on what it holds, with Start at its foot. */}
        <Row
          icon="list"
          iconTint="var(--blue)"
          title={t('Preview before starting')}
          subtitle={t('See the exercises and weights first, then tap Start.')}
        >
          <Switch
            aria-label={t('Preview before starting')}
            checked={S.previewStart === true}
            onChange={v =>
              update((s: State) => {
                if (v) s.previewStart = true
                else delete s.previewStart
              })
            }
          />
        </Row>
        {/* Off until switched on (#483, lib/leftovers.ts). */}
        <Row
          icon="history"
          iconTint="var(--orange)"
          title={t('Offer unfinished exercises')}
          subtitle={t('Exercises you skipped or didn’t get to, at the start of your next workout')}
        >
          <Switch
            aria-label={t('Offer unfinished exercises')}
            checked={S.offerUnfinished === true}
            onChange={v =>
              update((s: State) => {
                s.offerUnfinished = v
              })
            }
          />
        </Row>
        {/* The daily check-in (lib/daily-form.ts): asked once on its own, then this. */}
        {on('health') && (
          <Row
            icon="moon"
            iconTint="var(--indigo)"
            title={t('Daily check-in')}
            subtitle={t('One tap on Home or before you train. A day without an answer counts as fine.')}
          >
            <Switch
              aria-label={t('Daily check-in')}
              checked={S.dailyForm === true}
              onChange={v =>
                update((s: State) => {
                  s.dailyForm = v
                })
              }
            />
          </Row>
        )}
        {(wakeOK || !MOBILE) && (
          <Row
            icon="phoneScreen"
            iconTint="var(--yellow)"
            title={t('Keep screen awake')}
            subtitle={
              wakeOK
                ? t(
                    'The screen stays on while a workout is running, so you don’t have to unlock your phone between sets.'
                  )
                : t('Not supported in this browser.')
            }
          >
            <Switch
              checked={wakeOK && S.keepAwake !== false}
              disabled={!wakeOK}
              onChange={v =>
                update((s: State) => {
                  s.keepAwake = v
                })
              }
            />
          </Row>
        )}
        {/* Android (#821): ForkLift alone stays upright or sideways, the phone's auto-rotate untouched.
          This device's choice, never synced. */}
        {MOBILE && android && (
          <Row
            icon="phoneScreen"
            iconTint="var(--indigo)"
            title={t('Screen orientation')}
            subtitle={t('Only for ForkLift. Your phone’s auto-rotate stays as it is.')}
          >
            <Segmented
              className="seg-inline"
              options={[
                { value: 'auto', label: t('Follow phone') },
                { value: 'portrait', label: t('Portrait') },
                { value: 'landscape', label: t('Landscape') }
              ]}
              value={orient}
              onChange={v => {
                setOrient(v)
                setOrientation(v)
              }}
            />
          </Row>
        )}
      </Section>
    </>
  )
}

function AdvancedPage({ p }: { p: PageCtx }) {
  const { S, update, open } = p
  // S.wc overlays DEF.wc, so a profile from before these switches existed reads as the lean default.
  const wc = workoutControls(S)
  const setWc = (k: string, v: unknown) =>
    update((s: State) => {
      s.wc = { ...workoutControls(s), [k]: v }
    })
  return (
    <>
      <Section title={t('Sessions and timed sets')}>
        <DefaultRuleRows onRules={() => open('rules')} />
        <TimedModesRow onOpen={() => open('timers')} />
        {/* A deload week every N weeks without a programme, and the suggestion (core/deload-cycle.ts). */}
        <DeloadRows />
        {/* Whose reps a planned session opens with (core/session-start.ts). The plan's by default:
          the routine is what you said you would do, and history and progression decide the
          weight. The other choice is the old behaviour, reps carried over from last time, and
          the weight too for an exercise with progression off. Absent (an older profile) reads
          as the plan. */}
        <SelectRow
          icon="clipboard"
          iconTint="var(--green)"
          title={t('Planned sessions start from')}
          value={S.startFrom === 'last' ? 'last' : 'plan'}
          onChange={v =>
            update((s: State) => {
              s.startFrom = v
            })
          }
          options={[
            {
              value: 'plan',
              label: t('Your plan'),
              subtitle: t('The routine’s sets and reps. Your history decides the weight.')
            },
            {
              value: 'last',
              label: t('Your last session'),
              subtitle: t(
                'The reps you logged last time in that routine, carried over, and any warm-ups you set up yourself. With progression off, the weight too.'
              )
            }
          ]}
        />
        {/* Where "last time" is read from (core/history.ts lastAcrossRoutines, #770): the routine's
          own last session by default (#216), so a heavy and a light day keep their numbers.
          'any' reads the exercise's newest session wherever it was. Absent reads as the routine. */}
        <SelectRow
          icon="history"
          iconTint="var(--indigo)"
          title={t('Last time means')}
          value={S.lastFrom === 'any' ? 'any' : 'routine'}
          onChange={v =>
            update((s: State) => {
              s.lastFrom = v
            })
          }
          options={[
            {
              value: 'routine',
              label: t('This routine'),
              subtitle: t('Your last session of the exercise in the same routine. Heavy day and light day stay apart.')
            },
            {
              value: 'any',
              label: t('Any workout'),
              subtitle: t('The last time you did the exercise, whichever routine it was in.')
            }
          ]}
        />
        <Row
          icon="stopwatch"
          iconTint="var(--orange)"
          title={t('Keep timing after target')}
          subtitle={t('Timed sets continue up to 15 extra minutes. Tap Done to log the actual duration.')}
        >
          <Switch
            aria-label={t('Keep timing after target')}
            checked={!!S.timedSetOvertime}
            onChange={v =>
              update((s: State) => {
                s.timedSetOvertime = v
              })
            }
          />
        </Row>
        {/* How long a timed set counts in before its clock starts (lib/auto-holds.ts countInSecFor). It
          never makes one start: that is the switch below. */}
        <SelectRow
          icon="timer"
          iconTint="var(--green)"
          title={t('Countdown before a timed set')}
          subtitle={t('Tap play and it counts down first, so you can get into position.')}
          value={countInSecFor(S, null)}
          onChange={v =>
            update((s: State) => {
              s.countInSec = v
            })
          }
          options={countInOptions(countInSecFor(S, null))}
        />
        {/* Timed holds that run themselves (lib/auto-holds.ts): rest over, 3-2-1, the hold, its
          rest, and round again. Off by default; an exercise can say otherwise in its settings. */}
        <Row
          icon="timer"
          iconTint="var(--teal)"
          title={t('Timed holds start by themselves')}
          subtitle={t('When the rest ends, it counts down and the hold starts. Pause, restart or stop it any time.')}
        >
          <Switch
            aria-label={t('Timed holds start by themselves')}
            checked={S.autoHolds === true}
            onChange={v =>
              update((s: State) => {
                s.autoHolds = v
              })
            }
          />
        </Row>
      </Section>
      {/* The lean workout screen keeps the sets and one "more" button per exercise; each switch
        brings one of the old always-visible button groups back for people who liked them. */}
      <Section
        title={t('Buttons on the workout screen')}
        footer={t('Everything hidden here stays one tap away: the ⋯ button of an exercise and the number of a set.')}
      >
        <Row
          icon="plusCircle"
          iconTint="var(--green)"
          title={t('Weight and reps buttons')}
          subtitle={t('Off: tap the number and type it')}
        >
          <Switch checked={wc.steppers} onChange={v => setWc('steppers', v)} />
        </Row>
        <Row icon="bolt" iconTint="var(--orange)" title={t('Drop and burst shortcuts on every set')}>
          <Switch checked={wc.setShortcuts} onChange={v => setWc('setShortcuts', v)} />
        </Row>
        {/* Swipe actions (v1.3.11): not a button, but the same question of what a set row does. The
          one switch covers Plan's lists too; the stored key keeps its old name, swipeSets. */}
        <Row
          icon="swap"
          iconTint="var(--indigo)"
          title={t('Swipe actions')}
          subtitle={t('Sets, routines and the loop: left removes, right copies')}
        >
          <Switch aria-label={t('Swipe actions')} checked={wc.swipeSets} onChange={v => setWc('swipeSets', v)} />
        </Row>
        {/* The chip row at the top of a workout (#323): not a button row, but the same question of
          what the workout screen shows. On by default, it is about one line tall. */}
        <Row
          icon="more"
          iconTint="var(--mint)"
          title={t('Exercise chips at the top')}
          subtitle={t('A numbered dot per exercise, filled as you go. Tap one to jump there.')}
        >
          <Switch
            aria-label={t('Exercise chips at the top')}
            checked={wc.exerciseChips}
            onChange={v => setWc('exerciseChips', v)}
          />
        </Row>
        {/* The live session's body (#670): at the end of the chip row, or in the header without it. */}
        <Row
          icon="figureStrength"
          iconTint="var(--orange)"
          title={t('Muscle map at the top')}
          subtitle={t('A tiny body that lights up as you tick sets. Tap it for the details.')}
        >
          <Switch
            aria-label={t('Muscle map at the top')}
            checked={wc.muscleMap}
            onChange={v => setWc('muscleMap', v)}
          />
        </Row>
        <Row icon="swap" iconTint="var(--teal)" title={t('Move, swap and remove buttons below the exercise')}>
          <Switch checked={wc.exerciseButtons} onChange={v => setWc('exerciseButtons', v)} />
        </Row>
      </Section>
    </>
  )
}

function AlertsPage({ p }: { p: PageCtx }) {
  const { S, update, android, canVibrate } = p
  const iPhone = appleTouchDevice()
  return (
    <>
      <Section title={t('When a rest ends')}>
        <Row icon="speaker" iconTint="var(--pink)" title={t('Play a sound')}>
          {/* Turning the sound on is a tap: unlock the audio context now so a timer that ends
            before the next set check can already sound (iOS, #152). */}
          <Switch
            checked={!!S.sound}
            onChange={v => {
              if (v) unlock(true)
              update((s: State) => {
                s.sound = v
              })
            }}
          />
        </Row>
        {/* The chime that replaced the original three beeps (Discord: "too quiet under music")
          is not an improvement for everyone: louder is a cost with headphones or in a quiet
          room, and some want a sound that feels like theirs (#306). The chime by default; the
          sheet plays each one as you tap it (restSoundSheet). */}
        {S.sound && (
          <Row
            icon="speaker"
            iconTint="var(--pink)"
            title={t('Sound')}
            value={t(REST_SOUND_LABEL[restSoundOf(S)] ?? '')}
            accessory="chevron"
            onClick={restSoundSheet}
          />
        )}
        {/* iOS only (WebKit's audio-session API, iOS 17+): with it off the ring/silent switch
          mutes the timer. On, in Safari the phone treats the timer like a music player
          (exclusive, and the music app is not told it may resume), so it is a choice, off by
          default (lib/sound.ts setPlayOnSilent). */}
        {S.sound && playOnSilentSupported() && (
          <Row
            icon="speaker"
            iconTint="var(--orange)"
            title={t('Play even on silent')}
            subtitle={
              <>
                {t('Music playing on this phone stops during a workout and does not resume by itself.')}
                <br />
                {t('iPhone only')}
              </>
            }
          >
            <Switch
              checked={!!S.soundOnSilent}
              onChange={v =>
                update((s: State) => {
                  s.soundOnSilent = v
                })
              }
            />
          </Row>
        )}
      </Section>
      {/* The buzz at the end of a rest or a hold and on a set tick, on its own switch like the
        sound (Discord, asierlama). iOS has no navigator.vibrate: the row stays, greyed out,
        and says so, instead of an iPhone user looking for a setting that is not there. */}
      <Section
        footer={
          !canVibrate && iPhone ? t('iPhone doesn’t let ForkLift vibrate. A sound or a flash does the job.') : null
        }
      >
        <Row
          icon="vibrate"
          iconTint="var(--indigo)"
          title={t('Vibrate')}
          className={canVibrate ? '' : 'dis'}
          subtitle={canVibrate ? null : iPhone ? t('Not on iPhone') : t('Not supported in this browser.')}
        >
          <Switch
            checked={canVibrate && S.vibrate !== false}
            disabled={!canVibrate}
            onChange={v =>
              update((s: State) => {
                s.vibrate = v
              })
            }
          />
        </Row>
        {/* Android app only (#375), and only shown there, so it needs no "Android app only" hint: silent mode mutes the ordinary buzz and the notification's,
          so the end of a rest or a hold can buzz as an alarm instead. Opt-in, like the iOS row
          above: an alarm-class buzz is the most insistent thing an app can do on some phones. */}
        {MOBILE && android && canVibrate && S.vibrate !== false && (
          <Row
            icon="vibrate"
            iconTint="var(--indigo)"
            title={t('Vibrate on silent too')}
            subtitle={t('The end of a rest or a hold buzzes like an alarm, even in silent mode.')}
          >
            <Switch
              checked={!!S.vibrateOnSilent}
              onChange={v =>
                update((s: State) => {
                  s.vibrateOnSilent = v
                })
              }
            />
          </Row>
        )}
        <Row icon="sun" iconTint="var(--yellow)" title={t('Flash the screen')}>
          <Switch
            checked={!!S.timerFlash}
            onChange={v =>
              update((s: State) => {
                s.timerFlash = v
              })
            }
          />
        </Row>
        {/* Android app (#1475): the end of a rest wakes a locked phone. On, as it always was;
          off for a phone in a pocket that should stay dark through a long workout. */}
        {MOBILE && android && (
          <Row
            icon="phoneScreen"
            iconTint="var(--yellow)"
            title={t('Light up the screen at rest end')}
            subtitle={t('Off keeps a locked phone dark. The buzz and the sound still come.')}
          >
            <Switch
              aria-label={t('Light up the screen at rest end')}
              checked={S.restLightScreen !== false}
              onChange={v =>
                update((s: State) => {
                  s.restLightScreen = v
                })
              }
            />
          </Row>
        )}
      </Section>
    </>
  )
}

function RemindersPage({ p }: { p: PageCtx }) {
  const { S, update, toast, android, user } = p
  return (
    <>
      <NotificationsCard S={S} update={update} toast={toast} />
      {/* Supplement and meal reminders (components/FoodReminderSettings.tsx): the phone app, with a server for food. */}
      {MOBILE && user && <FoodReminderSettings />}
      {/* Settings → Reminders → Sounds (components/ReminderSounds.tsx): the Android app only. */}
      {MOBILE && android && <ReminderSounds />}
    </>
  )
}

function PlanPage({ p }: { p: PageCtx }) {
  const { nav, S, update, liveQ, externalQ, mode, setScheduleMode } = p
  return (
    <>
      <Section>
        {/* Fixed Week (S.week) or Rotation (the live queue, core/queue.ts + core/rotation.ts).
          Derived from the queue, never stored. */}
        <Row icon="repeat" iconTint="var(--orange)" title={t('How you train')}>
          {externalQ ? (
            <span className="small dim">
              {t('Rotation')} · {t('Externally managed')}
            </span>
          ) : (
            <Segmented
              className="seg-inline"
              options={[
                { value: 'week', label: t('Fixed Week') },
                { value: 'rotation', label: t('Rotation') }
              ]}
              value={mode}
              onChange={setScheduleMode}
            />
          )}
        </Row>
        {/* Rotation chosen with no loop running yet: the loop is built on Plan. */}
        {mode === 'rotation' && !liveQ && (
          <Row
            icon="calendar"
            iconTint="var(--orange)"
            title={t('Build your loop in Plan')}
            accessory="chevron"
            onClick={() => nav('/plan')}
          />
        )}
        {/* A loop has no week of its own: this many sessions of it are what Stats counts as a week's planned
          sets (core/muscles.ts), and what food takes back on rest days (core/training-days.ts). Home does not count it down (#620). */}
        {mode === 'rotation' && !externalQ && (
          <SelectRow
            icon="target"
            iconTint="var(--green)"
            title={t('Workouts per week')}
            subtitle={t('For the planned sets per muscle in Stats, and the food targets of rest days.')}
            value={weekTargetOf(S) || 0}
            onChange={v =>
              update((s: State) => {
                s.weekTarget = v || null
              })
            }
            options={[
              { value: 0, label: t('Off') },
              ...[1, 2, 3, 4, 5, 6, 7].map(n => ({ value: n, label: String(n) }))
            ]}
          />
        )}
        {/* Monday, Sunday or Saturday (#1216): the Plan list, the Home strip, the calendar grid and every "this
          week" total follow it. Stored as a getDay() index (see core/format.ts). */}
        <Row icon="calendar" iconTint="var(--orange)" title={t('Week starts on')}>
          <Segmented
            className="seg-inline"
            options={[
              { value: MONDAY, label: t('Monday') },
              { value: SUNDAY, label: t('Sunday') },
              { value: SATURDAY, label: t('Saturday') }
            ]}
            value={weekStartOf(S)}
            onChange={v =>
              update((s: State) => {
                s.weekStart = v
              })
            }
          />
        </Row>
      </Section>
      <Section>
        {/* The target range of weekly sets for each main muscle (lib/muscle-targets.ts). */}
        <Row
          icon="slider"
          iconTint="var(--teal)"
          title={t('Weekly sets per muscle')}
          subtitle={t('The range each muscle aims for')}
          accessory="chevron"
          onClick={muscleTargetsSheet}
        />
      </Section>
    </>
  )
}

function UnitsPage({ p }: { p: PageCtx }) {
  const { S, update, on } = p
  const { save: choose, busy } = useSave({
    mutationFn: ({ unit, convert }: UnitChoice) => useStore.getState().setUnit(unit, { convert }),
    onSuccess: answer => {
      if (answer !== 'done') say(unitNews()[answer])
    }
  })
  return (
    <>
      <Section footer={t('Switching the unit offers to convert every stored weight.')}>
        <Row icon="scale" iconTint="var(--teal)" title={t('Weight unit')} subtitle={busy ? t('Switching…') : undefined}>
          <Segmented
            className="seg-inline"
            options={[
              { value: 'kg', label: 'kg' },
              { value: 'lb', label: 'lb' }
            ]}
            value={S.unit ?? 'kg'}
            onChange={v => !busy && askUnitSwitch(S, v, choose)}
          />
        </Row>
        {/* Display only: one decimal reads fine for plate-loadable numbers, two for anyone whose
          per-side figure lands on .25 or .75, or who loads microplates (issue #139). Nothing is
          stored or rounded differently; core/format.ts fmtNum just prints what is already there. */}
        <Row
          icon="ruler"
          iconTint="var(--teal)"
          title={t('Weight decimals')}
          subtitle={t('How precisely weights are shown.')}
        >
          <Segmented
            className="seg-inline"
            options={[
              { value: 1, label: t('0.5') },
              { value: 2, label: t('0.25') }
            ]}
            value={S.wdec === 2 ? 2 : 1}
            onChange={v =>
              update((s: State) => {
                s.wdec = v
              })
            }
          />
        </Row>
        {/* One step for every exercise (lib/weight-step.ts): Automatic is each lift's own default
          (2.5 kg, 5 for the legs). Kept per unit, like the plates. An exercise's own Step still
          wins; "Apply to all exercises" clears those after asking, naming how many change. */}
        <SelectRow
          icon="steps"
          iconTint="var(--teal)"
          title={t('Weight step')}
          sheetTitle={t('Weight step')}
          value={profileStep(S) ?? 0}
          onChange={v =>
            update((s: State) => {
              s.wstep = { ...(s.wstep || {}), [S.unit === 'lb' ? 'lb' : 'kg']: v > 0 ? v : 0 }
            })
          }
          options={[
            {
              value: 0,
              label: t('Automatic'),
              subtitle: t('Each lift steps by its usual amount, a bigger one for legs.')
            },
            ...STEPS[S.unit === 'lb' ? 'lb' : 'kg'].map(v => ({ value: v, label: fmtStepLabel(v, S.unit) }))
          ]}
        />
        <StepOverrides p={p} />
        {/* Cardio speed (Discord "miles per hour"). Unlike the weight unit this converts nothing:
          speeds stay stored in km/h and only what is shown and typed follows it (core/speed.ts).
          Until chosen it follows the weight unit, so a profile in pounds already reads mph. */}
        <Row icon="figureRun" iconTint="var(--teal)" title={t('Speed unit')}>
          <Segmented
            className="seg-inline"
            options={[
              { value: 'kmh', label: 'km/h' },
              { value: 'mph', label: 'mph' }
            ]}
            value={speedUnitOf(S)}
            onChange={v =>
              update((s: State) => {
                s.speedUnit = v
              })
            }
          />
        </Row>
        <StrengthMathRows p={p} />
        {/* Sex and year of birth, read only by the strength levels (lib/strength-level.ts). */}
        {on('strength') && (
          <Row
            icon="person"
            iconTint="var(--teal)"
            title={t('About you')}
            subtitle={t('For your strength levels')}
            accessory="chevron"
            onClick={aboutYouSheet}
          />
        )}
        {/* #859: a day can hold several weigh-ins. Which one is the day's number for the chart, the
          trend, the goal line, widgets, Wrapped and the Coach (core/weigh-ins.ts). Morning is the
          default: it is the weight worth comparing from one day to the next. */}
        {on('body') && (
          <SelectRow
            icon="scale"
            iconTint="var(--teal)"
            title={t('Daily weigh-in value')}
            value={dailyModeOf(S)}
            onChange={v =>
              update((s: State) => {
                s.bwDaily = v
                settleAll(s as WeighInState, v)
              })
            }
            options={[
              { value: 'first', label: t('Morning (first)'), subtitle: t('Before breakfast is the one to compare.') },
              { value: 'avg', label: t('Average'), subtitle: t('Every weigh-in of the day counts the same.') },
              { value: 'last', label: t('Last'), subtitle: t('The most recent one of the day.') }
            ]}
          />
        )}
      </Section>
    </>
  )
}

function StepOverrides({ p }: { p: PageCtx }) {
  const { S, update, toast } = p
  const step = profileStep(S)
  const n = step ? stepOverrides(S, step) : 0
  if (!n) return null
  return (
    <Row
      icon="repeat"
      iconTint="var(--teal)"
      title={t('Apply to all exercises')}
      subtitle={tn('{0} exercise has a step of its own.', '{0} exercises have a step of their own.', n)}
      accessory="chevron"
      onClick={() =>
        confirmSheet({
          title: t('Use {0} for every exercise?', fmtStepLabel(step, S.unit)),
          message: tn(
            '{0} exercise in your routines changes to it. You can still give any of them its own step later.',
            '{0} exercises in your routines change to it. You can still give any of them its own step later.',
            n
          ),
          confirmText: t('Apply to all'),
          onConfirm: () => {
            update((s: State) => {
              Object.assign(s, applyStepToAll(s))
            })
            toast(tn('{0} exercise now steps by {1}.', '{0} exercises now step by {1}.', n, fmtStepLabel(step, S.unit)))
          }
        })
      }
    />
  )
}

function StrengthMathRows({ p }: { p: PageCtx }) {
  const { S, update } = p
  return (
    <>
      {/* Which formula turns a set into an estimated 1RM (Discord, #155): the exercise page,
        the 1RM chart and records all follow it. Formula names are people, not words. */}
      <SelectRow
        icon="chart"
        iconTint="var(--teal)"
        title={t('1RM formula')}
        value={formulaOf(S)}
        onChange={v =>
          update((s: State) => {
            s.oneRmFormula = v
          })
        }
        options={[
          { value: 'epley', label: 'Epley', subtitle: t('The common one. A bit generous at higher reps.') },
          { value: 'brzycki', label: 'Brzycki', subtitle: t('More conservative above five reps.') },
          { value: 'lombardi', label: 'Lombardi', subtitle: t('Generous, especially at high reps.') },
          { value: 'oconner', label: FORMULA_NAMES.oconner, subtitle: t('The most conservative of the classics.') },
          { value: 'mayhew', label: 'Mayhew' },
          { value: 'wathan', label: 'Wathan' },
          { value: 'lander', label: 'Lander' },
          {
            value: 'weighted',
            label: t('Blend of all'),
            subtitle: t('Averages seven formulas and reads your RIR when you log it.')
          }
        ]}
      />
      {/* Gross volume for people comparing with other apps (#719). Off is the app's own rule,
        work sets only; on, every screen that shows a volume counts done warm-ups too
        (core/history.ts sessionVolume). Records and progression never read warm-ups. */}
      <Row
        icon="sunrise"
        iconTint="var(--teal)"
        title={t('Count warm-ups in volume')}
        subtitle={t('Handy when you compare with another app. Records ignore warm-ups either way.')}
      >
        <Switch
          aria-label={t('Count warm-ups in volume')}
          checked={S.volumeWarmups === true}
          onChange={v =>
            update((s: State) => {
              s.volumeWarmups = v
            })
          }
        />
      </Row>
      {/* #794: a pull-up session otherwise reads 0 kg. On, volume adds the nearest weigh-in times
        the lift's share (core/bw-load.ts); records and progression keep the logged load. */}
      <Row
        icon="scale"
        iconTint="var(--teal)"
        title={t('Count body weight in bodyweight lifts')}
        subtitle={t('Pull-ups, dips and push-ups add your nearest weigh-in to their volume. Records stay as logged.')}
      >
        <Switch
          aria-label={t('Count body weight in bodyweight lifts')}
          checked={S.volumeBodyweight === true}
          onChange={v =>
            update((s: State) => {
              s.volumeBodyweight = v
            })
          }
        />
      </Row>
    </>
  )
}

function LookPage({ p }: { p: PageCtx }) {
  const { S, user, update, on } = p
  return (
    <>
      <Section footer={DEMO || MOBILE || !user ? undefined : t('synced with your profile')}>
        <Row icon="moon" iconTint="var(--indigo)" title={t('Theme')}>
          <Segmented
            className="seg-inline"
            options={[
              { value: 'dark', icon: 'moon', label: t('Dark') },
              { value: 'light', icon: 'sun', label: t('Light') },
              { value: 'system', icon: 'gear', label: t('System') }
            ]}
            value={S.theme || 'dark'}
            onChange={v =>
              update((s: State) => {
                s.theme = v
              })
            }
          />
        </Row>
        <LookRows S={S} update={update} />
        {/* The little pictures in the app (medals and friends):
          ForkLift's own icons by default, which follow the accent and the theme, or the phone's
          emoji for those who like them (components/Glyph.tsx). Synced like the theme. */}
        <Row
          icon="sparkles"
          iconTint="var(--orange)"
          title={t('Icons')}
          subtitle={t('The flame, the medals and friends.')}
        >
          <Segmented
            className="seg-inline"
            options={[
              { value: 'opengym', label: 'ForkLift' },
              { value: 'emoji', label: t('Emoji') }
            ]}
            value={S.icons === 'emoji' ? 'emoji' : 'opengym'}
            onChange={v =>
              update((s: State) => {
                if (v === 'emoji') s.icons = 'emoji'
                else delete s.icons
              })
            }
          />
        </Row>
        {/* Motion and text size (lib/display-prefs.ts): this device only, like the app icon. */}
        <DisplayRows />
        {/* How the muscle map is drawn. */}
        <Row icon="figureStrength" iconTint="var(--teal)" title={t('Body diagram')}>
          <Segmented
            className="seg-inline"
            options={[
              { value: 'male', label: t('Male') },
              { value: 'female', label: t('Female') }
            ]}
            value={S.body === 'female' ? 'female' : 'male'}
            onChange={v =>
              update((s: State) => {
                s.body = v
              })
            }
          />
        </Row>
      </Section>
      <Section title={t('On Home')}>
        {/* Which cards Home and Stats show, folded or in which order (components/PageLayout.tsx, #1119). */}
        <Row
          icon="layout"
          iconTint="var(--blue)"
          title={t('Customize')}
          value={t('Home')}
          accessory="chevron"
          onClick={() => layoutSheet('home')}
        />
        <Row
          icon="layout"
          iconTint="var(--blue)"
          title={t('Customize')}
          value={t('Stats')}
          accessory="chevron"
          onClick={() => layoutSheet('stats')}
        />
        {/* The Home summary is optional; hiding it leaves weight logging, history and Stats intact. */}
        {on('body') && (
          <Row
            icon="scale"
            iconTint="var(--green)"
            title={t('Body weight')}
            subtitle={t('Show the body weight card on Home.')}
          >
            <Switch
              checked={S.showWeightCard !== false}
              onChange={v =>
                update((s: State) => {
                  s.showWeightCard = v
                })
              }
            />
          </Row>
        )}
        {/* A small card when a muscle is still recovering or has been left out a while
          (lib/recovery-hint.ts). One at a time, and it can be put away for the day. */}
        {on('health') && (
          <Row
            icon="figureStrength"
            iconTint="var(--green)"
            title={t('Recovery tips')}
            subtitle={t('A small hint on Home about what has rested and what is still recovering.')}
          >
            <Switch
              aria-label={t('Recovery tips')}
              checked={S.recoveryHint !== false}
              onChange={v =>
                update((s: State) => {
                  setRecoveryHint(s, v)
                })
              }
            />
          </Row>
        )}
        {/* This week's sets for the muscle with the most room, on the week card (components/WeeklySets.tsx). */}
        <Row
          icon="figureStrength"
          iconTint="var(--teal)"
          title={t('Weekly sets on Home')}
          subtitle={t('The muscle with the most room left this week, under your streak.')}
        >
          <Switch
            aria-label={t('Weekly sets on Home')}
            checked={S.homeMuscleSets === true}
            onChange={v =>
              update((s: State) => {
                s.homeMuscleSets = v
              })
            }
          />
        </Row>
        {/* The bar at the top that says the app is offline, kept local, or not synced (#369, #330).
          Here and not under Server & sync, which a phone kept local never shows. Switching it on
          also brings back the no-server line its × hid (#454). */}
        {!DEMO && (
          <Row
            icon="cloud"
            iconTint="var(--blue)"
            title={t('Show connection status')}
            subtitle={t('Off: the bar at the top is hidden. A dot on Home still warns when syncing is stuck.')}
          >
            <Switch
              checked={S.connStatus !== false}
              onChange={v =>
                update((s: State) => {
                  s.connStatus = v
                  if (v) s.connLocal = true
                })
              }
            />
          </Row>
        )}
      </Section>
    </>
  )
}

function DataPage({ p }: { p: PageCtx }) {
  const { nav, S, user, update, fileRef, android, backupDir, hasMedia, on, resetEverything } = p
  return (
    <>
      <Section
        title={t('Back up')}
        footer={
          (user ? t('Exported backups include your food, but importing one does not restore it yet.') + ' ' : '') +
          (MOBILE ? t('Auto-backup leaves food out.') : '')
        }
      >
        <Row
          icon="share"
          iconTint="var(--blue)"
          title={t('Export backup (JSON)')}
          subtitle={hasMedia ? t('Without photos and videos') : undefined}
          accessory="chevron"
          onClick={doExport}
          tour="data-export"
        />
        {hasMedia && (
          <Row
            icon="share"
            iconTint="var(--blue)"
            title={t('Export with photos & videos (.zip)')}
            accessory="chevron"
            onClick={doExportZip}
          />
        )}
        {/* One row per set for spreadsheets and other apps (#647). */}
        <Row
          icon="share"
          iconTint="var(--green)"
          title={t('Export as spreadsheet (CSV)')}
          subtitle={t('Workouts, body weight and measurements')}
          accessory="chevron"
          onClick={csvExportSheet}
          tour="data-csv"
        />
        {/* 14 is AUTO_BACKUP_KEEP in lib/mobile.ts, written out because the Settings tests mock
          that module wholesale; mobile.autobackup.test.js pins the two together. */}
        {MOBILE && (
          <Row
            icon="folder"
            iconTint="var(--blue)"
            title={t('Auto-backup on changes')}
            tour="data-auto"
            subtitle={autoBackupSubtitle(android && S.autoBackup ? backupDir : null, 14)}
          >
            <Switch
              checked={!!S.autoBackup}
              onChange={v =>
                update((s: State) => {
                  s.autoBackup = v
                })
              }
            />
          </Row>
        )}
        {/* Android only: the system folder picker (#161). */}
        {MOBILE && android && S.autoBackup && <BackupFolderRow />}
      </Section>
      {/* Health Connect moved to Integrations (1.4.4); the way there stays here. */}
      {MOBILE && on('health') && <HealthLinkRow nav={nav} />}
      <Section title={t('Bring data in')}>
        <Row
          icon="download"
          iconTint="var(--teal)"
          title={t('Import backup')}
          accessory="chevron"
          onClick={() => fileRef.current?.click()}
          tour="data-import"
        />
      </Section>
      <SetAsideSection />
      {hasMedia && (
        <Section>
          <MediaRow />
        </Section>
      )}
      <Section>
        {/* The log only (components/DeleteWorkouts.tsx): routines, settings and body data stay. */}
        <Row
          icon="trash"
          iconTint="var(--orange)"
          title={t('Delete workouts only')}
          subtitle={t('Routines, settings and body data stay.')}
          accessory="chevron"
          onClick={() => deleteWorkoutsSheet({ onBackup: doExport, signedIn: !!user })}
        />
        <Row icon="trash" iconTint="var(--red)" title={t('Reset everything')} danger onClick={resetEverything} />
      </Section>
      <input
        ref={fileRef}
        type="file"
        accept=".json,.zip,application/json,application/zip"
        style={{ display: 'none' }}
        onChange={doImport}
      />
    </>
  )
}

function AboutPage({ p }: { p: PageCtx }) {
  const { user, selfUpdate } = p
  return (
    <>
      {/* Updates: the web app comes with the server, the Android app updates itself
        (lib/app-update.ts). */}
      <Section
        footer={
          MOBILE
            ? selfUpdate
              ? t(
                  'ForkLift downloads updates by itself, and installs them while you are not using it, never during a workout.'
                )
              : null
            : t('The web app updates together with your server.')
        }
      >
        <Row icon="info" iconTint="var(--grey)" title={t('Version')} value={'v' + __APP_VERSION__} />
        <UpdateRow />
        {/* Which exercise catalogue this start runs on (#252): built in, or a newer one from the server. */}
        <Row
          icon="info"
          iconTint="var(--grey)"
          title={t('Exercise catalogue')}
          value={activeVersion().serial + (runsBuiltIn() ? ' · ' + t('built in') : ' · ' + t('from your server'))}
        />
      </Section>
      {/* What this copy of the app sent where since it started (lib/net-log.ts), phone app only. */}
      {MOBILE && (
        <Section>
          <NetworkLogRow />
        </Section>
      )}
      {/* "Add to Home screen": not inside the phone app, and not once it is installed. Safari's
        Share menu only on Apple (an iPad says Macintosh too); Windows and Linux get Chrome's
        install icon instead of an iPhone tip. */}
      {!MOBILE && !standalone() && (
        <Section title={t('Tip')}>
          <Row
            icon="share"
            iconTint="var(--blue)"
            title={
              IS_ANDROID
                ? t('In Chrome: ⋮ menu → Add to Home screen')
                : APPLE_UA
                  ? t('In Safari: Share → Add to Home Screen')
                  : t('In Chrome or Edge: the install icon in the address bar')
            }
            subtitle={
              t('to install ForkLift as a full-screen app.') +
              ' ' +
              (user
                ? t('Your data syncs with your profile. Sign in anywhere and it’s there.')
                : t('Guest data stays on this device, so export a backup now and then!'))
            }
          />
        </Section>
      )}
      {/* The version, where the support template tells people to look for it. On the phone
        build there is no address bar and no about box, so without this there is no way to tell
        which build you are running, or whether an update actually installed. */}
      <div className="dim small sp-version">
        ForkLift v{__APP_VERSION__} · {t('free & open source (AGPL v3)')}
        <br />
        <a href="https://github.com/effcamp/openForkLift" target="_blank" rel="noopener">
          <span>{t('Source code')}</span>
        </a>
        <br />
        {/* Upstream credit (AGPL attribution, NOTICE.md): the project names as they are. */}
        Based on openGym and openNutrition by Duarte Santos. Reads scales with code from openScale by olie.xdev.
      </div>
    </>
  )
}

function AccountPage({ p }: { p: PageCtx }) {
  const { nav, S, user, signupOpen, resetDemo, toast, disconnect, signOutHere, signOutEverywhere } = p
  return (
    <>
      {/* The profile picture (lib/avatar.ts): every mode but the demo, kept like any other photo. */}
      {!DEMO && <AvatarSection name={user?.name || null} signedIn={!!user} />}
      {/* The server: which one, which account, how that stands, "Sync now". A paired phone's
        Disconnect sits in the same block; a browser's account rows follow in their own. */}
      {user && !DEMO && (
        <ServerSyncSection>
          {MOBILE && (
            <>
              <SessionsRow />
              <SignInsRow />
              <AccountIdRow id={user.id} />
              <Row icon="signOut" iconTint="var(--red)" title={t('Disconnect')} danger onClick={disconnect} />
            </>
          )}
        </ServerSyncSection>
      )}

      {/* account (demo and mobile builds have nothing to sign in to) */}
      {/* A phone without an account never gets here: it is on the connect screen (App.tsx). */}
      {!MOBILE && (
        <Section title={DEMO ? t('Demo') : t('Account')}>
          {DEMO ? (
            <>
              <Row
                icon="info"
                iconTint="var(--acc)"
                title={t('You’re in the demo')}
                subtitle={t('Example data, stored only in this browser. Go wild and change anything you like.')}
              />
              <Row
                icon="reset"
                iconTint="var(--blue)"
                title={t('Reset demo data')}
                accessory="chevron"
                onClick={() =>
                  confirmSheet({
                    title: t('Reset demo data?'),
                    message: t('Puts the example plan, workouts and weigh-ins back the way they started.'),
                    confirmText: t('Reset'),
                    onConfirm: () => {
                      resetDemo()
                      nav('/home')
                      toast(t('Demo data reset'))
                    }
                  })
                }
              />
              <Row
                icon="rocket"
                iconTint="var(--indigo)"
                title={t('Self-host ForkLift')}
                subtitle={t('Sync across your devices, your own data.')}
                accessory="chevron"
                onClick={() => window.open(REPO, '_blank', 'noopener')}
              />
            </>
          ) : user ? (
            <>
              <PasswordRow />
              <SessionsRow />
              <SignInsRow />
              <Row icon="signOut" iconTint="var(--red)" title={t('Sign out')} danger onClick={signOutHere} />
              <Row
                icon="shield"
                iconTint="var(--red)"
                title={t('Sign out everywhere')}
                subtitle={t('Ends this profile’s sessions on all your devices.')}
                danger
                onClick={signOutEverywhere}
              />
              <AccountIdRow id={user.id} />
            </>
          ) : (
            <>
              <Row
                icon="key"
                iconTint="var(--blue)"
                title={t('Sign in')}
                accessory="chevron"
                onClick={() => openPasswordSignIn()}
              />
              {signupOpen && (
                <Row
                  icon="plusCircle"
                  iconTint="var(--acc)"
                  title={t('Create new profile')}
                  subtitle={t('Keeps your data safe on your own server.')}
                  accessory="chevron"
                  onClick={openPasswordRegister}
                />
              )}
              <KeptChangesRows />
            </>
          )}
        </Section>
      )}
      {/* The connection banner already says this to a guest; the line is for when it is switched
        off, or its × hid it (#454). */}
      {!user && !DEMO && !MOBILE && !(showsConnection(S) && showsLocalLine(S)) && (
        <p className="sect-f" style={{ marginTop: -18, marginBottom: 22 }}>
          {t('Guest mode: your data lives only in this browser.')}
        </p>
      )}
    </>
  )
}

function SettingsRoot({
  ctx,
  preview,
  open,
  user,
  sync,
  home
}: {
  ctx: Record<string, unknown>
  preview: Record<string, (() => string) | undefined>
  open: (id: string) => void
  user: { name?: string; id?: string } | null
  sync: { status?: string } | null
  home: () => void
}) {
  // The account card: who this is, and the one line that matters about it.
  const acct = DEMO
    ? { title: t('Demo'), sub: t('Example data, only in this browser.') }
    : user
      ? {
          title: user.name || t('Account'),
          sub:
            sync && sync.status && sync.status !== 'ok'
              ? t('Sync needs a look')
              : MOBILE
                ? t('Synced with your server')
                : t('Account, devices and sync')
        }
      : MOBILE
        ? { title: t('This phone'), sub: t('Not connected to a server') }
        : { title: t('Guest'), sub: t('Your data lives on this device. Sign in to sync.') }
  // The face: one's own picture (components/Avatar.tsx), else the name's first letter, else the icon.
  const faceName = user && !DEMO ? String(user.name || '').trim() || '?' : null
  const nav = useNavigate()
  return (
    <div className="narrow">
      <div className="sp-nav">
        <button className="sp-back" data-back="/home" onClick={home} aria-label={t('Home')}>
          <Icon name="chevronLeft" />
          <span>{t('Home')}</span>
        </button>
      </div>
      <h1 className="sp-root-title">{t('Settings')}</h1>
      <>
        <Section>
          <button className="lrow tap sp-acct" data-tour="settings-account" onClick={() => open('account')}>
            <AvatarFace name={faceName} />
            <span className="lrow-m">
              <span className="lrow-t">{acct.title}</span>
              <span className="lrow-s">{acct.sub}</span>
            </span>
            <Icon name="chevronRight" className="lrow-c" />
          </button>
        </Section>
        {ROOT_GROUPS.map(g => ({ ...g, ids: g.ids.filter(id => onRoot(id, ctx)) }))
          .filter(g => g.ids.length)
          .map(g => (
            <Section key={g.ids[0]} title={g.title && t(g.title)}>
              {g.ids.map(id => (
                <Row
                  key={id}
                  icon={PAGES[id]?.icon}
                  iconTint={PAGES[id]?.tint}
                  title={t(PAGES[id]?.title ?? id)}
                  value={preview[id]?.() || null}
                  accessory="chevron"
                  onClick={() => open(id)}
                  className="sp-root-row"
                  tour={'settings-' + id}
                />
              ))}
              {/* Claude, ChatGPT or Gemini on the plan people already pay for, with ForkLift as their
              connector (views/Assistants.tsx). Everywhere but the demo. */}
              {g.title === 'Connections' && !DEMO && (
                <Row
                  icon="chat"
                  iconTint="var(--acc)"
                  title={t('Use your subscription')}
                  accessory="chevron"
                  onClick={() => nav('/assistants')}
                  className="sp-root-row"
                />
              )}
            </Section>
          ))}
        {user && !DEMO && (
          <Section>
            <Row
              icon="flag"
              iconTint="var(--red)"
              title={t('Report a problem')}
              accessory="chevron"
              onClick={() => reportProblem(false)}
              className="sp-root-row"
            />
          </Section>
        )}
        <div className="dim small sp-version">ForkLift v{__APP_VERSION__}</div>
      </>
    </div>
  )
}

// The whole point is that the two scales are one judgement counted from opposite ends, and a
// paragraph is a bad way to say that — the conversion table shows it in one look. Reading down
// a column is the answer to "what do I put here", so the numbers get their own aligned columns.
const EFFORT_ROWS = [
  ['0', '10', 'Nothing left, went to failure'],
  ['1', '9', 'One more rep in the tank'],
  ['2', '8', 'Two more reps'],
  ['3', '7', 'Three more reps'],
  ['4+', '≤6', 'Easy, warm-up territory']
]
// RIR 2 / RPE 8: the row a working set usually lands on — the anchor the others are read
// against. Not where the picker's + starts: that is past its list, at RIR 4 / RPE 6.
const EFFORT_TYPICAL = 2

// Settings → Sound (#306): every end-of-rest sound, each played as it is picked so you hear it
// before the next rest does. The sheet stays open for the next one; Done closes it. Stored as
// S.restSound, with S.classicChime kept for an app from before (lib/rest-sounds.ts restSoundOf).
const REST_SOUND_LABEL: Record<string, string | undefined> = {
  chime: 'Chime (louder)',
  classic: 'Classic beeps',
  bell: 'Bell',
  beep: 'Beep-beep',
  whistle: 'Whistle',
  soft: 'Soft'
}
const REST_SOUND_HINT: Record<string, string | undefined> = {
  classic: 'The quieter three-beep sound from before 1.3.9, instead of the louder chime.',
  bell: 'Ding-dong. Rest is over, class is in.',
  beep: 'Your sports watch, calling you back.',
  whistle: 'Coach wants you back on the bar.',
  soft: 'Gentle, for headphones or a quiet room.'
}
export function pickRestSound(id: string, slot = 'rest') {
  unlock(true)
  useStore.getState().update((s: State) => {
    setSlot(s, slot, id)
  })
  chime(true, id)
}
// Two slots (v1.4.5): the end of a rest, and the end of a timed hold, which follows the rest until
// it is given a sound of its own (lib/user-sounds.ts).
export function RestSoundSheet({ close }: { close: () => void }) {
  const S = useStore(s => s.S)
  const [slot, setSlotShown] = useState('rest')
  const cur = slotChoice(S, slot)
  const holdOwn = slot === 'hold' && S.holdSound != null && S.holdSound !== ''
  return (
    <>
      <h3>{t('Sound')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Tap one to hear it.')}
      </div>
      <div style={{ marginBottom: 12 }}>
        <Segmented
          value={slot}
          onChange={setSlotShown}
          options={[
            { value: 'rest', label: t('End of a rest') },
            { value: 'hold', label: t('End of a hold') }
          ]}
        />
      </div>
      <Section>
        {slot === 'hold' && (
          <Row
            icon={!holdOwn ? 'speaker' : 'play'}
            iconTint="var(--pink)"
            title={t('Same as the rest')}
            accessory={!holdOwn ? 'check' : 'none'}
            onClick={() => {
              useStore.getState().update((s: State) => {
                delete s.holdSound
              })
              unlock(true)
              chime(true, toneFor(useStore.getState().S, 'rest'))
            }}
          />
        )}
        {REST_SOUND_IDS.map(id => {
          const on = id === cur && (slot === 'rest' || holdOwn)
          return (
            <Row
              key={id}
              icon={on ? 'speaker' : 'play'}
              iconTint="var(--pink)"
              title={t(REST_SOUND_LABEL[id] ?? id)}
              subtitle={REST_SOUND_HINT[id] ? t(REST_SOUND_HINT[id]) : null}
              accessory={on ? 'check' : 'none'}
              onClick={() => pickRestSound(id, slot)}
            />
          )
        })}
      </Section>
      {slot === 'rest' && <RestKindSounds S={S} />}
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
const restSoundSheet = () => useUI.getState().openSheet((close: () => void) => <RestSoundSheet close={close} />)

// A sound for each kind of rest (#165, idea by @kurktchiev): the end of a rest says what comes
// next without a look. Each kind follows the rest's sound until it is given one of its own
// (lib/user-sounds.ts kindChoice, S.restSoundByKind).
const REST_KIND_COPY: Record<string, [string, string] | undefined> = {
  warmup: ['After a warm-up set', 'The ramp is still going.'],
  work: ['Between working sets', 'Same exercise, next set.'],
  superset: ['Between superset rounds', 'Back to the top of the superset.'],
  exercise: ['Before the next exercise', 'Time to move on.']
}
const soundName = (S: State, id: string) => t(REST_SOUND_LABEL[id] || 'Chime (louder)')
const playChoice = (S: State, id: string) => {
  unlock(true)
  chime(true, id)
}
function RestKindSounds({ S }: { S: State }) {
  return (
    <Section
      title={t('A sound for each kind of rest')}
      footer={t('Know from your pocket whether to stay put, go back to the top of the superset or move on.')}
    >
      {REST_KINDS.map(k => {
        const own = kindChoice(S, k)
        return (
          <Row
            key={k}
            icon="bell"
            iconTint="var(--pink)"
            title={t(REST_KIND_COPY[k]?.[0] ?? k)}
            subtitle={
              own ? t(REST_KIND_COPY[k]?.[1] ?? '') : t('Same as the rest ({0})', soundName(S, slotChoice(S, 'rest')))
            }
            value={own ? soundName(S, own) : null}
            accessory="chevron"
            onClick={() => restKindSheet(k)}
          />
        )
      })}
    </Section>
  )
}
export function RestKindSheet({ kind, close }: { kind: string; close: () => void }) {
  const S = useStore(s => s.S)
  const own = kindChoice(S, kind)
  const rest = slotChoice(S, 'rest')
  const set = (v: string | null) => {
    useStore.getState().update((s: State) => {
      setKindSound(s, kind, v)
    })
    playChoice(useStore.getState().S, v == null ? rest : v)
  }
  return (
    <>
      <h3>{t(REST_KIND_COPY[kind]?.[0] ?? kind)}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Tap one to hear it.')}
      </div>
      <Section>
        <Row
          icon={own ? 'play' : 'speaker'}
          iconTint="var(--pink)"
          title={t('Same as the rest ({0})', soundName(S, rest))}
          accessory={own ? 'none' : 'check'}
          onClick={() => set(null)}
        />
        {REST_SOUND_IDS.map(id => (
          <Row
            key={id}
            icon={own === id ? 'speaker' : 'play'}
            iconTint="var(--pink)"
            title={t(REST_SOUND_LABEL[id])}
            accessory={own === id ? 'check' : 'none'}
            onClick={() => set(id)}
          />
        ))}
      </Section>
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
const restKindSheet = (kind: string) =>
  useUI.getState().openSheet((close: () => void) => <RestKindSheet kind={kind} close={close} />)

function effortHelpSheet() {
  useUI.getState().openSheet(() => (
    <>
      <h3>{t('Effort per set')}</h3>
      <div className="muted small" style={{ lineHeight: 1.5 }}>
        {t(
          'How hard a set was, logged next to weight and reps. Two scales for the same judgement, counted from opposite ends.'
        )}
      </div>
      <div className="efftbl">
        <div className="r hd">
          <span className="n">{t('RIR')}</span>
          <span className="n">{t('RPE')}</span>
          <span className="f">{t('How it felt')}</span>
        </div>
        {EFFORT_ROWS.map(([rir, rpe, feel], i) => (
          <div key={rir} className={'r' + (i === EFFORT_TYPICAL ? ' on' : '')}>
            <span className="n">{rir}</span>
            <span className="n">{rpe}</span>
            <span className="f">{t(feel)}</span>
          </div>
        ))}
      </div>
      <div className="dim small" style={{ lineHeight: 1.5, display: 'grid', gap: 8 }}>
        <div>
          {t(
            'RIR counts the reps you left in the tank; RPE reads the same effort off a 10-point scale, so RPE ≈ 10 − RIR. Pick whichever you already think in.'
          )}
        </div>
        <div>
          {t(
            'The highlighted row is where most working sets land. Sets you have already logged keep their own scale, and nothing else reads the value, so progression and estimated 1RM are unaffected.'
          )}
        </div>
      </div>
      <div style={{ height: 8 }} />
    </>
  ))
}

function NotificationsCard({ S, update, toast }: { S: State; update: Update; toast: Toast }) {
  if (MOBILE) return <MobileReminderCard S={S} update={update} toast={toast} />
  return <PushCard S={S} update={update} toast={toast} />
}

// Mobile build: the reminder is a native local notification scheduled on planned weekdays —
// no push server involved. The schedule itself is (re)synced by the store on every persist;
// this card only owns the OS permission prompt when the switch turns on.
function MobileReminderCard({ S, update, toast }: { S: State; update: Update; toast: Toast }) {
  // A paired phone checks with the server before a nudge (lib/nudge-check.ts); the footer says
  // so, and that the phone decides when.
  const paired = useStore(s => !!s.user)
  const setReminder = (patch: Record<string, unknown>) =>
    update((s: State) => {
      s.reminder = { ...(reminderOf(s) || DEF.reminder), ...patch, tz: localTZ() }
    })
  const toggle = async () => {
    const on = !reminderOf(S)?.on
    if (on) {
      const ok = await syncReminder({ ...S, reminder: { ...(S.reminder || DEF.reminder), on: true } }, true)
      if (!ok) {
        toast(t('Could not change notification settings'))
        return
      }
    }
    setReminder({ on })
  }
  return (
    <Section
      title={t('Notifications')}
      footer={
        reminderOf(S)?.on
          ? t('Reminds you at this time on days that have a routine planned.') +
            nudgeNote(S) +
            (paired && reminderOf(S)?.nudge
              ? ' ' +
                t(
                  'Logged a workout on another device? Before the nudge goes out, the phone checks with your server whenever it lets the app run in the background. Opening the app always catches up.'
                )
              : '')
          : null
      }
    >
      <Row icon="calendar" iconTint="var(--orange)" title={t('Workout day reminder')}>
        <Switch checked={!!reminderOf(S)?.on} onChange={toggle} aria-label={t('Workout day reminder')} />
      </Row>
      {reminderOf(S)?.on && (
        <Row icon="clock" iconTint="var(--purple)" title={t('Reminder time')}>
          <input
            type="time"
            className="timef"
            value={reminderOf(S)?.time || DEF.reminder.time}
            onChange={e => setReminder({ time: e.target.value })}
          />
        </Row>
      )}
      {reminderOf(S)?.on && <NudgeRows S={S} setReminder={setReminder} />}
      <CheckinReminderRow />
    </Section>
  )
}

// The missed-workout nudge (core/nudge.ts): a switch and its tone, under the reminder they ride
// on — the server sends it with the same push (or the phone schedules it beside the reminder).
function NudgeRows({ S, setReminder }: { S: State; setReminder: (patch: Record<string, unknown>) => void }) {
  const r: Reminder = reminderOf(S) || {}
  return (
    <>
      <Row icon="bell" iconTint="var(--red)" title={t('Nudge me when I skip a planned workout')}>
        <Switch
          checked={!!r.nudge}
          onChange={() => setReminder({ nudge: !r.nudge })}
          aria-label={t('Nudge me when I skip a planned workout')}
        />
      </Row>
      {r.nudge && (
        <SelectRow
          icon="chat"
          iconTint="var(--blue)"
          title={t('Nudge tone')}
          value={toneOf(r)}
          onChange={v => setReminder({ tone: v })}
          options={NUDGE_TONES.map(k => ({
            value: k,
            label: toneLabel(k),
            subtitle: t((NUDGE_COPY as Record<string, { title: string }>)[k]?.title ?? '')
          }))}
        />
      )}
    </>
  )
}
const toneLabel = (k: string) => (k === 'guilt' ? t('Guilt trip') : k === 'drill' ? t('Drill sergeant') : t('Friendly'))
const nudgeNote = (S: State) =>
  reminderOf(S)?.nudge
    ? ' ' +
      t(
        'One nudge in the evening of a planned day with nothing logged, between {0} and {1}. After 3 missed days in a row it goes quiet until your next workout.',
        fmtClockTime('20:00'),
        fmtClockTime('21:30')
      )
    : ''

function PushCard({ S, update, toast }: { S: State; update: Update; toast: Toast }) {
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const supported = pushSupported()

  // "On" means the server holds this browser's subscription, not merely that the browser has
  // one: a row the instance dropped (dead send, rebuilt db.json) left the switch on with nothing
  // ever arriving. syncPushSubscription re-registers on the way; if the server cannot be asked
  // (offline), the browser's side is the best answer available. A server that refused this
  // browser's subscription, even a fresh one, has answered: the switch is off, with its reason.
  useEffect(() => {
    if (!supported) return
    let gone = false
    syncPushSubscription()
      .then(ok => {
        if (!gone) setOn(ok)
      })
      .catch(e => {
        if (e?.refused) {
          if (!gone) {
            setOn(false)
            toast(e.message)
          }
          return
        }
        return navigator.serviceWorker.ready
          .then(reg => reg.pushManager.getSubscription())
          .then(sub => {
            if (!gone) setOn(!!sub)
          })
          .catch(() => {})
      })
    return () => {
      gone = true
    }
  }, [supported])

  const toggle = async (v: boolean) => {
    setBusy(true)
    try {
      if (!v) {
        await disablePush()
        setOn(false)
        toast(t('Notifications off'))
      } else {
        await enablePush()
        setOn(true)
        toast(t('Notifications on'))
      }
    } catch (e) {
      toast((e as Error).message || t('Could not change notification settings'))
    }
    setBusy(false)
  }
  const test = async () => {
    try {
      await sendTestPush()
      toast(t('Test sent! Should pop up any second'))
    } catch (e) {
      toast((e as Error).message || t('Test failed'))
    }
  }

  if (!supported)
    return (
      <Section title={t('Notifications')}>
        <Row icon="bellSlash" iconTint="var(--grey)" title={t('Not supported in this browser.')} />
      </Section>
    )

  return (
    <>
      <Section
        title={t('Notifications')}
        footer={
          on && reminderOf(S)?.on
            ? t("Only sent on days you have a routine planned and haven't logged a workout yet.") +
              (reminderOf(S)?.tz
                ? ' ' + t('Timezone: {0} (auto-detected, updates if you travel).', reminderOf(S)?.tz)
                : '') +
              nudgeNote(S)
            : null
        }
      >
        <Row
          icon="bell"
          iconTint="var(--red)"
          title={t('Push notifications')}
          subtitle={t('Rest-timer alerts, even if ForkLift is closed.')}
        >
          <Switch checked={on} disabled={busy} onChange={toggle} />
        </Row>
        {on && (
          <Row icon="calendar" iconTint="var(--orange)" title={t('Workout day reminder')}>
            <Switch
              checked={!!reminderOf(S)?.on}
              onChange={() =>
                update((s: State) => {
                  s.reminder = { ...(reminderOf(s) || DEF.reminder), on: !reminderOf(s)?.on, tz: localTZ() }
                })
              }
            />
          </Row>
        )}
        {on && reminderOf(S)?.on && (
          <Row icon="clock" iconTint="var(--purple)" title={t('Reminder time')}>
            <input
              type="time"
              className="timef"
              value={reminderOf(S)?.time || DEF.reminder.time}
              onChange={e =>
                update((s: State) => {
                  s.reminder = { ...(reminderOf(s) || DEF.reminder), time: e.target.value, tz: localTZ() }
                })
              }
            />
          </Row>
        )}
        {on && reminderOf(S)?.on && (
          <NudgeRows
            S={S}
            setReminder={(patch: Record<string, unknown>) =>
              update((s: State) => {
                s.reminder = { ...(reminderOf(s) || DEF.reminder), ...patch, tz: localTZ() }
              })
            }
          />
        )}
        {on && <CheckinReminderRow />}
      </Section>
      {on && (
        <div style={{ marginTop: -12, marginBottom: 22 }}>
          <Button size="sm" icon="bell" onClick={test}>
            {t('Send test notification')}
          </Button>
        </div>
      )}
    </>
  )
}

// Equipment profiles ("Home", "Gym", ...) — each an id/name/eq-list; the active one filters
// the Library, exercise picker, and flags routine entries that need something outside it
// (see lib/equipment.ts). Purely local/synced state — no server changes needed.
// "9 equipment types · 14 machines": what a profile has, in one line (the machines, #923, in their own words).
function profileLine(p: EquipProfile) {
  const types = (p.equipment || []).filter((e: string) => !MACHINE_EQ.includes(e)).length
  return t('{0} equipment types', types) + ' · ' + machinesSummary(p)
}

function EquipmentCard({ S, update }: { S: State; update: Update }) {
  const toast = useUI(s => s.toast)
  const profiles = S.equipProfiles || []
  const setBench = (kind: string) =>
    update((s: State) => {
      const p = s.equipFilterOn ? (s.equipProfiles || []).find(x => x.id === s.activeEquipId) : null
      if (p) {
        p.equipment = withBench(profileEquipment(p), kind)
        p.accV = ACC_V
      }
      // Kept as a value even when it is the default, so the change wins a sync like any setting.
      else s.bench = kind
    })
  // Each profile is a gym with its own plates, dumbbells, bars and stacks (#808, lib/gym-inventory.ts);
  // the rows below edit the active one's, and switching here switches all of it.
  const gym = activeGym(S)
  const pickGym = (id: string) => {
    const g = profiles.find(p => p.id === id)
    if (!g || id === S.activeEquipId) return
    update((s: State) => {
      switchGym(s, id)
    })
    toast(t('Using {0} equipment', gymLabel(g)))
  }
  // Removing the active gym makes the next one active, with its own lists.
  const remove = (p: EquipProfile) =>
    confirmSheet({
      title: t('Delete profile?'),
      message: t('"{0}" and its equipment list will be removed.', p.name),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: () =>
        update((s: State) => {
          const rest = (s.equipProfiles || []).filter(x => x.id !== p.id)
          if (s.activeEquipId === p.id && rest[0]) switchGym(s, rest[0].id)
          s.equipProfiles = (s.equipProfiles || []).filter(x => x.id !== p.id)
          if (s.activeEquipId === p.id) s.activeEquipId = null
          if (s.invGym === p.id) delete s.invGym
        })
    })
  // The plates you own, per unit (core/plates.ts) — what the set rows' plate lines load from.
  const plateSummary = ownsPlates(S)
    ? inventoryFor(S)
        .map(p => fmtPlate(p.w) + '×' + p.n)
        .join(' · ') || t('None')
    : t('Standard set. Tap to count the pairs you own.')
  // The dumbbells you own, per unit (core/dumbbells.ts): what dumbbell lifts step and progress over.
  const bells = dumbbellsOf(S)
  const dumbbellSummary = ownsNoDumbbells(S)
    ? t('None, so dumbbell lifts stay hidden.')
    : bells.length
      ? bells.map(fmtPlate).join(' · ')
      : t('Any weight. Tap to list the ones you own.')
  // Your bars (core/bar.ts ownBarDefault): the types you set a weight for, in the profile unit.
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const ownBars = BAR_TYPES.filter(eq => ownBarDefault(S, eq) !== null)
  const barSummary = ownBars.length
    ? ownBars
        .map(eq => {
          const n = t(eq)
          return n.charAt(0).toLocaleUpperCase() + n.slice(1) + ' ' + fmtPlate(ownBarDefault(S, eq)) + ' ' + unit
        })
        .join(' · ')
    : t('Standard bars. Tap if yours are lighter.')
  return (
    <>
      {profiles.length > 0 && (
        <Section
          title={t('Your gym')}
          footer={t('Plates, dumbbells, bars and machine stacks are kept per gym. Switch gyms and all of it switches.')}
        >
          <SelectRow
            icon="house"
            iconTint="var(--blue)"
            title={t('Active gym')}
            value={gym?.id || ''}
            onChange={pickGym}
            options={[
              ...(gym ? [] : [{ value: '', label: t('Pick a gym') }]),
              ...profiles.map(p => ({ value: p.id, label: gymLabel(p) }))
            ]}
          />
        </Section>
      )}
      <Section
        title={gym ? t('Equipment at {0}', gymLabel(gym)) : t('Equipment')}
        footer={t(
          'Filters the exercise library and picker, and flags routine exercises that need something you don’t have in the active profile.'
        )}
      >
        <Row
          icon="plate"
          iconTint="var(--orange)"
          title={t('Plates')}
          subtitle={plateSummary}
          accessory="chevron"
          onClick={() => plateInventorySheet()}
        />
        <Row
          icon="dumbbell"
          iconTint="var(--teal)"
          title={t('Dumbbells')}
          subtitle={dumbbellSummary}
          accessory="chevron"
          onClick={() => dumbbellInventorySheet()}
        />
        <Row
          icon="barbell"
          iconTint="var(--blue)"
          title={t('Your bars')}
          subtitle={barSummary}
          accessory="chevron"
          onClick={() => barDefaultsSheet()}
        />
        {/* Resistance bands (core/bands.ts, Reddit): your own, lightest first, picked per set. */}
        <Row
          icon="kettlebell"
          iconTint="var(--pink)"
          title={t('Resistance bands')}
          accessory="chevron"
          onClick={() => bandsSheet()}
          subtitle={
            bandsOf(S).length
              ? bandsOf(S)
                  .map(b => b.name)
                  .join(' · ')
              : t('None yet. Add yours to log a set by its colour.')
          }
        />
        {/* Flat or adjustable (1.4.5): incline and decline work needs a bench that tilts. With a
        profile filtering, it is that gym's bench; without one, a switch of its own like the
        dumbbells' (lib/equipment.ts benchKindOf). */}
        <SelectRow
          icon="bench"
          iconTint="var(--purple)"
          title={t('Bench')}
          sheetTitle={t('Bench')}
          value={benchKindOf(S)}
          onChange={setBench}
          options={[
            { value: 'adjustable', label: t('Adjustable'), subtitle: t('Flat, incline and decline. Everything goes.') },
            {
              value: 'flat',
              label: t('Flat only'),
              subtitle: t('No incline or decline work in the library or the Coach’s picks.')
            },
            {
              value: 'none',
              label: t('No bench'),
              subtitle: t('Bench work stays out of the library until you get one.')
            }
          ]}
        />
        {profiles.length > 0 && (
          <Row icon="kettlebell" iconTint="var(--acc)" title={t('Filter by equipment')}>
            <Switch
              checked={!!S.equipFilterOn}
              onChange={v =>
                update((s: State) => {
                  s.equipFilterOn = v
                })
              }
            />
          </Row>
        )}
        {profiles.map(p => (
          <Row
            key={p.id}
            icon="house"
            iconTint="var(--teal)"
            title={p.name}
            subtitle={profileLine(p)}
            accessory="chevron"
            onClick={() => equipmentProfileSheet(p)}
          >
            <button
              className="iconbtn"
              aria-label={t('Delete {0}', said(p.name))}
              onClick={ev => {
                ev.stopPropagation()
                remove(p)
              }}
            >
              <Icon name="trash" />
            </button>
          </Row>
        ))}
        <Row
          icon="plus"
          iconTint="var(--acc)"
          title={t('Add equipment profile')}
          accessory="chevron"
          onClick={() => equipmentProfileSheet(null)}
        />
      </Section>
      {!profiles.length && (
        <p className="sect-f">
          {t(
            'Train in more than one place? Add a profile for each gym and each keeps its own plates, dumbbells and bars.'
          )}
        </p>
      )}
    </>
  )
}

// The account's id, small and one tap to copy (#219): the one thing that names an account beyond
// doubt, since display names are free text. copyText also reaches the clipboard on a
// plain-http LAN address, where the Clipboard API is missing and password sign-in (#118) is the
// usual way in; where no copy works at all the id is still on screen to read out.
/* After "Reset everything": the photos and videos go too. Signed in, the empty state is pushed
   first and, once the server holds it, the server is asked to drop every file that state no
   longer refers to (POST /api/media/sweep) — asked before the push landed, it would still see the
   old state and keep everything, which is the safe side. Then this device keeps only the files a
   stash refers to: another account's changes kept here are not this reset's to delete. */
async function clearMediaAfterReset(signedIn: boolean) {
  const st = useStore.getState()
  if (signedIn && typeof st.pushState === 'function') {
    await st.pushState()
    const now = useStore.getState()
    if (now.sync?.status === 'ok' && now.config?.media)
      await api('/api/media/sweep', { method: 'POST', body: '{}' }).catch(() => {})
  }
  const keep: Set<string> = typeof st.savedMediaHashes === 'function' ? await st.savedMediaHashes() : new Set()
  await mediaStore.retainOnly(keep)
}

/* Settings → Data → "Photos & videos": how much of the server's space they take and what is still
   waiting to go up; a tap sends what is waiting now, offers again what the server refused, and
   lets a device that showed a file as missing ask for it again. On a device without a server that
   stores media, it says they are kept here only. */
function MediaRow() {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const status = useSyncExternalStore(subscribeMediaStatus, getMediaStatus)
  // Signed in, the files go to the server unless it has said it stores none. A config not known
  // yet — a phone started without a network; it is not kept between starts — is not that answer:
  // what is waiting is counted as waiting (and goes up once the server answers), not called
  // local-only as a guest's files are.
  const remote = !!user && (config == null || !!config.media)
  useEffect(() => {
    if (remote) syncMedia()
  }, [remote])
  // Set videos kept on this phone (lib/set-videos.js) are pending for good: not waiting, kept.
  const phoneOnly = remote ? localOnlyRefCount(S) : 0
  const pending = remote ? Math.max(0, pendingRefCount(S) - phoneOnly) : 0
  const u = status.usage
  const usage =
    remote && u && u.quotaBytes > 0
      ? t('{0} of {1} MB used on your server', fmtMB((u.bytes || 0) / MB), fmtMB(Math.round(u.quotaBytes / MB)))
      : null
  const sub = remote
    ? [
        usage,
        pending ? t('{0} waiting to upload', pending) : null,
        phoneOnly ? t('Set videos only on this phone: {0}', phoneOnly) : null
      ]
        .filter(Boolean)
        .join(' · ') || undefined
    : t('Kept on this device only. Export with photos & videos keeps a copy.')
  return (
    <Row
      icon="image"
      iconTint="var(--teal)"
      title={t('Photos & videos')}
      subtitle={sub}
      onClick={remote ? () => syncMedia({ force: true, retryRejected: true }) : undefined}
    />
  )
}

function AccountIdRow({ id }: { id?: string | null }) {
  const toast = useUI(s => s.toast)
  if (!id) return null
  const copy = async () => {
    if (await copyText(id)) toast(t('Account ID copied'))
  }
  return (
    <Row
      icon="personCircle"
      iconTint="var(--grey)"
      title={t('Account ID')}
      subtitle={<span className="acct-id">{id}</span>}
      onClick={copy}
    />
  )
}

// Android app: writing finished workouts and weigh-ins to Health Connect (#200), the phone's
// own store for health data, where other apps can read them. A fact about this phone, kept in
// its own file (lib/health-sync.ts) and not in S, so it never switches on anywhere else. The card
// stays out of the way on a phone without Health Connect, and only points to installing it on
// Android 13 and lower, where it is an app of its own. On a phone without the store, a line says so
// instead of an empty page (Settings → Integrations → Health Connect).
function HealthPage({ S, toast }: { S: State; toast: Toast }) {
  if (!MOBILE)
    return (
      <Section>
        <Row icon="info" iconTint="var(--grey)" title={t('This lives in the ForkLift phone app.')} />
      </Section>
    )
  return (
    <>
      <HealthConnectCard S={S} toast={toast} />
      <HealthUpload toast={toast} />
      <p className="sect-f">
        {t(
          'Your watch or scale writes here too? Garmin, COROS, Fitbit, Withings, Oura and friends reach ForkLift this way.'
        )}
      </p>
    </>
  )
}

// Data & backup's way to the health page, shown where the store is.
function HealthLinkRow({ nav }: { nav: (to: string) => void }) {
  const [st, setSt] = useState<HealthStatus | null>(null)
  useEffect(() => {
    let gone = false
    healthStatus()
      .then(s => {
        if (!gone) setSt(s)
      })
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [])
  if (!st || st.status === 'unsupported') return null
  return (
    <Section tour="data-health">
      <Row
        icon="heart"
        iconTint="var(--red)"
        title={t('Health Connect')}
        subtitle={t('Now in Integrations')}
        accessory="chevron"
        onClick={() => nav('/settings/health-connect')}
      />
    </Section>
  )
}

function HealthConnectCard({ S, toast }: { S: State; toast: Toast }) {
  const getState = () => useStore.getState().S
  const [st, setSt] = useState<HealthStatus | null>(null)
  const [h, setH] = useState<HealthFile | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let gone = false
    Promise.all([healthStatus(), loadHealth()])
      .then(([s, f]) => {
        if (!gone) {
          setSt(s)
          setH(f)
        }
      })
      .catch(() => {})
    const off = onHealthChange((f: HealthFile) => {
      if (!gone) setH(f)
    })
    return () => {
      gone = true
      off()
    }
  }, [])
  if (!st || !h) return null
  if (st.status !== 'available') return <HealthUnavailable status={st.status} />

  const turnOn = async () => {
    setBusy(true)
    try {
      const r = await enableHealth(S)
      if (r.health) setH(r.health)
      else setH(await loadHealth())
      if (r.ok) toast(t('Writing to Health Connect'))
      else
        toast(
          r.reason === 'denied' ? t('Health Connect permission not granted') : t('Could not write to Health Connect')
        )
    } catch {
      toast(t('Could not write to Health Connect'))
    }
    setBusy(false)
  }
  const turnOff = (removeWritten: boolean) => async () => {
    setBusy(true)
    try {
      setH(await disableHealth({ removeWritten }))
    } catch {
      toast(t('Could not remove it from Health Connect'))
    }
    setBusy(false)
  }
  // Reading back (v1.4.3): heart rate during workouts and weigh-ins from other apps, each its own
  // switch and its own permission. Turning one off keeps what it already brought in.
  const toggleRead = (kind: string) => async (v: boolean) => {
    setBusy(true)
    try {
      if (v) {
        const r = await enableRead(kind, getState)
        setH(r.health || (await loadHealth()))
        if (!r.ok)
          toast(
            r.reason === 'denied' ? t('Health Connect permission not granted') : t('Could not write to Health Connect')
          )
      } else setH(await disableRead(kind))
    } catch {
      toast(t('Could not write to Health Connect'))
    }
    setBusy(false)
  }
  const reading = h.readHr || h.readWeight || h.readBody || h.readVitals || h.readSport

  // Off can mean two things for what is already there, so it asks; closing the sheet keeps it on.
  const askOff = () =>
    menuSheet({
      title: t('Stop writing to Health Connect?'),
      subtitle: t('What ForkLift already wrote can stay in Health Connect as your data, or be removed from it.'),
      items: [
        { icon: 'check', label: t('Stop, keep what it wrote'), onClick: turnOff(false) },
        { icon: 'trash', label: t('Stop and remove what it wrote'), danger: true, onClick: turnOff(true) }
      ]
    })

  return (
    <Section title={t('Health Connect')} footer={healthFooter(h, reading)}>
      <Row
        icon="heart"
        iconTint="var(--red)"
        title={t('Write to Health Connect')}
        subtitle={t('Finished workouts and weigh-ins, from this phone only.')}
      >
        <Switch checked={!!h.on} disabled={busy} onChange={v => (v ? turnOn() : askOff())} />
      </Row>
      {h.on && h.error === 'permission' && (
        <Row
          icon="warning"
          iconTint="var(--orange)"
          title={t('Permission withdrawn. Tap to allow again')}
          accessory="chevron"
          onClick={turnOn}
        />
      )}
      <ReadRows h={h} busy={busy} reading={reading} toggleRead={toggleRead} />
      {(h.on || reading) && (
        <Row
          icon="list"
          iconTint="var(--blue)"
          title={t('Open Health Connect')}
          accessory="chevron"
          onClick={() => openHealthConnect().catch(() => {})}
        />
      )}
    </Section>
  )
}

type HealthState = HealthStatus['status']

function HealthUnavailable({ status }: { status: HealthState }) {
  if (status === 'unsupported')
    return (
      <Section>
        <Row
          icon="info"
          iconTint="var(--grey)"
          title={t('Not on this phone')}
          subtitle={t('This phone has no health store ForkLift can use.')}
        />
      </Section>
    )

  return (
    <Section title={t('Health Connect')}>
      <Row
        icon="heart"
        iconTint="var(--red)"
        title={t('Health Connect')}
        subtitle={
          status === 'update'
            ? t('Update Health Connect to share workouts and weigh-ins with other apps.')
            : t('Install Health Connect to share workouts and weigh-ins with other apps.')
        }
        accessory="chevron"
        onClick={() => openHealthConnect().catch(() => {})}
      />
    </Section>
  )
}

function healthFooter(h: HealthFile, reading: unknown) {
  return (
    [
      h.on && t('Workouts and weigh-ins go to Health Connect when you finish or change them.'),
      reading &&
        (h.readWeight && h.wHistory
          ? t(
              'ForkLift reads only while it is open: heart rate for workouts of the last day, weigh-ins of the last year. Older workouts stay as they are.'
            )
          : t(
              'ForkLift reads only while it is open: heart rate for workouts of the last day, weigh-ins of the last 30 days. Older workouts stay as they are.'
            ))
    ]
      .filter(Boolean)
      .join(' ') || null
  )
}

// Reading back (v1.4.3): heart rate during workouts and weigh-ins from other apps, each its own
// switch and its own permission.
function ReadRows({
  h,
  busy,
  reading,
  toggleRead
}: {
  h: HealthFile
  busy: boolean
  reading: unknown
  toggleRead: (kind: string) => (v: boolean) => Promise<void>
}) {
  return (
    <>
      <Row
        icon="heart"
        iconTint="var(--red)"
        title={t('Heart rate from your watch')}
        subtitle={t(
          'After a workout, each set gets the heart rate your watch saved. Garmin, Fitbit, Galaxy Watch and friends welcome.'
        )}
      >
        <Switch checked={!!h.readHr} disabled={busy} onChange={toggleRead('hr')} />
      </Row>
      <Row
        icon="scale"
        iconTint="var(--teal)"
        title={t('Weigh-ins from other apps')}
        subtitle={t('Your smart scale’s weigh-ins land here. One you type in yourself always wins.')}
      >
        <Switch checked={!!h.readWeight} disabled={busy} onChange={toggleRead('weight')} />
      </Row>
      <Row
        icon="scale"
        iconTint="var(--purple)"
        title={t('Body composition from your scale')}
        subtitle={t(
          'Body fat, lean mass, bone mass, body water and BMR, as your scale saved them. Shown under Body measurements, never mixed into what you log.'
        )}
      >
        <Switch checked={!!h.readBody} disabled={busy} onChange={toggleRead('body')} />
      </Row>
      {/* Vitals (v1.4.5, lib/vitals.ts): what the Daily form card and the check-in use. Explained
          before the system's own dialog, which asks for each of the four on its own. */}
      <Row
        icon="moon"
        iconTint="var(--indigo)"
        title={t('Sleep, resting heart rate, HRV and steps')}
        subtitle={t(
          'For the Daily form card in Stats and your check-in. They stay on this phone, but for the hours you slept before a day with a check-in: those are saved with it.'
        )}
      >
        <Switch
          checked={!!h.readVitals}
          disabled={busy}
          onChange={v =>
            v
              ? confirmSheet({
                  title: t('Read your vitals?'),
                  message: t(
                    'ForkLift asks Health Connect for your sleep, resting heart rate, heart rate variability and steps. Allow the ones you like. For this they stay on this phone, in ForkLift’s own file. On a day with a check-in, the hours you slept are saved with it, like the rest of your log. Apart from that, only “Send all Health Connect data to my server”, further down, sends them anywhere.'
                  ),
                  confirmText: t('Continue'),
                  onConfirm: () => toggleRead('vitals')(true)
                })
              : toggleRead('vitals')(false)
          }
        />
      </Row>
      {/* Sport (v1.4.5, gm-hooks, lib/activities.ts): runs, rides and matches other apps saved,
          as activities in the calendar and the recovery map. ForkLift's own workouts stay out. */}
      <Row
        icon="figureRun"
        iconTint="var(--blue)"
        title={t('Runs, rides and matches from other apps')}
        subtitle={t(
          'Strava, your watch, Runna and friends: their sessions show in your calendar and tire the right muscles. No sets, no volume. Walks are only suggested, on Home.'
        )}
      >
        <Switch checked={!!h.readSport} disabled={busy} onChange={toggleRead('sport')} />
      </Row>
      {reading && h.readError === 'permission' && (
        <Row
          icon="warning"
          iconTint="var(--orange)"
          title={t('Permission withdrawn. Tap to allow again')}
          accessory="chevron"
          onClick={() =>
            toggleRead(
              h.readHr ? 'hr' : h.readWeight ? 'weight' : h.readBody ? 'body' : h.readVitals ? 'vitals' : 'sport'
            )(true)
          }
        />
      )}
    </>
  )
}
