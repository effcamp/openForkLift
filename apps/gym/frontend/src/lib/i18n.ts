// Browser-only shell of the i18n module. The runtime-agnostic state and readers live
// in i18n-core.js (plain Node-loadable); this file adds the two pieces that genuinely need
// the browser: `setLang` (which lazy-loads locale packs via import.meta.glob) and the React
// subscription hook `useLang`.

import { useSyncExternalStore } from 'react'
import {
  LANGS,
  INSTR_LANGS,
  EXERCISE_NAME_LANGS,
  DATE_LOCALES,
  DERIVED_LOCALES,
  RTL_LANGS,
  getLang,
  dateLocale,
  t,
  tn,
  instrFor,
  exerciseNameFor,
  exerciseNameSearchText,
  getVersion,
  baseLang,
  derivePack,
  _setLangState,
  exerciseNameClass,
  exerciseOwnName,
  exerciseOwnNameClass,
  exerciseAsTypedClass,
  descFor,
  instrTranslated,
  _setDetailsLoader,
  _setDetails,
  _detailsFailed,
  type Dict,
  type Pack
} from './i18n-core.ts'

export {
  LANGS,
  INSTR_LANGS,
  EXERCISE_NAME_LANGS,
  DATE_LOCALES,
  DERIVED_LOCALES,
  RTL_LANGS,
  getLang,
  dateLocale,
  t,
  tn,
  instrFor,
  instrTranslated,
  descFor,
  exerciseNameFor,
  exerciseNameSearchText,
  exerciseNameClass,
  exerciseOwnName,
  exerciseOwnNameClass,
  exerciseAsTypedClass,
  baseLang
}

// Vite code-splits locale, instruction and exercise-name packs via import.meta.glob. They are
// lazy, so the production bundle ships English only until another language is selected.
type Packs<T> = Record<string, () => Promise<{ default: T }>>
const localePacks: Packs<Dict> = import.meta.glob<{ default: Dict }>('../locales/*.js')
const instrPacks: Packs<Pack<string[]>> = import.meta.glob<{ default: Pack<string[]> }>('../instr/*.js')
const exerciseNamePacks: Packs<Pack<string>> = import.meta.glob<{ default: Pack<string> }>('../exercise-names/*.js')
const descPacks: Packs<Pack<string>> = import.meta.glob<{ default: Pack<string> }>('../exercise-desc/*.js')

// English steps and descriptions, plus the language's own descriptions where it has some: fetched
// the first time any screen asks for an exercise's details (i18n-core askDetails), and again for
// the descriptions whenever the language changes after that.
let detailsLoaded = false
async function loadDetails(): Promise<void> {
  const l = getLang()
  const base = baseLang(l)
  const load = async <T>(packs: Packs<T>, key: string): Promise<T | null> => {
    const get = packs[key]
    try {
      return get ? (await get()).default : null
    } catch {
      return null
    }
  }
  const [en, enDesc, desc] = await Promise.all([
    load(instrPacks, '../instr/en.js'),
    load(descPacks, '../exercise-desc/en.js'),
    base === 'en' ? null : load(descPacks, '../exercise-desc/' + base + '.js')
  ])
  // Either English pack missing is a failed load (both always exist): core asks again later.
  if (en && enDesc) detailsLoaded = true
  // The language changed while this loaded (setLang only reloads once a load has finished): the
  // descriptions are the old language's, so the new one's are loaded instead.
  const current = _setDetails(en, enDesc, derivePack(l, desc), l)
  if (!en || !enDesc) _detailsFailed()
  notify()
  if (!current) return loadDetails()
}
_setDetailsLoader(loadDetails)

// React subscription bookkeeping — kept here, not in core, so core has zero React coupling.
const subs = new Set<() => void>()
const notify = (): void => {
  subs.forEach(f => f())
}
let lastShowEn: boolean | undefined
let lastEnOnly: boolean | undefined

export async function setLang(l: string, showEn?: unknown, enOnly?: unknown): Promise<void> {
  if (!LANGS[l]) l = 'en'
  const show = showEn !== false
  const only = enOnly === true
  // Both display switches participate in the early-exit, so toggling the parens or the
  // English-only switch re-applies state even when l did not change.
  if (l === getLang() && getVersion() > 0 && show === lastShowEn && only === lastEnOnly) return
  // A derived locale (de-CH) ships no packs of its own: it loads its base language's and
  // transforms the strings on the way through. `l` stays the selected language throughout, so
  // dateLocale() still reports de-CH and formats numbers Swiss-style.
  lastShowEn = show
  lastEnOnly = only
  const base = baseLang(l)
  // The three packs are fetched side by side: one after the other, a start in any language but
  // English waited three round trips before Home could draw.
  // A pack that is not there throws here (calling undefined) and gives the fallback, as before.
  const pack = async <T, F>(packs: Packs<T>, key: string, fallback: F): Promise<T | F> => {
    try {
      return (await (packs[key] as () => Promise<{ default: T }>)()).default
    } catch {
      return fallback
    }
  }
  const [dict, instr, exerciseNames] = await Promise.all([
    base === 'en' ? {} : pack(localePacks, '../locales/' + base + '.js', {}),
    base === 'en' || !INSTR_LANGS.includes(base) ? null : pack(instrPacks, '../instr/' + base + '.js', null),
    base === 'en' || !EXERCISE_NAME_LANGS.includes(base)
      ? null
      : pack(exerciseNamePacks, '../exercise-names/' + base + '.js', null)
  ])
  _setLangState(l, derivePack(l, dict), derivePack(l, instr), derivePack(l, exerciseNames), show, only)
  if (detailsLoaded) void loadDetails()
  document.documentElement.lang = l
  document.documentElement.dir = RTL_LANGS.has(l) ? 'rtl' : 'ltr'
  notify()
}

/** Called after every language change (the Apple Watch link sends the watch its new words). */
export function onLangChange(fn: () => void): () => boolean {
  subs.add(fn)
  return () => subs.delete(fn)
}

// Re-renders the subscribing component (and its children) whenever the language changes.
export function useLang(): number {
  return useSyncExternalStore(fn => {
    subs.add(fn)
    return () => subs.delete(fn)
  }, getVersion)
}
