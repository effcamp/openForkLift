// Hidden exercises (#226): the ones you will never do, kept out of the lists, pickers and
// suggestions. Nothing is deleted, history and routines read exercises by id (EXIDX), and
// anything hidden comes back with Unhide.
//
// Two stamped maps of the profile (sync-merge.ts STAMPED_MAPS, one synced record per key):
//   S.exHidden    = { [exerciseId]: { hidden: true | false | null, _ts } }  one exercise
//   S.exHideRules = { [ruleKey]: { hidden: true | null, _ts } }             a whole filter
// A rule ("every yoga exercise") is one record however many exercises it covers: hiding most of
// the 5,600 catalogue exercises one record each came to about 600 KB to pull and 5,600 writes to
// push (docs/perf/hidden-exercises.md). An exercise's own entry wins over the rules: `true` hides
// it, `false` keeps it shown under a rule that matches it. Unhiding writes a stamped `null` rather
// than dropping the key, so the unhide wins the merge over the older hide on another copy.

import { allExercises, type ExState } from './exercises.ts'
import type { Exercise } from './model.ts'

export type HideEntry = { hidden?: boolean | null; _ts?: number } | null | undefined
type HideMap = Record<string, HideEntry>

/** What the helpers read of the profile. */
export interface HideState extends ExState {
  exHidden?: unknown
  exHideRules?: unknown
}

/** A filter of the Exercises screen kept as a rule: every field given has to match. */
export interface HideRule {
  /** Body part (`e.bp`). */
  bp?: string
  /** Kinds of exercise (`e.cat`), any of them. */
  cat?: string[]
  /** Equipment (`e.eq`), any of them. */
  eq?: string[]
}

/** Entries to write into the two maps, key by key. */
export interface HidePatch {
  exHidden: HideMap
  exHideRules: HideMap
}

const isMap = (v: unknown): v is HideMap => !!v && typeof v === 'object' && !Array.isArray(v)
const mapOf = (v: unknown): HideMap => (isMap(v) ? v : {})
const emptyPatch = (): HidePatch => ({ exHidden: {}, exHideRules: {} })

const PARTS = ['bp', 'cat', 'eq'] as const

/** The rule as a map key, the same whichever order its picks were made in: `cat=yoga&eq=bands`. */
export function ruleKey(rule: HideRule): string {
  const out: string[] = []
  for (const p of PARTS) {
    const v = rule[p]
    const vals = (Array.isArray(v) ? [...new Set(v)].sort() : v ? [v] : []).filter(Boolean)
    if (vals.length) out.push(p + '=' + vals.map(encodeURIComponent).join(','))
  }
  return out.join('&')
}

/** A key back into its rule; null for one this version cannot read, which then hides nothing. */
export function parseRuleKey(key: string): HideRule | null {
  const rule: HideRule = {}
  for (const part of key.split('&')) {
    const at = part.indexOf('=')
    const name = part.slice(0, at)
    const vals = part
      .slice(at + 1)
      .split(',')
      .filter(Boolean)
      .map(v => decodeURIComponent(v))
    if (at < 1 || !vals.length) return null
    if (name === 'bp') rule.bp = vals[0]
    else if (name === 'cat' || name === 'eq') rule[name] = vals
    else return null
  }
  return rule.bp || rule.cat || rule.eq ? rule : null
}

export const isRuleEmpty = (rule: HideRule): boolean => !ruleKey(rule)

export const ruleMatches = (rule: HideRule, e: Exercise): boolean =>
  (!rule.bp || e.bp === rule.bp) &&
  (!rule.cat?.length || rule.cat.includes(e.cat ?? '')) &&
  (!rule.eq?.length || rule.eq.includes(e.eq ?? ''))

/** The rules in force, with their keys. */
export function hideRules(S: HideState | null | undefined): { key: string; rule: HideRule }[] {
  const out: { key: string; rule: HideRule }[] = []
  for (const [key, v] of Object.entries(mapOf(S?.exHideRules))) {
    if (v?.hidden !== true) continue
    const rule = parseRuleKey(key)
    if (rule) out.push({ key, rule })
  }
  return out
}

function hiddenBy(own: HideEntry, rules: { rule: HideRule }[], e: Exercise): boolean {
  if (own?.hidden === true) return true
  if (own?.hidden === false) return false
  return rules.some(r => ruleMatches(r.rule, e))
}

/** Whether one exercise is hidden, by its own entry or a rule. */
export function isHidden(S: HideState | null | undefined, e: Exercise | null | undefined): boolean {
  if (!e) return false
  return hiddenBy(mapOf(S?.exHidden)[e.id], hideRules(S), e)
}

// The lists below are asked for on every render of a screen, so the last answer is kept while
// the fields it was worked out from are the same objects.
let memo: { from: unknown[]; hidden: Set<string> } | null = null
/** The ids of every hidden exercise among those you can pick (allExercises). */
export function hiddenIds(S: HideState | null | undefined): Set<string> {
  const from = [S?.customEx, S?.exMerged, S?.exHidden, S?.exHideRules]
  if (memo?.from.every((x, i) => x === from[i])) return memo.hidden
  const own = mapOf(S?.exHidden)
  const rules = hideRules(S)
  const hidden = new Set<string>()
  if (rules.length || Object.keys(own).length)
    for (const e of allExercises(S)) if (hiddenBy(own[e.id], rules, e)) hidden.add(e.id)
  memo = { from, hidden }
  return hidden
}

/** Every exercise you can pick less the hidden ones: what lists, pickers and suggestions offer. */
export function visibleExercises(S: HideState | null | undefined): Exercise[] {
  const all = allExercises(S)
  const hidden = hiddenIds(S)
  return hidden.size ? all.filter(e => !hidden.has(e.id)) : all
}

/** The hidden exercises, in the order allExercises gives them. */
export function hiddenExercises(S: HideState | null | undefined): Exercise[] {
  const hidden = hiddenIds(S)
  return hidden.size ? allExercises(S).filter(e => hidden.has(e.id)) : []
}

/** Hide these exercises one by one. */
export function hidePatch(ids: Iterable<string>, now: number): HidePatch {
  const p = emptyPatch()
  for (const id of ids) p.exHidden[id] = { hidden: true, _ts: now }
  return p
}

/** Hide everything a filter matches as one rule, but for `keep` (favourites, the exercises you
    have logged or planned), which get an entry of their own that keeps them shown. */
export function hideRulePatch(S: HideState | null | undefined, rule: HideRule, keep: ReadonlySet<string>, now: number) {
  const p = emptyPatch()
  const key = ruleKey(rule)
  if (!key) return { patch: p, hidden: 0, kept: 0 }
  const own = mapOf(S?.exHidden)
  const before = hiddenIds(S)
  let hidden = 0
  let kept = 0
  p.exHideRules[key] = { hidden: true, _ts: now }
  for (const e of allExercises(S)) {
    if (!ruleMatches(rule, e) || before.has(e.id)) continue
    if (own[e.id]?.hidden === false) kept++
    else if (keep.has(e.id)) {
      p.exHidden[e.id] = { hidden: false, _ts: now }
      kept++
    } else hidden++
  }
  return { patch: p, hidden, kept }
}

/** Bring these exercises back: their own hide is cleared, and one a rule still hides is kept shown. */
export function unhidePatch(S: HideState | null | undefined, ids: Iterable<string>, now: number): HidePatch {
  const p = emptyPatch()
  const own = mapOf(S?.exHidden)
  const rules = hideRules(S)
  const byId = new Map(allExercises(S).map(e => [e.id, e]))
  for (const id of ids) {
    const e = byId.get(id)
    const ruled = !!e && rules.some(r => ruleMatches(r.rule, e))
    if (ruled) p.exHidden[id] = { hidden: false, _ts: now }
    else if (own[id] != null) p.exHidden[id] = { hidden: null, _ts: now }
  }
  return p
}

/** Lift one rule; the exercises it hid come back unless hidden on their own or by another rule. */
export function unhideRulePatch(key: string, now: number): HidePatch {
  const p = emptyPatch()
  p.exHideRules[key] = { hidden: null, _ts: now }
  return p
}

/** Bring everything back: every rule lifted and every exercise's own hide cleared. */
export function unhideAllPatch(S: HideState | null | undefined, now: number): HidePatch {
  const p = emptyPatch()
  for (const [k, v] of Object.entries(mapOf(S?.exHideRules)))
    if (v?.hidden != null) p.exHideRules[k] = { hidden: null, _ts: now }
  for (const [k, v] of Object.entries(mapOf(S?.exHidden)))
    if (v?.hidden != null) p.exHidden[k] = { hidden: null, _ts: now }
  return p
}

/** Write a patch into a draft of the profile. */
export function applyHidePatch(draft: HideState, patch: HidePatch): void {
  if (Object.keys(patch.exHidden).length) draft.exHidden = { ...mapOf(draft.exHidden), ...patch.exHidden }
  if (Object.keys(patch.exHideRules).length) draft.exHideRules = { ...mapOf(draft.exHideRules), ...patch.exHideRules }
}

/** What undoes `patch` on the profile as it was before it: every touched key as it was, stamped
    `now` so the undo wins the merge too. */
export function undoPatch(before: HideState | null | undefined, patch: HidePatch, now: number): HidePatch {
  const p = emptyPatch()
  for (const f of ['exHidden', 'exHideRules'] as const) {
    const was = mapOf(before?.[f])
    for (const k of Object.keys(patch[f])) p[f][k] = { hidden: was[k]?.hidden ?? null, _ts: now }
  }
  return p
}

/** How many entries a patch writes: what a change costs to sync. */
export const patchSize = (p: HidePatch): number => Object.keys(p.exHidden).length + Object.keys(p.exHideRules).length
