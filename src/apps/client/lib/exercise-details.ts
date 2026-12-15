// An exercise's steps and description. Those of 5,000+ exercises are too big to sit in the bundle
// every screen loads, so they come in their own chunks the first time an exercise's details are
// shown. Until they land the readers return nothing, and useExerciseDetails re-renders whoever asked.
import { useSyncExternalStore } from 'react'
import type { NamedExercise } from '@forklift/core/i18n'
import { storedTexts } from './catalogue-store.ts'

/** A chunk: exercise id to its steps, or to its description. */
type Pack<V> = Partial<Record<string, V>>
let steps: Pack<string[]> | null = null
let descs: Pack<string> | null = null
let asked = false
let version = 0
const subs = new Set<() => void>()

// A load that failed: the next reader to ask after a pause tries again, and so does the browser
// coming back online. Not at once: every render asks, and offline every try fails at once.
const RETRY_MS = 20000
let retryTimer: ReturnType<typeof setTimeout> | undefined
const again = (): void => {
  clearRetry()
  asked = false
}
const onOnline = (): void => {
  again()
  ask()
}
function clearRetry(): void {
  clearTimeout(retryTimer)
  window.removeEventListener('online', onOnline)
}

const orNull = <T>(load: Promise<{ default: T }>): Promise<T | null> =>
  load.then(
    m => m.default,
    () => null
  )
async function load(): Promise<void> {
  // A catalogue downloaded from the server (lib/catalogue-store.ts) brought its own; the built-in
  // copy's come in chunks of their own.
  const stored = await storedTexts()
  const [newSteps, newDescs] = stored
    ? [stored.steps, stored.descriptions]
    : await Promise.all([
        orNull<Pack<string[]>>(import('@forklift/exercise-catalogue/texts/steps')),
        orNull<Pack<string>>(import('@forklift/exercise-catalogue/texts/descriptions'))
      ])
  // One that did not come stays missing, not empty: an empty one would show no steps until a reload.
  steps = newSteps ?? steps
  descs = newDescs ?? descs
  clearRetry()
  if (!steps || !descs) {
    retryTimer = setTimeout(again, RETRY_MS)
    window.addEventListener('online', onOnline)
  }
  version++
  subs.forEach(f => f())
}
function ask(): void {
  if (asked) return
  asked = true
  void load()
}

/** The steps of an exercise. A custom exercise or an older plan file carries its own (`st`). */
export const instrFor = (ex: NamedExercise): string[] => {
  if (!steps) ask()
  return steps?.[ex.id ?? ''] ?? ex.st ?? []
}

/** A sentence or two on what the exercise is. Empty for one nobody has described, and for custom ones. */
export const descFor = (ex: NamedExercise | null | undefined): string => {
  if (!ex) return ''
  if (!descs) ask()
  return descs?.[ex.id ?? ''] || ex.desc || ''
}

const subscribe = (fn: () => void): (() => void) => {
  subs.add(fn)
  return () => subs.delete(fn)
}
/** Re-renders the component once the steps and descriptions it asked for have loaded. */
export const useExerciseDetails = (): number => useSyncExternalStore(subscribe, () => version)
