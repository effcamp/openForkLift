// What the parts of a save have to look like to be read (loading.ts). One that does not counts as missing.
import * as z from 'zod/mini'

/** `o` without those of these fields that hold an object where a number belongs, on which comparing would throw. The very
    same one when none does. */
export function withNumbers<T extends object>(o: T, fields: readonly (keyof T)[]): T {
  const bad = fields.filter(k => o[k] && typeof o[k] === 'object')
  return bad.length ? (Object.fromEntries(Object.entries(o).filter(([k]) => !bad.includes(k as keyof T))) as T) : o
}

export const userShape = z.looseObject({ id: z.string() })

export const adoptShape = z.looseObject({ uid: z.string() })

const times = z.record(z.string(), z.looseObject({ at: z.number() }))
export const recsShape = z.looseObject({
  server: z.string(),
  cursor: z.number(),
  read: z.number(),
  confirmed: times,
  pending: times
})

/** What the versions up to v0.69 knew instead (before.ts), as far as anything still asks: the place of each record the server
    had (`o`), and the edits that had no answer yet, each with a hash of what it left, '' for a deletion. `torn`: it is of another moment than the copy. */
export const oldRecsShape = z.looseObject({
  owner: z.optional(z.nullable(z.string())),
  server: z.string(),
  known: z.record(z.string(), z.looseObject({ o: z.optional(z.nullable(z.number())) })),
  edits: z.optional(z.record(z.string(), z.looseObject({ at: z.number(), h: z.string() }))),
  torn: z.optional(z.boolean())
})

export const stashShape = z.looseObject({ uid: z.string(), state: z.looseObject({}) })

export const takenShape = z.array(z.string())

export const latelyShape = z.array(
  z.looseObject({ at: z.number(), owner: z.string(), key: z.string(), why: z.string() })
)
