// What was edited here between a sign-in and the server's first answer. The question of a sign-in is about what this device
// held before it; what came after is the account's own, whatever the answer (adopting.ts).
import { recordsIn, sameData, type Local } from '../../lib/edit-list.ts'
import { patchProfile } from '../../lib/profile-records.ts'
import { hashOf } from '../../lib/set-aside.ts'
import { NOTHING, planOf, withRecords } from './adding.ts'
import { asState } from './defaults.ts'
import { type AdoptMark } from './types.ts'
import { type State } from '@forklift/core/model'

const noted = (l: Local) => (l.kind === 'setting' ? JSON.stringify(l.data) : hashOf(l.data))
/** Each record of a copy as a sign-in begins (AdoptMark.had): a setting itself, a hash of any other. */
export const hadIn = (S: State): Record<string, string> =>
  Object.fromEntries([...recordsIn(S, NOTHING)].map(([key, l]) => [key, noted(l)]))

/** The copy as it was at the sign-in, and what was edited since, with the custom exercises that its workouts use. */
export function splitSince(S: State, had: AdoptMark['had']): { before: State; since: State | null } {
  const all = recordsIn(S, NOTHING)
  const edited = had ? [...all].filter(([key, l]) => had[key] !== noted(l)) : []
  if (!had || !edited.length) return { before: S, since: null }
  const before = edited.map(([key, { kind, id }]) => {
    const was = kind === 'setting' ? had[key] : undefined
    return was === undefined ? { kind, id, deleted: true, data: null } : { kind, id, data: JSON.parse(was) as unknown }
  })
  const now = edited.map(([key, l]) => ({ ...l, data: isPlan(l) ? daysSince(l.data, had[key]) : l.data }))
  const ofWorkouts = now.filter(l => l.kind === 'workout').map(l => (l.data as { entries?: unknown }).entries)
  const used = new Set(ofWorkouts.flat().map(e => 'exercise:' + String((e as { id?: unknown } | null)?.id)))
  const alongside = [...all].filter(([key]) => used.has(key) && !edited.some(([k]) => k === key)).map(([, l]) => l)
  const { unit, unitSet, exUnit } = S
  return {
    before: asState(patchProfile(S, before)),
    since: withRecords(asState({ unit, unitSet, exUnit }), [...alongside, ...now])
  }
}
const isPlan = ({ kind, id }: Local) => kind === 'setting' && (id === 'week' || id === 'dayPlan')
/** Of a plan, the days that are planned another way than they were. */
function daysSince(data: unknown, was: string | undefined): unknown {
  const then = new Map(planOf(was === undefined ? null : JSON.parse(was)))
  return Object.fromEntries(planOf(data).filter(([day, v]) => !sameData(v, then.get(day))))
}
