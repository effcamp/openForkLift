import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { Location, NavigateFunction, NavigationType } from 'react-router-dom'
import { hideBoot } from './lib/boot.ts'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { useStore, type StoreState } from './store/useStore.ts'
import { useUI } from './store/useUI.ts'
import { bindUI } from './components/ui.tsx'
import { setWeightDecimals } from '@forklift/core/format'
import { applyLook } from './lib/look.ts'
import { noteSwitch } from './lib/daily-form.ts'
import { setPlayOnSilent, setVibrate, setAlarmBuzzer } from './lib/sound.ts'
import { setKnownBands } from '@forklift/core/bands'
import { buzzAsAlarm } from './lib/rest-alert.ts'
import { cleanRoute, note } from './lib/trail.ts'
import { countScreen } from './lib/usage.ts'
import { setNav, notePath, keyBefore, navToWorkout, nav } from './lib/nav.ts'
import { startForgotten } from './lib/forgotten-phone.ts'
import { openForgottenPrompt } from './components/ForgottenPrompt.tsx'
import { setSystemBarsLight } from './lib/system-bars.ts'
import { applyProfileSteps, profileStep } from './lib/weight-step.ts'
import { stepPlaces } from '@forklift/core/progression'
import { applyOrientation } from './lib/orientation.ts'
import { initBackButton } from './lib/back.ts'
import { installEdgeSwipeBack, BACK_PREVIEW_EVENT } from './lib/edge-swipe-back.ts'
import { pageMotion } from './lib/page-motion.ts'
import { FOOD_TABS, isFoodTab } from './lib/food-tabs.ts'
import { startWidgetSync } from './lib/widgets.ts'
import { startWidgetActions } from './lib/widget-logger.ts'
import { startWidgetLinks } from './lib/widget-links.ts'
import { todayRoutineIds } from './lib/voice.ts'
import { bindAwayActions, startLiveActivitySync, requestLiveFinish } from './lib/live-activity.ts'
import { takeWaitingTaps } from './lib/waiting-taps.ts'
import { syncPrefs } from './lib/device-prefs-sync.ts'
import CircuitPlayer from './components/CircuitPlayer.tsx'
import { useCircuit, wireCircuit, restoreCircuit } from './store/useCircuit.ts'
import { useWakeLock, wantsWakeLock } from './lib/wakelock.ts'
import { useQuiet } from './lib/wakelock-quiet.ts'
import { installViewportGuard } from './lib/viewport-guard.ts'
import { installChipDrag } from './lib/hchips.ts'
import { syncPushSubscription } from './lib/push.ts'
import { MOBILE } from './lib/mobile.ts'
import { useToday } from './lib/today.ts'
import FoodReminderSync from './components/FoodReminderSync.tsx'
import ScaleCard from './components/ScaleCard.tsx'
import { isOn } from '@forklift/core/modules'
import { exitWorkoutEdit, bwSheet, finishWorkoutNow } from './sheets.tsx'
import { startFromWidget } from './components/StartSheets.tsx'
import { BrandMark } from './components/BrandLogo.tsx'
import TabBar from './components/TabBar.tsx'
import ScrollTopButton from './components/ScrollTopButton.tsx'
import FoodFab from './components/FoodFab.tsx'
import LiftFab from './components/LiftFab.tsx'
import WorkoutBar from './components/WorkoutBar.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'
import Modals from './components/Modals.tsx'
import Toast from './components/Toast.tsx'
import SyncBanner from './components/SyncBanner.tsx'
import NoRoom from './components/NoRoom.tsx'
import RestTimer from './components/RestTimer.tsx'
import TimerFlash from './components/TimerFlash.tsx'
import Login from './views/Login.tsx'
import MobileOnboarding from './views/MobileOnboarding.tsx'
import PermissionSteps from './views/PermissionSteps.tsx'
import Home from './views/Home.tsx'
import Plan from './views/Plan.tsx'
import { rememberPlanView } from './lib/plan-view.ts'
import Workout from './views/Workout.tsx'
import { awayActions } from './views/workout/screen/use-live-actions.ts'

// Screens most sessions never open (photos, measurements, the
// balance check) are their own chunks rather than part of the code every start parses: ~200 KB
// of the main bundle. They are fetched once the app is idle after the start (the service worker
// and the phone build hold them locally anyway), so by the time one is opened it renders at once,
// in the same frame, as before; only a tap within the first moments can see one empty frame.
// Each screen takes its own props (or none); the routes pass what that screen asks for.
// oxlint-disable-next-line typescript/no-explicit-any
type Screen = ComponentType<any>
const views: (() => Promise<unknown>)[] = []
function lazyView(load: () => Promise<{ default: Screen }>) {
  let View: Screen | null = null
  const fetchIt = () =>
    load().then(m => {
      View = m.default
      return m
    })
  const Lazy = lazy(fetchIt)
  views.push(fetchIt)
  return function LazyView(props: Record<string, unknown>) {
    // Chosen once: swapping Lazy for the fetched screen on a later render would mount it again, and
    // a form opened by the start itself would lose what it holds (lib/label-scan.ts resumeScan).
    const [Ready] = useState(() => View)
    return Ready ? (
      <Ready {...props} />
    ) : (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    )
  }
}
// Exercises lives under Lift now (#241). /library stays for old links and Muscles' back button,
// and opens Lift on its Exercises view.
function LibraryRoute() {
  rememberPlanView('exercises')
  return <Navigate to="/plan" replace />
}

const Connect = lazyView(() => import('./views/Connect.tsx'))
const Measurements = lazyView(() => import('./views/Measurements.tsx'))
const MeasureRound = lazyView(() => import('./views/MeasureRound.tsx'))
const Assistants = lazyView(() => import('./views/Assistants.tsx'))
const StructuralBalance = lazyView(() => import('./views/StructuralBalance.tsx'))
const Tools = lazyView(() => import('./views/Tools.tsx'))
const Journal = lazyView(() => import('./views/Journal.tsx'))
// The tabs and screens past Home (Stats, History, the Library, Settings, ...) as well: a start
// only needs Home, and these are fetched right behind it the same way.
const CheckIn = lazyView(() => import('./views/CheckIn.tsx'))
const RoutineEdit = lazyView(() => import('./views/RoutineEdit.tsx'))
const Programmes = lazyView(() => import('./views/Programmes.tsx'))
const ProgrammeEdit = lazyView(() => import('./views/Programmes.tsx').then(m => ({ default: m.ProgrammeEdit })))
const Stats = lazyView(() => import('./views/Stats.tsx'))
const History = lazyView(() => import('./views/History.tsx'))
const Muscles = lazyView(() => import('./views/Muscles.tsx'))
// The food diary: nutrition's screens, moving over area by area.
const Food = lazyView(() => import('./views/Food.tsx'))
const Foods = lazyView(() => import('./views/Foods.tsx'))
const FoodAdd = lazyView(() => import('./views/FoodAdd.tsx'))
const OwnFood = lazyView(() => import('./views/OwnFood.tsx'))
const FoodDetails = lazyView(() => import('./views/FoodDetails.tsx'))
const RecipeEdit = lazyView(() => import('./views/RecipeEdit.tsx'))
const EntryRecipe = lazyView(() => import('./views/EntryRecipe.tsx'))
const SavedMealEdit = lazyView(() => import('./views/SavedMealEdit.tsx'))
const FoodTargets = lazyView(() => import('./views/FoodTargets.tsx'))
const FoodSetup = lazyView(() => import('./views/FoodSetup.tsx'))
const FoodCheckIn = lazyView(() => import('./views/FoodCheckIn.tsx'))
const Supplements = lazyView(() => import('./views/Supplements.tsx'))
const SupplementEdit = lazyView(() => import('./views/SupplementEdit.tsx'))
const FoodBarcode = lazyView(() => import('./views/FoodBarcode.tsx'))
const FoodNutrients = lazyView(() => import('./views/FoodNutrients.tsx'))
const FoodSources = lazyView(() => import('./views/FoodSources.tsx'))
const FoodWeight = lazyView(() => import('./views/FoodWeight.tsx'))
const ScaleStats = lazyView(() => import('./views/ScaleStats.tsx'))
const HeartRate = lazyView(() => import('./views/HeartRate.tsx'))
const HeartDay = lazyView(() => import('./views/HeartDay.tsx'))
const FoodHow = lazyView(() => import('./views/FoodHow.tsx'))
const FoodShopping = lazyView(() => import('./views/FoodShopping.tsx'))
const FoodMealPlan = lazyView(() => import('./views/FoodMealPlan.tsx'))
const SettingsRoute = lazyView(() => import('./views/Settings.tsx').then(m => ({ default: m.SettingsRoute })))
let viewsPrefetched = false
const prefetchViews = () => {
  if (viewsPrefetched) return
  viewsPrefetched = true
  const run = () => {
    for (const f of views) f().catch(() => {})
  }
  if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(run, { timeout: 4000 })
  else setTimeout(run, 1500)
}

// last known scrollY per route, so back-navigation can put the page where it was
const scrollPositions = new Map<string | null, number>()

bindUI(useUI) // lets the shared controls open sheets without importing the store at module scope

// The profile's switches that live in modules: sounds, vibration, the band names, display and
// voice prefs, and a circuit's clock carried over a reload.
function useProfileEffects(S: StoreState['S'], ready: boolean): void {
  // iOS: whether timer sounds get past the ring/silent switch (Settings → Sounds). Page-level,
  // so it is applied here on load and on change rather than at each beep.
  useEffect(() => {
    setPlayOnSilent(!!S.soundOnSilent)
  }, [S.soundOnSilent])
  // The band names the set lines read (core/bands.ts), in step before this render's set lines.
  setKnownBands(S.bands)
  // Settings → Vibrate, the same way: one page-level switch rather than a check at each buzz.
  useEffect(() => {
    setVibrate(S.vibrate !== false)
  }, [S.vibrate])
  // Display and voice, kept in the profile so every device signed in
  // shares them (lib/device-prefs-sync.ts): a profile from another device is applied here.
  useEffect(() => {
    syncPrefs(useStore.getState().S, useStore.getState().update)
  }, [S.prefs])
  // From which day the daily check-in is on: only from then on a day without an answer counts as fine.
  const { dailyForm, dailyFormOn } = S
  useEffect(() => {
    if (ready) noteSwitch({ dailyForm, dailyFormOn }, useStore.getState().update)
  }, [ready, dailyForm, dailyFormOn])
  // Android app: "Vibrate when the phone is on silent" sends the end-of-rest buzz through the
  // native side as an alarm (#375). buzzAsAlarm answers false off Android.
  useEffect(() => {
    setAlarmBuzzer(MOBILE && S.vibrate !== false && S.vibrateOnSilent ? buzzAsAlarm : null)
  }, [S.vibrate, S.vibrateOnSilent])
  // A circuit's clock that was running before a reload carries on from where it is now.
  useEffect(() => {
    if (!ready) return
    wireCircuit()
    restoreCircuit()
  }, [ready])
}

// Navigation wired up: lib/nav.ts's navigate, the phone's orientation, and leaving a workout being
// edited by any route.
function useNavWiring(navigate: NavigateFunction, loc: Location, editingWorkoutId: unknown): void {
  useEffect(() => {
    setNav(navigate)
  }, [navigate])
  // Android: Settings → Screen orientation (#821), this device's own choice.
  useEffect(() => {
    if (MOBILE) applyOrientation()
  }, [])
  const lastEditPath = useRef(loc.pathname)
  // Any in-app route exit, browser back included, returns to the persisted draft and asks for a
  // save decision. Reload needs no prompt because the draft itself is already in local storage.
  useEffect(() => {
    const previous = lastEditPath.current
    lastEditPath.current = loc.pathname
    // The live store, not this render's S: a save that just closed the editor may not have
    // reached this render yet, and asking again would offer to delete the workout it saved.
    if (previous !== '/workout' || !useStore.getState().S.active?.editingWorkoutId || loc.pathname === '/workout')
      return
    const destination = loc.pathname + loc.search
    navigate('/workout', { replace: true })
    exitWorkoutEdit(() => navigate(destination, { replace: true }))
  }, [loc.pathname, loc.search, editingWorkoutId, navigate])
}

// The look: theme, icons, and how weights are shown.
function useLookEffects(S: StoreState['S']): void {
  useEffect(() => {
    const apply = () => {
      const mode = applyLook({ theme: S.theme, themeBackground: S.themeBackground, themeAccent: S.themeAccent })
      if (MOBILE) void setSystemBarsLight(mode === 'light')
    }
    apply()
    if (S.theme !== 'system' || !window.matchMedia) return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    mql.addEventListener('change', apply)
    return () => mql.removeEventListener('change', apply)
  }, [S.theme, S.themeBackground, S.themeAccent])
  // Settings → Icons: ForkLift's own or the emoji (components/Glyph.tsx, index.css .glyph).
  useEffect(() => {
    document.documentElement.dataset.icons = S.icons === 'emoji' ? 'emoji' : 'opengym'
  }, [S.icons])
  // A module-level display setting, pushed when it changes (#139).
  // The profile's weight step (Settings → Weight step, lib/weight-step.ts) stands in for each lift's
  // default step. Set while the shell renders, before the screens under it work out a step, and
  // cheap enough to repeat. A step that needs two places (0.25) shows weights with two as well, or
  // 52.25 would read 52.3.
  applyProfileSteps(S)
  const ownStep = profileStep(S)
  useEffect(() => {
    setWeightDecimals(ownStep && stepPlaces(ownStep) >= 2 ? 2 : S.wdec)
  }, [S.wdec, ownStep])
}

// Page-wide helpers installed once, and the push subscription handed over again per signed-in boot.
function useAppWide(userId: unknown, ready: boolean): void {
  // iOS leaves the page displaced after the keyboard goes away (see lib/viewport-guard.ts).
  useEffect(() => installViewportGuard(), [])
  // Click-drag a horizontal chip strip to scroll it sideways (lib/hchips.ts) — on a desktop
  // browser there's otherwise no way to reach the filters past the edge.
  useEffect(() => installChipDrag(), [])
  // Once per signed-in boot, hand the server this browser's push subscription again (see
  // lib/push.ts): a subscription the instance lost is back before the next reminder is due,
  // with nobody having to visit Settings. Web only — the APK has no service worker.
  useEffect(() => {
    if (MOBILE || !userId || !ready) return
    syncPushSubscription().catch(() => {})
  }, [userId, ready])
}

function useScrollMemory(loc: Location, navType: NavigationType) {
  // Forward navigation starts at the top; going back lands where you left off.
  // The position is recorded from scroll events rather than read at route
  // change, because by then a shorter page may already have clamped it.
  const pathRef = useRef<string | null>(null)
  useEffect(() => {
    const onScroll = () => {
      // Modals pins the body while a sheet is open; scrollY is 0 then, not a position.
      if (document.body.style.position === 'fixed') return
      scrollPositions.set(pathRef.current, window.scrollY)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  // The edge swipe back (lib/edge-swipe-back.ts) asks for the page it goes back to underneath
  // while the finger moves (`preview`), and says where it is going as it lets go (`returning`):
  // that page comes back where it was scrolled to.
  const [preview, setPreview] = useState<string | null>(null)
  const returning = useRef<string | null>(null)
  useEffect(() => {
    const on = (e: Event) => {
      const d: { commit?: string; path?: string } =
        (e as CustomEvent<{ commit?: string; path?: string } | null>).detail || {}
      if ('commit' in d) returning.current = d.commit ?? null
      else setPreview(d.path || null)
    }
    window.addEventListener(BACK_PREVIEW_EVENT, on)
    return () => window.removeEventListener(BACK_PREVIEW_EVENT, on)
  }, [])
  // A tap on the page's own back button lands the same way. Its push used to open the page at the
  // top, so Stats scrolled down, then Structural balance and back, started over, while the swipe,
  // which presses this very button, came back to where it was. Capture phase, so this is known
  // before the button's own handler navigates.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const to = (e.target as Element | null)
        ?.closest?.('#app > .page:not(.under) [data-back]')
        ?.getAttribute('data-back')
      if (to) returning.current = to
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
  // Any navigation ends a preview: promoted (it is the page now) or not needed any more.
  useEffect(() => {
    setPreview(null)
  }, [loc.pathname])
  useLayoutEffect(() => {
    const first = pathRef.current === null
    const samePath = pathRef.current === loc.pathname
    pathRef.current = loc.pathname
    notePath(loc.pathname, loc.key)
    note('screen ' + cleanRoute(loc.pathname, loc.search))
    if (!samePath) countScreen(loc.pathname)
    if (returning.current && returning.current === loc.pathname && !first) {
      returning.current = null
      const y = scrollPositions.get(loc.pathname) || 0
      // Promoted from the preview it is laid out already: back at y in this same frame. A page
      // mounted fresh (no preview) needs its layout pass first, as a POP does.
      if (document.querySelector('#app > .page[data-promoted]')) {
        window.scrollTo(0, y)
        return
      }
      const frame = window.requestAnimationFrame(() => window.scrollTo(0, y))
      return () => window.cancelAnimationFrame(frame)
    }
    returning.current = null
    // A fresh load arrives as a POP with nothing remembered. It goes to the top like any new
    // route — now, not a frame later: that frame landed on top of a scroll a view made on mount
    // (the superset card centring its row, views/workout/screen/use-list-scroll.ts), and a smooth scroll cut off by a
    // scrollTo is simply gone.
    // Remembered as the top too. When the window is at the top already no scroll event comes, and
    // a back to this page would land where an earlier visit had left it.
    if (navType !== 'POP' || first) {
      window.scrollTo(0, 0)
      scrollPositions.set(loc.pathname, 0)
      return
    }
    // A POP that stays on the route we are on is not a back-navigation: it is the history
    // entry a sheet pushed (Modals.tsx, #63) being unwound as the sheet closes. Nothing new
    // mounted, Modals puts the page back where it was itself, and a view that scrolled on
    // purpose because the sheet closed — the workout list going to the current exercise after
    // ⋯ → Layout → List (#224) — must not be dragged back to a position recorded before that
    // scroll's event had even been dispatched.
    if (samePath) return
    const y = scrollPositions.get(loc.pathname) || 0
    // the restored view needs a layout pass before it is tall enough to scroll to y
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, y))
    return () => window.cancelAnimationFrame(frame)
  }, [loc.pathname, navType])
  return { pathRef, preview }
}

// bound to the workout, not to the route — checking Stats mid-session keeps the screen on
// ...but not for ever: a workout left quiet for 15 min lets the screen lock (lib/wakelock-quiet.ts)
function useWorkoutWakeLock(S: StoreState['S']): void {
  const resting = useUI(u => !!(u.timer && !u.timer.ready && !u.timer.paused) || !!(u.work && !u.work.paused))
  // a circuit clock counts too: an interval step can run 60 min untouched, and our release is global
  const circuitOn = useCircuit(c => !!c.run && !c.run.ended && c.run.paused == null)
  const quiet = useQuiet(S.active, resting || circuitOn)
  useWakeLock(wantsWakeLock(S) && !quiet)
}

// The tab bar and what floats above it, when the screen has tabs.
function TabChrome({ noTabs, authed, pathname }: { noTabs: boolean; authed: boolean; pathname: string }) {
  return (
    <>
      {!noTabs && <TabBar />}
      {!noTabs && authed && <ScrollTopButton off={pathname === '/workout'} path={pathname} />}
      {!noTabs && authed && <WorkoutBar />}
      {/* The + of the diary and of Lift, the two pages that have one (issue #336). */}
      {!noTabs && authed && pathname === FOOD_TABS.diary && <FoodFab />}
      {!noTabs && authed && pathname === '/plan' && <LiftFab />}
    </>
  )
}

function Shell() {
  const navigate = useNavigate()
  const loc = useLocation()
  const navType = useNavigationType()
  const { S, user, ready } = useStore()
  // Draws the page and its sheets again when the day changes: each reads today for itself.
  useToday()
  useProfileEffects(S, ready)
  const isGuest = useStore(s => s.isGuest())
  const needsMobileOnboarding = useStore(s => s.needsMobileOnboarding)
  const permSteps = useStore(s => s.permSteps)
  useNavWiring(navigate, loc, S.active?.editingWorkoutId)
  useLookEffects(S)
  useAppWide(user?.id, ready)
  const { pathRef, preview } = useScrollMemory(loc, navType)
  useWorkoutWakeLock(S)
  // A running workout has the whole screen (v1.3.11): no tab bar, and the rest bar docks to the
  // bottom edge in its place. Its header's ⌄ goes back to the app, where the bar above the tabs
  // (components/WorkoutBar.tsx) brings it back. Finishing stays in the workout's own header and list, not in a bottom button
  // (owner, 2026-10-14: the bottom Complete / Finish button of #563 is gone again).
  // The guided round of measurements has it too: a phone on the table, and big text.
  const wholeScreen = (loc.pathname === '/workout' && !!S.active) || loc.pathname === '/measurements/round'
  useEffect(() => {
    document.body.classList.toggle('no-tabbar', wholeScreen)
    return () => document.body.classList.remove('no-tabbar')
  }, [wholeScreen])
  // The chat owns the bottom of the screen as well: its composer sits where the tabs would be.
  // The first-launch card has no tabs either: they changed the route behind it.
  const noTabs = wholeScreen || needsMobileOnboarding || permSteps

  const authed = user || isGuest
  // The boot screen in index.html covers the start; it goes once there is something to show.
  useEffect(() => {
    if (ready || authed) hideBoot()
  }, [ready, authed])
  if (!ready && !authed)
    return (
      <div id="app">
        <div style={{ paddingTop: '44vh', display: 'flex', justifyContent: 'center' }}>
          <BrandMark height={28} />
        </div>
      </div>
    )

  const view = (l: Location) =>
    !authed ? (
      <Login />
    ) : needsMobileOnboarding ? (
      <MobileOnboarding />
    ) : permSteps ? (
      <PermissionSteps />
    ) : (
      <Routes location={l}>
        <Route path="/home" element={<Home />} />
        {isOn(S, 'checkin') && <Route path="/checkin" element={<CheckIn />} />}
        <Route path="/plan" element={<Plan />} />
        <Route path="/plan/r/:id" element={<RoutineEdit />} />
        <Route path="/plan/programmes" element={<Programmes />} />
        <Route path="/plan/prog/:id" element={<ProgrammeEdit />} />
        <Route path="/workout" element={<Workout />} />
        <Route path="/food" element={<Food />} />
        <Route path="/food/foods" element={<Foods />} />
        <Route path="/food/add" element={<FoodAdd />} />
        <Route path="/food/foods/:id" element={<OwnFood />} />
        <Route path="/food/details/:id" element={<FoodDetails />} />
        <Route path="/food/recipes/:id" element={<RecipeEdit />} />
        <Route path="/food/entry/:id" element={<EntryRecipe />} />
        <Route path="/food/meals/:id" element={<SavedMealEdit />} />
        <Route path="/food/targets" element={<FoodTargets />} />
        <Route path="/food/targets/setup" element={<FoodSetup />} />
        <Route path="/food/checkin" element={<FoodCheckIn />} />
        <Route path="/food/supplements" element={<Supplements />} />
        <Route path="/food/supplements/:id" element={<SupplementEdit />} />
        <Route path="/food/barcode" element={<FoodBarcode />} />
        <Route path="/food/barcode/:code" element={<FoodBarcode />} />
        <Route path="/food/nutrients" element={<FoodNutrients />} />
        <Route path="/food/nutrients/:code" element={<FoodSources />} />
        <Route path="/food/how" element={<FoodHow />} />
        <Route path="/food/shopping" element={<FoodShopping />} />
        <Route path="/food/plan" element={<FoodMealPlan />} />
        <Route path="/stats" element={<Stats />} />
        <Route path="/stats/food-weight" element={<FoodWeight />} />
        <Route path="/stats/scale" element={<ScaleStats />} />
        <Route path="/stats/heart" element={<HeartRate />} />
        <Route path="/stats/heart/:day" element={<HeartDay />} />
        <Route path="/history" element={<History />} />
        <Route path="/library" element={<LibraryRoute />} />
        <Route path="/muscles" element={<Muscles />} />
        <Route path="/structural-balance" element={<StructuralBalance />} />
        <Route path="/tools" element={<Tools />} />
        <Route path="/journal" element={<Journal />} />
        {isOn(S, 'body') && <Route path="/measurements" element={<Measurements />} />}
        {isOn(S, 'body') && <Route path="/measurements/round" element={<MeasureRound />} />}
        {/* The MCP connector's consent screen (services/api/grants.ts): an assistant sent the browser here. */}
        <Route path="/connect/:id" element={<Connect />} />
        {/* Use your subscription: ForkLift as a connector in Claude, ChatGPT or Gemini (sub-connect-146). */}
        <Route path="/assistants" element={<Assistants />} />
        <Route path="/settings" element={<SettingsRoute />} />
        <Route path="/settings/:page" element={<SettingsRoute />} />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    )
  const showPreview = !!preview && preview !== loc.pathname && authed && !needsMobileOnboarding && !permSteps

  return (
    <>
      {/* One page per route, keyed on it: a view that throws is contained, and switching tabs
          re-mounts the boundary, so the tab bar is always a way out. While an edge swipe back
          is under way the page it goes back to sits underneath (Page `under`), and as the swipe
          lands it simply stays: same key, same parent, so React keeps it instead of mounting
          the route again. */}
      <div id="app">
        <Page
          key={pageKey(loc.pathname)}
          loc={loc}
          render={view}
          motion={pageMotion(pathRef.current, loc.pathname, navType)}
        />
        {showPreview && (
          <Page
            key={pageKey(preview)}
            loc={previewLoc(preview)}
            render={view}
            under
            scrollY={scrollPositions.get(preview) || 0}
          />
        )}
      </div>
      {/* Outside #app: the view's fade-in animates a transform, and a fixed element inside it
          would ride along with the page for the length of it. Decides for itself when to show —
          including on the sign-in screen, when the server has just ended the session. */}
      <SyncBanner />
      {/* The phone's supplement and meal reminders, kept in step with the food data (nothing shown). */}
      {MOBILE && <FoodReminderSync />}
      <TabChrome noTabs={noTabs} authed={!!authed} pathname={loc.pathname} />
      <RestTimer />
      {/* A circuit's clock, the whole screen (lib/circuit.ts): opened from its card in the workout. */}
      <CircuitPlayer />
      <Modals />
      <Toast />
      <TimerFlash />
      {/* A weigh-in on the Bluetooth scale: only with its switch on (Settings → Your scale). */}
      {MOBILE && <ScaleCard />}
      {!MOBILE && <NoRoom />}
    </>
  )
}

// Food's three tabs are one page: from one to the next only what is under them changes, as on Lift.
const pageKey = (pathname: string): string => (isFoodTab(pathname) ? FOOD_TABS.diary : pathname)

// The location the page underneath renders with: the entry it will be, when history knows it.
const previewLoc = (pathname: string): Location => ({
  pathname,
  search: '',
  hash: '',
  state: null,
  key: keyBefore(pathname) || 'back-preview'
})

/* One route's page. `under`: the page an edge swipe back is about to return to, drawn beneath
   the current one (index.css .page.under): fixed, at the scroll position it was left at, inert
   and hidden from assistive tech, so nothing in it can be tapped, focused or read out while it
   only shows. When the swipe lands it becomes the page in place (same element, same state, no
   second mount, no fade): the styles the gesture painted on it go, and App puts the window back
   at that scroll position in the same frame. */
function Page({
  loc,
  render,
  under = false,
  scrollY = 0,
  motion = 'fade'
}: {
  loc: Location
  render: (l: Location) => ReactNode
  under?: boolean
  scrollY?: number
  motion?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const wasUnder = useRef(under)
  const arrival = useRef(motion)
  const promoted = wasUnder.current && !under
  useLayoutEffect(() => {
    if (under || !wasUnder.current) return
    const el = ref.current
    if (el) {
      el.style.transform = ''
      el.style.transition = ''
      el.style.visibility = ''
    }
  }, [under])
  return (
    <div
      ref={ref}
      className={
        'page' +
        (under
          ? ' under'
          : wasUnder.current
            ? ''
            : arrival.current === 'push'
              ? ' vpush'
              : arrival.current === 'pop'
                ? ' vpop'
                : ' vfade')
      }
      data-path={loc.pathname}
      data-promoted={promoted ? '' : undefined}
      aria-hidden={under || undefined}
      inert={under || undefined}
    >
      <div className="page-in" style={under && scrollY ? { transform: `translateY(${-scrollY}px)` } : undefined}>
        <ErrorBoundary key={loc.pathname}>{render(loc)}</ErrorBoundary>
      </div>
    </div>
  )
}

export default function App() {
  const boot = useStore(s => s.boot)
  const ready = useStore(s => s.ready)
  useEffect(() => {
    boot()
  }, [boot])
  useEffect(() => {
    prefetchViews()
  }, [])
  // Android system back — sheet, then page, then Home, then press-again-to-exit (see lib/back.ts)
  useEffect(() => {
    let stop: (() => void) | null = null,
      gone = false
    void initBackButton().then(fn => {
      if (gone) fn()
      else stop = fn
    })
    return () => {
      gone = true
      stop?.()
    }
  }, [])
  // iOS: swipe from the left edge for the page's own back button (lib/edge-swipe-back.ts)
  useEffect(() => installEdgeSwipeBack(), [])
  // Phone app: a tap on the workout's notification is carried out on any screen (lib/live-activity.ts).
  useEffect(() => bindAwayActions(awayActions), [])
  // Settings → Workout → Forgotten workouts (lib/forgotten-phone.ts): "Still training?" after a
  // quiet spell, and the finish nobody answered.
  useEffect(() => {
    if (!ready) return
    return startForgotten({
      useStore,
      useUI,
      finish: opts => finishWorkoutNow(opts),
      openPrompt: openForgottenPrompt(useUI),
      takeTaps: () => takeWaitingTaps(useStore.getState)
    })
  }, [ready])
  // Phone app: the Home Screen widgets (lib/widgets.ts) and the running workout's notification
  // (lib/live-activity.ts). Nothing at all on the web.
  useEffect(() => {
    if (!MOBILE) return
    const stops: (() => void)[] = [],
      gone = { v: false }
    const keep = (fn: () => void) => {
      if (gone.v) fn()
      else stops.push(fn)
    }
    startWidgetSync({ useStore })
      .then(keep)
      .catch(() => {})
    // Sets logged from the widget while the app was away (lib/widget-logger.ts).
    startWidgetActions({ useStore })
      .then(keep)
      .catch(() => {})
    startLiveActivitySync({ useStore, useUI, useCircuit })
      .then(keep)
      .catch(() => {})
    return () => {
      gone.v = true
      stops.forEach(fn => fn())
    }
  }, [])
  // Phone app: a tap on a widget opens the screen it is about (lib/widget-links.ts).
  useEffect(() => {
    if (!MOBILE) return
    let stop: (() => void) | null = null,
      gone = false
    startWidgetLinks({
      getS: () => useStore.getState().S,
      nav,
      navToWorkout,
      startFlow: startFromWidget,
      bwSheet,
      todayIds: todayRoutineIds,
      finishSheet: requestLiveFinish
    })
      .then(fn => {
        if (gone) fn()
        else stop = fn
      })
      .catch(() => {})
    return () => {
      gone = true
      stop?.()
    }
  }, [])
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  )
}
