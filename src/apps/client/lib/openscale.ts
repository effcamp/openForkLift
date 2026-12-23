// openScale's history, read from openScale's own app on this phone (OpenScalePlugin.java) and put into the
// values ForkLift keeps. Only read: nothing in openScale is changed. The Android app only.
import * as z from 'zod/mini'
import { cleaned, KG_MAX, KG_MIN, type ScaleWeighIn } from '@forklift/core/scale-log'
import type { BodyKind } from '@forklift/core/body-values'
import { isInstant } from '@forklift/core/time'
import { platformNow } from './platform-now.ts'

const statusShape = z.object({
  /** openScale is on this phone. */
  there: z.boolean(),
  /** "blocked": Android does not show the question any more, only its settings help. */
  permission: z.enum(['granted', 'ask', 'blocked'])
})
export type OpenScaleStatus = z.infer<typeof statusShape>
const usersShape = z.object({ users: z.array(z.object({ id: z.number(), name: z.string() })) })
export type OpenScaleUser = z.infer<typeof usersShape>['users'][number]
const historyShape = z.object({
  weighIns: z.array(
    z.object({
      t: z.number(),
      /** By openScale's name for it ("builtin.body_fat"): the number and its unit, kg or % and so on. */
      values: z.record(z.string(), z.tuple([z.number(), z.string()]))
    })
  ),
  /** What each of those names is called on the screen, and whether openScale worked it out from the others. */
  names: z.record(z.string(), z.object({ name: z.string(), derived: z.boolean() }))
})
export type OpenScaleHistory = z.infer<typeof historyShape>

interface OpenScalePlugin {
  status(): Promise<unknown>
  allow(): Promise<unknown>
  users(): Promise<unknown>
  history(o: { user: number }): Promise<unknown>
}
// Kept inside an object: see lib/scale.ts.
let pluginP: Promise<{ p: OpenScalePlugin } | null> | null = null
function plugin(): Promise<{ p: OpenScalePlugin } | null> {
  if (platformNow() !== 'android') return Promise.resolve(null)
  return (pluginP ??= (async () => {
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    return Capacitor.isPluginAvailable('OpenScale') ? { p: registerPlugin<OpenScalePlugin>('OpenScale') } : null
  })().catch(() => null))
}
async function asked<S extends z.core.$ZodType>(shape: S, call: (p: OpenScalePlugin) => Promise<unknown>) {
  const h = await plugin()
  if (!h) throw new Error('not on this phone')
  return z.parse(shape, await call(h.p))
}

const NOT_THERE: OpenScaleStatus = { there: false, permission: 'ask' }
/** Whether there is an openScale to read. Asks the person nothing. */
export const openScaleStatus = (): Promise<OpenScaleStatus> =>
  asked(statusShape, p => p.status()).catch(() => NOT_THERE)
/** Android's question whether ForkLift may read openScale's data. */
export const allowOpenScale = (): Promise<OpenScaleStatus> => asked(statusShape, p => p.allow())
/** Rejects with `code` "old" when this openScale can't be asked yet. */
export const openScaleUsers = async (): Promise<OpenScaleUser[]> => (await asked(usersShape, p => p.users())).users
export const openScaleHistory = (user: number): Promise<OpenScaleHistory> =>
  asked(historyShape, p => p.history({ user }))

/* ---- into our values ---- */

const KINDS: Record<string, BodyKind | undefined> = {
  'builtin.body_fat': 'fat',
  'builtin.lbm': 'lean',
  'builtin.bone': 'bone',
  'builtin.water': 'water',
  'builtin.bmr': 'bmr',
  'builtin.muscle': 'muscle',
  'builtin.visceral_fat': 'visceral',
  'builtin.impedance': 'ohm'
}
const WEIGHT = 'builtin.weight'
// Kept in % or in kg, whichever openScale's user chose: as we keep it.
const inPercent = new Set<BodyKind>(['fat', 'muscle'])
const inKg = new Set<BodyKind>(['water', 'lean', 'bone'])

function asKept(kind: BodyKind, v: number, unit: string, kg: number): number {
  if (unit === 'kg' && inPercent.has(kind)) return (v / kg) * 100
  if (unit === '%' && inKg.has(kind)) return (v * kg) / 100
  return v
}

/** openScale names its own kinds in capitals ("WAIST", "HEART_RATE"); one a person made has its own name. */
const spoken = (name: string): string =>
  /^[A-Z0-9_]+$/.test(name) ? name.charAt(0) + name.slice(1).toLowerCase().replaceAll('_', ' ') : name

export interface FromOpenScale {
  weighIns: ScaleWeighIn[]
  /** Entries without a weight, or with one no person has. */
  without: number
  /** What openScale has and ForkLift does not take over, by name: a waist, a comment. */
  left: string[]
}
/** openScale's measurements as weigh-ins of ours. */
export function fromOpenScale(h: OpenScaleHistory): FromOpenScale {
  const weighIns: ScaleWeighIn[] = []
  const left = new Set<string>()
  let without = 0
  for (const m of h.weighIns) {
    const kg = m.values[WEIGHT]?.[0] ?? 0
    const fine = isInstant(m.t) && kg >= KG_MIN && kg <= KG_MAX
    const values: Partial<Record<BodyKind, number>> = {}
    for (const [name, [v, unit]] of Object.entries(m.values)) {
      const kind = KINDS[name]
      if (kind) values[kind] = asKept(kind, v, unit, kg)
      else if (name !== WEIGHT && !h.names[name]?.derived) left.add(spoken(h.names[name]?.name ?? name))
    }
    if (fine) weighIns.push({ t: m.t, kg: Math.round(kg * 100) / 100, src: 'openscale', values: cleaned(values) })
    else without++
  }
  return { weighIns: weighIns.sort((a, b) => a.t - b.t), without, left: [...left].sort() }
}
