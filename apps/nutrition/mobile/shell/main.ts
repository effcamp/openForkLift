// The app's own first screen (capacitor://localhost on the iPhone, https://localhost on Android): the
// server picker on the first start, afterwards a short hop to the saved server; offline.html (Capacitor's
// errorPath) when that server does not load. Talks to the native side through window.Capacitor, like the
// server's pages do.
import { classifyHealth, hostOf, isOpenNutritionManifest, messages, normalizeServerUrl, pickLocale, type MessageKey, type Probe } from './server'

type Bridge = { nativePromise?: (plugin: string, method: string, options?: object) => Promise<unknown> }
const cap = (window as unknown as { Capacitor?: Bridge }).Capacitor
const t = messages(pickLocale(navigator.languages?.length ? navigator.languages : [navigator.language]))
// the project site (the repository is private for now)
const SELF_HOST_URL = 'https://opennutrition.duarte-santos.ch'

async function native<T>(plugin: string, method: string, options: object = {}): Promise<T> {
  if (!cap?.nativePromise) throw new Error('not in the app')
  // Plain data comes back from nativePromise, never a plugin proxy, so awaiting it is safe.
  return (await cap.nativePromise(plugin, method, options)) as T
}

async function savedServer(): Promise<string | null> {
  try {
    return (await native<{ url?: string }>('OnServer', 'get')).url ?? null
  } catch {
    // in a desktop browser (trying the shell out): remembered for this tab only
    return sessionStorage.getItem('on.server')
  }
}

/** Does this app carry the on-phone version, and is it the one in use? (Android; never in a browser) */
async function localState(): Promise<{ can: boolean; on: boolean }> {
  try {
    const r = await native<{ canLocal?: boolean; local?: boolean }>('OnServer', 'get')
    return { can: !!r.canLocal, on: !!r.local }
  } catch {
    return { can: false, on: false }
  }
}

async function saveServer(url: string) {
  try {
    await native('OnServer', 'set', { url })
  } catch {
    sessionStorage.setItem('on.server', url)
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('timeout')), ms)
    p.then((v) => { clearTimeout(id); resolve(v) }, (e) => { clearTimeout(id); reject(e) })
  })
}

/** GET as JSON. In the app through CapacitorHttp (native, so the server needs no CORS for the shell). */
async function getJson(url: string): Promise<{ status: number; data: unknown }> {
  if (cap?.nativePromise) {
    const r = await withTimeout(native<{ status: number; data: unknown }>('CapacitorHttp', 'request', { url, method: 'GET', headers: { Accept: 'application/json' }, connectTimeout: 8000, readTimeout: 8000 }), 10000)
    let data = r.data
    if (typeof data === 'string') {
      try { data = JSON.parse(data) } catch { /* not JSON: classifyHealth calls it "other" */ }
    }
    return { status: r.status, data }
  }
  const res = await withTimeout(fetch(url, { headers: { Accept: 'application/json' } }), 10000)
  return { status: res.status, data: await res.json().catch(() => null) }
}

async function probe(origin: string): Promise<Probe> {
  try {
    const h = await getJson(origin + '/api/v1/health')
    const kind = classifyHealth(h.status, h.data)
    if (kind !== 'legacy') return kind
    const m = await getJson(origin + '/manifest.webmanifest')
    return isOpenNutritionManifest(m.data) ? 'ok' : 'other'
  } catch {
    return 'unreachable'
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

// 'opening' is the boot screen (src/lib/bootScreen.ts), up from the first paint: the kiwi builds
// itself while the app hops to the server, whose pages show the same picture until they can draw
function show(view: 'picker' | 'opening' | 'offline') {
  for (const v of ['picker', 'offline']) $(v).hidden = v !== view
  $('boot').hidden = view !== 'opening'
}

function open(origin: string) {
  $('boot-text').textContent = t('opening', { host: hostOf(origin) })
  show('opening')
  location.replace(origin + '/')
}

function fill() {
  document.documentElement.lang = pickLocale(navigator.languages ?? [navigator.language])
  for (const el of document.querySelectorAll<HTMLElement>('[data-t]')) el.textContent = t(el.dataset.t as MessageKey)
  $<HTMLInputElement>('address').placeholder = t('placeholder')
  $<HTMLAnchorElement>('self-host').href = SELF_HOST_URL
}

async function start() {
  fill()
  const saved = await savedServer()
  const local = await localState()
  const offline = document.body.dataset.mode === 'offline'
  const change = new URLSearchParams(location.search).has('change')
  const input = $<HTMLInputElement>('address')
  const error = $('error')
  const button = $<HTMLButtonElement>('connect')
  // "Use on this phone only": no server, the app keeps everything itself. The app then starts
  // straight on its own pages (OnWebViewClient), and this screen only shows for "use another server".
  if (local.can) {
    $('local').hidden = false
    $<HTMLButtonElement>('use-local').onclick = async () => {
      await native('OnServer', 'set', { url: 'local' })
      $('boot-text').textContent = t('localOpening')
      show('opening')
      location.replace('/')
    }
  }

  // The phone runs on its own, and this screen came up anyway: the first page of a start can be
  // answered before the app's own page rules are in place (seen on real phones, on every start).
  // Ask for the start page once more; `local=1` marks the second try, so a build that really has
  // no start page ends on the picker and not in a loop.
  const query = new URLSearchParams(location.search)
  if (local.on && !change && !offline && !query.has('local')) {
    $('boot-text').textContent = t('localOpening')
    show('opening')
    return location.replace('/?local=1')
  }

  if (offline && saved) {
    $('offline-lead').textContent = t('offlineLead', { host: hostOf(saved) })
    show('offline')
    $('retry').onclick = () => open(saved)
    $('change').onclick = () => { showPicker(); input.focus() }
  } else if (saved && !change) {
    return open(saved)
  } else {
    showPicker()
  }

  // Which server the app uses now, and whether it answers: changing servers starts from here, and a
  // wrong or dead address is seen before anyone types a password into it.
  function showPicker() {
    show('picker')
    if (!saved && !local.on) return
    $('current').hidden = false
    $('address-label').textContent = t('otherLabel')
    const status = $('current-status')
    const go = $<HTMLButtonElement>('continue')
    if (local.on) {
      $('current-host').textContent = t('currentLocal')
      setStatus(status, 'ok', t('localNote'))
      go.textContent = t('continueLocal')
      go.onclick = () => { $('boot-text').textContent = t('localOpening'); show('opening'); location.replace('/') }
      return
    }
    const origin = saved as string
    $('current-host').textContent = hostOf(origin)
    go.textContent = t('continueTo', { host: hostOf(origin) })
    go.onclick = () => open(origin)
    setStatus(status, 'wait', t('checking'))
    void probe(origin).then((r) => {
      if (r === 'ok') setStatus(status, 'ok', t('st.ok'))
      else setStatus(status, 'bad', t(`err.${r}` as MessageKey, { host: hostOf(origin) }))
    })
  }

  // The address is tried while it is typed (once the typing pauses), so "Connect" only goes where an
  // openNutrition server really answers. Half-typed addresses say nothing.
  const live = $('live')
  let liveSeq = 0
  let liveTimer: ReturnType<typeof setTimeout> | undefined
  let lastOk: string | null = null
  input.oninput = () => {
    error.hidden = true
    clearTimeout(liveTimer)
    const seq = ++liveSeq
    const addr = normalizeServerUrl(input.value)
    if (!addr.ok) {
      live.hidden = true
      if (addr.reason === 'insecure' || addr.reason === 'credentials') setStatus(live, 'bad', t(`err.${addr.reason}` as MessageKey))
      return
    }
    live.hidden = true
    liveTimer = setTimeout(async () => {
      setStatus(live, 'wait', t('checking'))
      const r = await probe(addr.url)
      if (seq !== liveSeq) return
      lastOk = r === 'ok' ? addr.url : null
      if (r === 'ok') setStatus(live, 'ok', t('found', { host: hostOf(addr.url) }))
      else setStatus(live, 'bad', t(`err.${r}` as MessageKey, { host: hostOf(addr.url) }))
    }, 700)
  }

  $<HTMLFormElement>('form').onsubmit = async (e) => {
    e.preventDefault()
    error.hidden = true
    clearTimeout(liveTimer)
    const addr = normalizeServerUrl(input.value)
    if (!addr.ok) {
      live.hidden = true
      error.textContent = t(`err.${addr.reason}` as MessageKey)
      error.hidden = false
      return
    }
    let result: Probe = 'ok'
    if (lastOk !== addr.url) {
      liveSeq++
      live.hidden = true
      button.disabled = true
      button.textContent = t('checking')
      result = await probe(addr.url)
      button.disabled = false
      button.textContent = t('connect')
    }
    if (result !== 'ok') {
      error.textContent = t(`err.${result}` as MessageKey, { host: hostOf(addr.url) })
      error.hidden = false
      return
    }
    await saveServer(addr.url)
    open(addr.url)
  }
}

function setStatus(el: HTMLElement, kind: 'ok' | 'bad' | 'wait', text: string) {
  el.className = 'status ' + kind
  el.textContent = text
  el.hidden = false
}

void start()
