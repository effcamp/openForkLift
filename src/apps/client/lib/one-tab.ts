// One tab of a browser runs the app at a time (#502). All of them share what the browser keeps for it, and two that
// save and send beside each other undo what the other one did. The browser's own lock (Web Locks) says which one it
// is, and frees it when that tab is closed or crashes. An installed web app counts as a tab. main.ts asks here before it
// loads anything of the app, so the rest of the code knows nothing of other tabs, and the Android app never asks.
import { t } from '@forklift/core/i18n'

const LOCK = 'forklift-tab'
// The page before this one, in the same tab, may still be on its way out: a reload is no second tab.
const WAIT_MS = 500

/** Resolves once this tab is the one that runs the app. Until then it says that another one is, with "Use it here".
    Plain http has no locks: there every tab runs, as if it were the only one. */
export async function onlyTab(): Promise<void> {
  // Not there on plain http, whatever its type says.
  const locks = navigator.locks as LockManager | undefined
  if (!locks) return
  // Loaded ahead, while the address is typed: no lock is given out before the page is shown.
  if ((document as { prerendering?: boolean }).prerendering)
    await new Promise(shown => document.addEventListener('prerenderingchange', shown, { once: true }))
  return new Promise(resolve => {
    let ours = false
    const waiting = new AbortController()
    const ask = (how: LockOptions) =>
      locks
        .request(LOCK, how, () => {
          ours = true
          clearTimeout(tooLong)
          // Back from the browser's cache of pages left behind: a page in there has lost the lock.
          window.addEventListener('pageshow', e => {
            if (e.persisted) stop()
          })
          resolve()
          return new Promise(() => {}) // held for as long as the page lives
        })
        .catch(() => {
          if (ours) stop()
          else if (!waiting.signal.aborted) resolve() // no locks to be had here either
        })
    const tooLong = setTimeout(() => {
      waiting.abort()
      cover(() => void ask({ steal: true }))
    }, WAIT_MS)
    void ask({ signal: waiting.signal })
  })
}

/** Another tab runs the app now. Nothing is saved or sent from here any more, whatever still runs or gets its answer
    late: what was not sent yet is saved, and goes out from there. Starting over ends the rest of it, the timers too. */
function stop(): void {
  const nothing = () => {}
  Object.assign(Storage.prototype, { setItem: nothing, removeItem: nothing, clear: nothing })
  window.fetch = () => new Promise(nothing)
  XMLHttpRequest.prototype.send = nothing
  navigator.sendBeacon = () => false
  cover()
  location.reload()
}

// The boot screen (index.html), with this in place of the logo. While it counts as leaving, neither its watchdog nor
// lib/boot.ts touches it. After "Use it here" it stays until the app draws; pressed again, the page starts over.
function cover(useHere?: () => void): void {
  let boot = document.getElementById('boot')
  if (!boot) {
    boot = document.createElement('div')
    boot.id = 'boot'
    document.body.append(boot)
  }
  const screen = boot
  const box = document.createElement('div')
  const line = (text: string) => Object.assign(document.createElement('p'), { textContent: text })
  const title = line(t('ForkLift is open in another tab'))
  title.className = 'h'
  box.append(title, line(t('It runs in one tab at a time.')))
  if (useHere) {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: t('Use it here') })
    button.addEventListener('click', () => {
      delete screen.dataset.leaving
      useHere()
    })
    box.append(button)
  }
  screen.dataset.leaving = '1'
  screen.className = 'fail'
  screen.removeAttribute('aria-hidden')
  screen.setAttribute('role', 'alert')
  screen.replaceChildren(box)
}
