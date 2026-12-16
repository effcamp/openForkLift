// What happened in the app lately, a line each, for a problem report (lib/problem-report.ts,
// docs/PROBLEM_REPORTS.md): screens, taps, requests, errors, and the app going away and coming back.
//
// It is kept in localStorage as well, because the report that matters most is the one about the app
// being closed under the person: after the restart the lines from before it are still there.
//
// Nothing personal goes in. A tap is named only by the app's own words (core/i18n.ts isAppText),
// never by a food, a note or a number on the screen; a request is its path and status, without what
// was asked or answered; an error's text goes through scrub(). It leaves the device only in a report
// the person sends.
import * as z from 'zod/mini'
import { isAppText } from '@forklift/core/i18n'
import { parseAs } from './stored.ts'

const KEY = 'forklift_trail'
const MAX = 150
const MAX_LINE = 400
const SAVE_MS = 500

export interface TrailLine {
  at: number
  text: string
}
const saved = z.array(z.object({ at: z.number(), text: z.string() }))

let lines: TrailLine[] = []
let started = false
let saveTm: ReturnType<typeof setTimeout> | undefined

function save(): void {
  clearTimeout(saveTm)
  saveTm = undefined
  try {
    localStorage.setItem(KEY, JSON.stringify(lines))
  } catch {
    /* storage full or blocked: in memory only */
  }
}

/** Adds a line. `text` must hold nothing personal: what may, goes through scrub() first. */
export function note(text: string, at: number = Date.now()): void {
  const last = lines[lines.length - 1]
  const line = text.slice(0, MAX_LINE)
  // The same thing over and over (a heartbeat, a warning on every render) is one line, its time the last.
  if (last?.text === line) last.at = at
  else lines.push({ at, text: line })
  if (lines.length > MAX) lines = lines.slice(-MAX)
  if (started) saveTm ??= setTimeout(save, SAVE_MS)
}

/** The lines so far, oldest first. */
export const trail = (): readonly TrailLine[] => lines

/**
 * Text that may hold an address, a token or an e-mail, without them. Server addresses go whatever
 * they are, since a self-hosted one is private; the app's own files keep their names.
 */
export function scrub(text: string, own: string = globalThis.location?.origin ?? ''): string {
  let s = text
  if (own && own !== 'null') s = s.replaceAll(own + '/', '/')
  return (
    s
      .replace(/\b(https?|wss?):\/\/[^\s/"')]+/gi, '<server>')
      // how Android names a server it could not reach: without the https://
      .replace(/(connect to|resolve host:?) "?[^\s"]+"?/gi, '$1 <server>')
      // what follows ? in an address
      .replace(/(\/[^\s?"')]*)\?[^\s"')]*/g, '$1')
      .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi, '<email>')
      // JSON.parse quotes the start of what it could not read
      .replace(/"[^"]*"(\.\.\.)? is not valid JSON/g, '<text> is not valid JSON')
      // not a version, as in Chrome/143.0.0.0
      .replace(/(?<!Chrome\/)(?<![\d.])\d{1,3}(\.\d{1,3}){3}(?![\d.])/g, '<ip>')
      .replace(/\bBearer\s+\S+/gi, 'Bearer <token>')
      .replace(/[\w-]{24,}/g, m => (/\d/.test(m) ? '<id>' : m))
  )
}

/** A screen's path for a report: what is in the address stays, what was typed into it does not. */
export function cleanRoute(pathname: string, search = ''): string {
  const path = pathname
    .split('/')
    .map(p => (p.length >= 20 || /^\d{6,}$/.test(p) || p.includes('%') ? '<id>' : p))
    .join('/')
  // Only the names: ?q= is what was searched for.
  const keys = [...new Set(new URLSearchParams(search).keys())].filter(k => /^\w{1,20}$/.test(k))
  return path + (keys.length ? '?' + keys.join('&') : '')
}

/** An error, or whatever was thrown or logged, as a line: its message and the first of its stack. */
export function errorText(e: unknown): string {
  if (typeof e === 'string') return scrub(e)
  if (!(e instanceof Error)) {
    if (e === null || typeof e !== 'object') return typeof e
    // What a native plugin fails with: { message, code }
    const { message, code } = e as { message?: unknown; code?: unknown }
    const said = [code, message].filter(x => typeof x === 'string').join(' ')
    return said ? scrub(said) : 'an object'
  }
  const frames = (e.stack ?? '')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.startsWith('at '))
    .slice(0, 4)
  return scrub([`${e.name}: ${e.message}`, ...frames].join(' '))
}

export const TAPPABLE =
  'button,a,input,select,textarea,summary,label,[role=button],[role=tab],[role=switch],[role=option]'
/** What was tapped: its name when that is one of the app's own words, and what kind of thing it is. */
export function tapText(target: Element | null): string | null {
  const el = target?.closest(TAPPABLE)
  if (!el) return null
  const kind = el.getAttribute('role') ?? el.tagName.toLowerCase()
  const cls = /^[\w-]+/.exec(el.getAttribute('class') ?? '')?.[0]
  const names = [el.getAttribute('aria-label') ?? '']
  // A row holds a title, a subtitle and a value: the first of them the app wrote itself.
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(), i = 0; n && i < 12; n = walk.nextNode(), i++) names.push(n.nodeValue ?? '')
  const name = names.map(s => s.trim()).find(s => s.length > 1 && s.length <= 80 && isAppText(s))
  return `tap ${kind}${cls ? '.' + cls : ''}${name ? ` "${name}"` : ''}`
}

/** A request to the server that was answered, or failed: `status` null when nothing answered. */
export function noteRequest(method: string, path: string, status: number | null, ms: number): void {
  const where = path.split('?')[0] ?? ''
  // A tRPC path is the names of the calls, however many it batches.
  note(
    `${method} ${/^\/api\/trpc\/[\w.,]+$/.test(where) ? where : cleanRoute(where)} ${status ?? 'no answer'} ${Math.round(ms)} ms`
  )
}

/** Starts listening, first thing in start.tsx. Safe to call twice. */
export function startTrail(): void {
  if (started) return
  started = true
  let before: TrailLine[] = []
  try {
    before = parseAs(saved, localStorage.getItem(KEY)) ?? []
  } catch {
    /* storage blocked */
  }
  lines = [...before, ...lines].slice(-MAX)
  const nav = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined
  note(nav?.type === 'reload' ? '--- app reloaded ---' : '--- app started ---')

  document.addEventListener(
    'click',
    e => {
      const text = tapText(e.target instanceof Element ? e.target : null)
      if (text) note(text)
    },
    true
  )
  document.addEventListener('visibilitychange', () => {
    note(document.hidden ? 'app to the background' : 'app back on screen')
    // The process may not live to see the timer.
    if (document.hidden) save()
  })
  window.addEventListener('pagehide', save)
  window.addEventListener('online', () => note('online'))
  window.addEventListener('offline', () => note('offline'))
  window.addEventListener('error', e => note('error: ' + errorText(e.error ?? e.message)))
  window.addEventListener('unhandledrejection', e => note('unhandled: ' + errorText(e.reason)))
  for (const level of ['error', 'warn'] as const) {
    const log = console[level]
    console[level] = (...args: unknown[]) => {
      const text = args.slice(0, 4).map(errorText).join(' ')
      // A file that is not there yet, or a folder that is: Capacitor logs each as an error, on every start.
      if (!/OS-PLUG-FILE-00(08|10)/.test(text)) note(`console.${level}: ${text}`)
      log.apply(console, args)
    }
  }
}

/** For the tests. */
export function _resetTrail(): void {
  lines = []
  clearTimeout(saveTm)
  saveTm = undefined
}
