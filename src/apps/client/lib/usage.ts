// Which screens and buttons are used, counted by day (docs/USAGE_STATS.md), so whoever works on the app
// knows what matters and what could go. Only when the owner's server asks for it (USAGE_STATS), and
// only to that server.
//
// Nothing of the person's goes in: a screen is its route without ids, and a button is named only
// when the first thing it says is the app's own words (core/i18n.ts isAppText), never by a food, a
// routine or an exercise. What was picked from a choice (a chip, an option) is not named either.
import * as z from 'zod/mini'
import { isAppText } from '@forklift/core/i18n'
import { today } from '@forklift/core/time'
import type { ApiError } from './api.ts'
import { MOBILE } from './mobile.ts'
import { readStored } from './stored.ts'
import { TAPPABLE } from './trail.ts'
import { trpcClient } from './trpc.ts'

const KEY = 'forklift_usage'
/** More than months without a connection could fill; past it only what is there already goes up. */
const MAX_KEYS = 2000
const MAX_SENT = 500
const saved = z.object({ on: z.boolean(), counts: z.record(z.string(), z.number()) })

/** Whether the server counts: what it last said, so a start without a connection counts too. */
let on = false
/** How often, by JSON of [day, screen, name]. */
let counts = new Map<string, number>()
let screen = ''
let sending = false

function save(): void {
  try {
    if (on) localStorage.setItem(KEY, JSON.stringify({ on, counts: Object.fromEntries(counts) }))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage full or blocked: in memory only */
  }
}
function add(key: string, n: number): void {
  if (counts.has(key) || counts.size < MAX_KEYS) counts.set(key, (counts.get(key) ?? 0) + n)
}
const count = (name: string): void => {
  if (on && screen) add(JSON.stringify([today(), screen, name]), 1)
}

// What follows these in an address is an id, or a barcode.
const WITH_ID =
  /^(\/(?:plan\/(?:r|prog)|connect|stats\/heart|food\/(?:foods|details|recipes|entry|meals|supplements|barcode|nutrients)))\/(?!new$)[^/]+/
/** A screen's route as App.tsx has it: ids are `:id`. */
export const screenOf = (pathname: string): string =>
  pathname
    .replace(WITH_ID, '$1/:id')
    .split('/')
    .map(p => (p === '' || p === ':id' || /^[a-z][a-z-]{0,30}$/.test(p) ? p : ':id'))
    .join('/')
    .slice(0, 80)

/** The first words an element shows or is read out as. */
function firstWords(el: Element): string {
  const label = el.getAttribute('aria-label')?.trim()
  if (label) return label
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const text = n.nodeValue?.trim()
    if (text) return text
  }
  return ''
}
/** What a tap is counted as: the button's name, or in brackets what kind of thing it is. */
export function buttonName(target: Element | null): string | null {
  const el = target?.closest(TAPPABLE)
  if (!el) return null
  // A tap on a label comes again as one on its field.
  if (el instanceof HTMLLabelElement && el.control) return null
  const choice = el.matches('.chip,option,[role=option]')
  const words = choice ? '' : firstWords(el) || firstWords(el.closest('label') ?? el)
  if (words.length > 1 && words.length <= 80 && isAppText(words)) return words
  const cls = /^[\w-]+/.exec(el.getAttribute('class') ?? '')?.[0]
  return `(${el.getAttribute('role') ?? el.tagName.toLowerCase()}${cls ? '.' + cls : ''})`.slice(0, 90)
}

/** A screen was opened. */
export function countScreen(pathname: string): void {
  screen = screenOf(pathname)
  count('')
}

/** Sends what was counted. What does not arrive is kept and goes the next time. */
async function send(): Promise<void> {
  if (!on || sending || !counts.size) return
  sending = true
  const batch = [...counts].slice(0, MAX_SENT)
  for (const [key] of batch) counts.delete(key)
  try {
    await trpcClient.usage.add.mutate({
      client: MOBILE ? 'app' : 'web',
      counts: batch.map(([key, n]) => {
        const [day, where, name] = JSON.parse(key) as [string, string, string]
        return { day, screen: where, name, count: n }
      })
    })
  } catch (e) {
    // Refused as it is: it would be the next time too.
    if ((e as ApiError).status !== 400) for (const [key, n] of batch) add(key, n)
  } finally {
    sending = false
    save()
  }
}

interface Source {
  getState(): { config: { signed_in?: boolean; usage_stats?: unknown } | null }
  subscribe(fn: () => void): unknown
}
/** Starts counting, in start.tsx. Nothing is counted before the server has said it wants to. */
export function startUsage(store: Source): void {
  const kept = readStored(saved, KEY)
  on = kept?.on ?? false
  counts = new Map(Object.entries(kept?.counts ?? {}))

  let heard: unknown = null
  const hear = () => {
    const { config } = store.getState()
    // Only a signed-in answer says it either way.
    if (config === heard || !config?.signed_in) return
    heard = config
    on = config.usage_stats === true
    if (!on) counts.clear()
    save()
    void send()
  }
  store.subscribe(hear)
  hear()

  document.addEventListener(
    'click',
    e => {
      const name = buttonName(e.target instanceof Element ? e.target : null)
      if (name) count(name)
    },
    true
  )
  // Sent when the app comes back: a request made while it goes away may not survive.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save()
    else void send()
  })
  window.addEventListener('pagehide', save)
}
