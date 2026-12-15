import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { Location } from 'react-router-dom'
import { DEMO } from './lib/demo.ts'
import { hideBoot } from './lib/boot.ts'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { useStore } from './store/useStore.ts'
import { useUI } from './store/useUI.ts'
import { bindUI } from './components/ui.tsx'
import { setWeightDecimals } from './lib/format.ts'
import { accentValue, applyAccent } from './lib/accent.ts'
import { setLang, useLang, baseLang, t } from './lib/i18n.ts'
import { effectiveLang } from './lib/default-lang.ts'
import { setPlayOnSilent, setVibrate, setAlarmBuzzer, setNativeBuzzer } from './lib/sound.ts'
import { setKnownBands } from './lib/bands.ts'
import { buzzAsAlarm } from './lib/rest-alert.ts'
import { setNav, notePath, keyBefore, navToWorkout, nav } from './lib/nav.ts'
import { startForgotten } from './lib/forgotten-phone.ts'
import { openForgottenPrompt } from './components/ForgottenPrompt.tsx'
import { setSystemAccent, setSystemBarsLight } from './lib/system-bars.ts'
import { applyProfileSteps, profileStep } from './lib/weight-step.ts'
import { stepPlaces } from './lib/progression.ts'
import { applyOrientation } from './lib/orientation.ts'
import { initBackButton } from './lib/back.ts'
import { installEdgeSwipeBack, BACK_PREVIEW_EVENT } from './lib/edge-swipe-back.ts'
import { pageMotion } from './lib/page-motion.ts'
import { startWidgetSync } from './lib/widgets.ts'
import { startWidgetActions } from './lib/widget-logger.ts'
import { startWidgetLinks } from './lib/widget-links.ts'
import { todayRoutineIds } from './lib/voice.ts'
import { startLiveActivitySync, requestLiveFinish } from './lib/live-activity.ts'
import { syncPrefs } from './lib/device-prefs-sync.ts'
import CircuitPlayer from './components/CircuitPlayer.tsx'
import { useCircuit, wireCircuit, restoreCircuit } from './store/useCircuit.ts'
import { useWakeLock, wantsWakeLock } from './lib/wakelock.ts'
import { useQuiet } from './lib/wakelock-quiet.ts'
import { installViewportGuard } from './lib/viewport-guard.ts'
import { installChipDrag } from './lib/hchips.ts'
import { syncPushSubscription } from './lib/push.ts'
import { MOBILE, nativePlatform } from './lib/mobile.ts'
import { isOn } from './lib/modules.ts'
import { exitWorkoutEdit, startFlow, bwSheet, finishWorkoutNow, confirmSheet } from './sheets.tsx'
import { BrandMark } from './components/BrandLogo.tsx'
import TabBar from './components/TabBar.tsx'
import { startOrPreview, startPickerSheet } from './components/StartSheets.tsx'
import ScrollTopButton from './components/ScrollTopButton.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'
import Modals from './components/Modals.tsx'
import Toast from './components/Toast.tsx'
import SyncBanner from './components/SyncBanner.tsx'
import RestTimer from './components/RestTimer.tsx'
import TimerFlash from './components/TimerFlash.tsx'
import Login from './views/Login.tsx'
import MobileOnboarding from './views/MobileOnboarding.tsx'
import PermissionSteps from './views/PermissionSteps.tsx'
import Home from './views/Home.tsx'
import Plan from './views/Plan.tsx'
import Workout from './views/Workout.tsx'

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
    return View ? (
      <View {...props} />
    ) : (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    )
  }
}
const Connect = lazyView(() => import('./views/Connect.tsx'))
const Measurements = lazyView(() => import('./views/Measurements.tsx'))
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
const Library = lazyView(() => import('./views/Library.tsx'))
const Muscles = lazyView(() => import('./views/Muscles.tsx'))
// The food diary (root docs/WAVE3.md step 3): nutrition's screens, moving over area by area.
const Food = lazyView(() => import('./views/Food.tsx'))
const FoodAdd = lazyView(() => import('./views/FoodAdd.tsx'))
const FoodLibrary = lazyView(() => import('./views/FoodLibrary.tsx'))
const OwnFood = lazyView(() => import('./views/OwnFood.tsx'))
const RecipeEdit = lazyView(() => import('./views/RecipeEdit.tsx'))
const FoodTargets = lazyView(() => import('./views/FoodTargets.tsx'))
const FoodSetup = lazyView(() => import('./views/FoodSetup.tsx'))
const FoodCheckIn = lazyView(() => import('./views/FoodCheckIn.tsx'))
const Supplements = lazyView(() => import('./views/Supplements.tsx'))
const SupplementEdit = lazyView(() => import('./views/SupplementEdit.tsx'))
const FoodBarcode = lazyView(() => import('./views/FoodBarcode.tsx'))
const FoodNutrients = lazyView(() => import('./views/FoodNutrients.tsx'))
const FoodSources = lazyView(() => import('./views/FoodSources.tsx'))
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

// theme === 'system' follows the OS/browser preference instead of a fixed choice.
const resolveTheme = (theme: string | undefined) =>
  theme === 'light' || theme === 'dark'
    ? theme
    : window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light'

function applyPrefs(theme: string | undefined, accent: string | null) {
  const de = document.documentElement
  const resolved = resolveTheme(theme)
  de.dataset.theme = resolved
  applyAccent(de, accent, resolved)
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = de.dataset.theme === 'light' ? '#f2f2f7' : '#000000'
  if (MOBILE) {
    setSystemBarsLight(de.dataset.theme === 'light')
    setSystemAccent(accent)
  }
}

function Shell() {
  const navigate = useNavigate()
  const loc = useLocation()
  const navType = useNavigationType()
  const { S, user, ready } = useStore()
  // iOS: whether timer sounds get past the ring/silent switch (Settings → Sounds). Page-level,
  // so it is applied here on load and on change rather than at each beep.
  useEffect(() => {
    setPlayOnSilent(!!S.soundOnSilent)
  }, [S.soundOnSilent])
  // The band names the set lines read (lib/bands.ts), in step before this render's set lines.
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
  // Android app: "Vibrate when the phone is on silent" sends the end-of-rest buzz through the
  // native side as an alarm (#375). buzzAsAlarm answers false off Android, so iOS buzzes as before.
  useEffect(() => {
    setAlarmBuzzer(MOBILE && S.vibrate !== false && S.vibrateOnSilent ? buzzAsAlarm : null)
  }, [S.vibrate, S.vibrateOnSilent])
  // iPhone app: the page cannot buzz (no navigator.vibrate), its native side can.
  useEffect(() => {
    if (MOBILE)
      nativePlatform().then(p => {
        if (p === 'ios') setNativeBuzzer(buzzAsAlarm)
      })
  }, [])
  // A circuit's clock that was running before a reload carries on from where it is now.
  useEffect(() => {
    if (!ready) return
    wireCircuit()
    restoreCircuit()
  }, [ready])
  const isGuest = useStore(s => s.isGuest())
  const needsMobileOnboarding = useStore(s => s.needsMobileOnboarding)
  const permSteps = useStore(s => s.permSteps)
  const langV = useLang() // re-renders the whole shell when the language (pack) changes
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
  }, [loc.pathname, loc.search, S.active?.editingWorkoutId, navigate])
  // A preset key, or the user's own colour as '#rrggbb' (lib/accent.ts), already checked.
  const accent = accentValue(S)
  useEffect(() => {
    applyPrefs(S.theme, accent)
  }, [S.theme, accent])
  // Settings → Icons: openGym's own or the emoji (components/Glyph.tsx, index.css .glyph).
  useEffect(() => {
    document.documentElement.dataset.icons = S.icons === 'emoji' ? 'emoji' : 'opengym'
  }, [S.icons])
  // 'system' needs to react live if the OS theme flips while the app is open, not just on
  // the next mount — a fixed 'dark'/'light' choice never re-fires this since matchMedia
  // isn't consulted for those.
  useEffect(() => {
    if (S.theme !== 'system' || !window.matchMedia) return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyPrefs(S.theme, accent)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [S.theme, accent])
  // A profile that never picked a language follows the instance default or the browser (#303) —
  // worked out here, on this device, and never written into the synced state (lib/default-lang.ts).
  const config = useStore(s => s.config)
  const lang = effectiveLang(S, config)
  useEffect(() => {
    setLang(lang, S.enParens?.[baseLang(lang)] ?? true, S.enOnly?.[baseLang(lang)] === true)
  }, [lang, S.enParens, S.enOnly])
  // Same shape as the language: a module-level display setting, pushed when it changes (#139).
  // The profile's weight step (Settings → Weight step, lib/weight-step.ts) stands in for each lift's
  // default step. Set while the shell renders, before the screens under it work out a step, and
  // cheap enough to repeat. A step that needs two places (0.25) shows weights with two as well, or
  // 52.25 would read 52.3.
  applyProfileSteps(S)
  const ownStep = profileStep(S)
  useEffect(() => {
    setWeightDecimals(ownStep && stepPlaces(ownStep) >= 2 ? 2 : S.wdec)
  }, [S.wdec, ownStep])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [langV, lang])
  // Forward navigation starts at the top; going back lands where you left off.
  // The position is recorded from scroll events rather than read at route
  // change, because by then a shorter page may already have clamped it.
  const pathRef = useRef<string | null>(null)
  // iOS leaves the page displaced after the keyboard goes away (see lib/viewport-guard.ts).
  useEffect(() => installViewportGuard(), [])
  // Click-drag a horizontal chip strip to scroll it sideways (lib/hchips.ts) — on a desktop
  // browser there's otherwise no way to reach the filters past the edge.
  useEffect(() => installChipDrag(), [])
  // Once per signed-in boot, hand the server this browser's push subscription again (see
  // lib/push.ts): a subscription the instance lost is back before the next reminder is due,
  // with nobody having to visit Settings. Web only — the APK has no service worker.
  useEffect(() => {
    if (MOBILE || !user || !ready) return
    syncPushSubscription().catch(() => {})
  }, [user?.id, ready])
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
    // (the superset card centring its row, views/Workout.tsx), and a smooth scroll cut off by a
    // scrollTo is simply gone.
    // Remembered as the top too. When the window is at the top already no scroll event comes, and
    // a back to this page would land where an earlier visit had left it.
    if (navType !== 'POP' || first) {
      window.scrollTo(0, 0)
      scrollPositions.set(loc.pathname, 0)
      return
    }
    // A POP that stays on the route we are on is not a back-navigation: it is the history
    // entry a sheet pushed (Modals.jsx, #63) being unwound as the sheet closes. Nothing new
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
  // bound to the workout, not to the route — checking Stats mid-session keeps the screen on
  // ...but not for ever: a workout left quiet for 15 min lets the screen lock (lib/wakelock-quiet.ts)
  const resting = useUI(u => !!(u.timer && !u.timer.ready && !u.timer.paused) || !!(u.work && !u.work.paused))
  // a circuit clock counts too: an interval step can run 60 min untouched, and our release is global
  const circuitOn = useCircuit(c => !!c.run && !c.run.ended && c.run.paused == null)
  const quiet = useQuiet(S.active, resting || circuitOn)
  useWakeLock(wantsWakeLock(S) && !quiet)
  // A running workout has the whole screen (v1.3.11): no tab bar, and the rest bar docks to the
  // bottom edge in its place. Its header's ⌄ goes back to the app, where the tab bar's Resume
  // brings it back. Finishing stays in the workout's own header and list, not in a bottom button
  // (owner, 2026-10-14: the bottom Complete / Finish button of #563 is gone again).
  const inWorkout = loc.pathname === '/workout' && !!S.active
  useEffect(() => {
    document.body.classList.toggle('no-tabbar', inWorkout)
    return () => document.body.classList.remove('no-tabbar')
  }, [inWorkout])
  // The chat owns the bottom of the screen as well: its composer sits where the tabs would be.
  // The first-launch card has no tabs either: they changed the route behind it.
  const noTabs = inWorkout || needsMobileOnboarding || permSteps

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
        <Route path="/food/add" element={<FoodAdd />} />
        <Route path="/food/library" element={<FoodLibrary />} />
        <Route path="/food/foods/:id" element={<OwnFood />} />
        <Route path="/food/recipes/:id" element={<RecipeEdit />} />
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
        <Route path="/history" element={<History />} />
        <Route path="/library" element={<Library />} />
        <Route path="/muscles" element={<Muscles />} />
        <Route path="/structural-balance" element={<StructuralBalance />} />
        <Route path="/tools" element={<Tools />} />
        <Route path="/journal" element={<Journal />} />
        {isOn(S, 'body') && <Route path="/measurements" element={<Measurements />} />}
        {/* The MCP connector's consent screen (api/oauth.js): an assistant sent the browser here. */}
        <Route path="/connect/:id" element={<Connect />} />
        {/* Use your subscription: openGym as a connector in Claude, ChatGPT or Gemini (sub-connect-146). */}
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
        <Page key={loc.pathname} loc={loc} render={view} motion={pageMotion(pathRef.current, loc.pathname, navType)} />
        {showPreview && (
          <Page
            key={preview}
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
      {!noTabs && <TabBar onStart={startOrPreview} onPick={startPickerSheet} />}
      {!noTabs && authed && <ScrollTopButton off={loc.pathname === '/workout'} path={loc.pathname} />}
      <RestTimer />
      {/* A circuit's clock, the whole screen (lib/circuit.ts): opened from its card in the workout. */}
      <CircuitPlayer />
      <Modals />
      <Toast />
      <TimerFlash />
    </>
  )
}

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
        <ErrorBoundary>{render(loc)}</ErrorBoundary>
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
  // Android system back — sheet, then page, then press-again-to-exit (see lib/back.ts)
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
  // Settings → Workout → Forgotten workouts (lib/forgotten-phone.ts): "Still training?" after a
  // quiet spell, "Looks like you left the gym" from the gym reminder, and the finish nobody answered.
  useEffect(() => {
    if (!ready) return
    return startForgotten({
      useStore,
      useUI,
      finish: opts => finishWorkoutNow(opts),
      // Discard from the card asks once more, as the workout screen's Discard does.
      discard: () =>
        confirmSheet({
          title: t('Discard workout?'),
          message: t('The sets you logged in this session will be lost.'),
          confirmText: t('Discard'),
          danger: true,
          onConfirm: () => {
            useStore.getState().update(s => {
              s.active = null
            })
            useUI.getState().stopRest()
            useUI.getState().stopWork()
            nav('/home')
          }
        }),
      openPrompt: openForgottenPrompt(useUI)
    })
  }, [ready])
  // Phone app: the Home Screen and Lock Screen widgets (lib/widgets.ts, iPhone and Android) and
  // the workout's Live Activity (lib/live-activity.ts, iPhone). Nothing at all on the web.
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
      startFlow,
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
