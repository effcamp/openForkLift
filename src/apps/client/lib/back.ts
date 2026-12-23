// Android system back (the gesture and the hardware/nav button are the same event).
//
// Capacitor's BridgeActivity does not handle back at all — without a JS listener the
// activity simply finishes, so a back swipe quit the app from anywhere, whatever the
// WebView history said. That made the sheet history entries from #63 dead weight in the
// packaged app: they only ever worked in a browser tab, where the browser walks history
// itself.
//
// Once a `backButton` listener exists, the plugin stops falling through to finish() —
// back can then ONLY leave the app through App.exitApp(), which is why the last step is
// an explicit press-again-to-exit rather than a silent no-op. Home is the only place that
// step happens: from anywhere else, back ends up on Home first.
import { isFoodTab } from './food-tabs.ts'
import { MOBILE } from './mobile.ts'
import { nav } from './nav.ts'
import { leave } from './unsaved.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'

export type BackAction = 'ignore' | 'sheet' | 'history' | 'home' | 'exit' | 'arm-exit'
/** The sheet on top, as much of it as back reads. */
interface TopSheet {
  id: string
  locked?: boolean
}
interface BackLocation {
  pathname?: string
  key?: unknown
  idx?: number
}
interface BackDeps {
  getSheets: () => readonly TopSheet[]
  getLocation?: () => BackLocation
  closeSheet: (id: string) => void
  toast: (msg: string) => void
  goBack: () => void
  goHome: () => void
  exit: () => void
  now?: () => number
}

// How long a first back press stays armed as "press again to exit" (the toast shows 2.2s).
export const EXIT_WINDOW = 2000

// What a back press means, given what is on screen. Pure, so the table below is testable.
export function decideBack({
  top,
  pathname,
  canGoBack,
  exitArmed
}: {
  top: TopSheet | undefined
  pathname: string | undefined
  canGoBack: boolean
  exitArmed: boolean
}): BackAction {
  if (top) return top.locked ? 'ignore' : 'sheet' // a locked sheet swallows back on purpose
  if (!/^\/(home\/?)?$/i.test(String(pathname))) {
    // Another tab goes to Home, without replaying older tabs or abandoned detail pages. So does a
    // page with nothing before it (the app was opened on it).
    const atTab = /^\/(plan|stats|library)\/?$/i.test(String(pathname)) || isFoodTab(String(pathname))
    return canGoBack && !atTab ? 'history' : 'home'
  }
  return exitArmed ? 'exit' : 'arm-exit'
}

export function makeBackHandler({
  getSheets,
  getLocation = () => ({}),
  closeSheet,
  toast,
  goBack,
  goHome,
  exit,
  now = Date.now
}: BackDeps): (ev?: { canGoBack?: boolean }) => BackAction {
  let armedAt = -Infinity,
    armedKey: unknown
  return (ev = {}) => {
    const sheets = getSheets()
    const { pathname, key, idx } = getLocation()
    const action = decideBack({
      top: sheets[sheets.length - 1],
      pathname,
      // The WebView's own answer can be false on a page the app pushed (Android 16: Settings →
      // Data & backup offered to exit). The router's position counts too: past its first entry,
      // there is an app page to go back to.
      canGoBack: !!ev.canGoBack || (idx ?? 0) > 0,
      // A tab switch, even away and back, cancels the warning from the previous entry.
      exitArmed: key === armedKey && now() - armedAt < EXIT_WINDOW
    })
    if (action !== 'arm-exit') armedAt = -Infinity
    const top = sheets[sheets.length - 1]
    if (action === 'sheet' && top) closeSheet(top.id)
    else if (action === 'history') goBack()
    else if (action === 'home') goHome()
    else if (action === 'arm-exit') {
      armedAt = now()
      armedKey = key
      toast(t('Press back again to exit'))
    } else if (action === 'exit') exit()
    return action
  }
}

// A full-screen layer that is not a sheet (the circuit player, components/CircuitPlayer.tsx) takes a
// back press while it is up and no sheet sits on it: `fn` closes it and answers true.
let overlayBack: (() => unknown) | null = null
export function setOverlayBack(fn: unknown): void {
  overlayBack = typeof fn === 'function' ? (fn as () => unknown) : null
}
export function overlayTakesBack(): boolean {
  if (!overlayBack || useUI.getState().sheets.length) return false
  try {
    return overlayBack() === true
  } catch {
    return false
  }
}

// Registers the listener for the native shell. No-op in web builds, where the browser
// (or the PWA shell) walks history on its own and there is no plugin to talk to.
export async function initBackButton(): Promise<() => void> {
  if (!MOBILE) return () => {}
  try {
    const { App } = await import('@capacitor/app')
    const handler = makeBackHandler({
      getSheets: () => useUI.getState().sheets,
      getLocation: () => {
        // react-router's own entry: its key, and its place in its own history
        const st = window.history.state as { key?: unknown; idx?: number } | null
        return {
          pathname: window.location.hash.slice(1).split('?')[0] || '/',
          key: st?.key ?? window.location.hash,
          idx: st?.idx ?? 0
        }
      },
      closeSheet: id => useUI.getState().closeSheet(id),
      toast: msg => useUI.getState().toast(msg),
      goBack: () => leave(() => window.history.back(), true),
      goHome: () => leave(() => nav('/home', { replace: true })), // as the tab bar switches tabs
      exit: () => void App.exitApp()
    })
    const sub = await App.addListener('backButton', ev => (overlayTakesBack() ? 'overlay' : handler(ev)))
    return () => void sub.remove()
  } catch {
    return () => {} // no plugin (older install): leave back to the default behaviour
  }
}
