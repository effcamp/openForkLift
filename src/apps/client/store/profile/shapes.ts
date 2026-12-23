// What the parts of a save have to look like to be read (loading.ts). One that does not counts as missing.
import * as z from 'zod/mini'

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

/** The same as the versions up to v0.69 saved it (old-recs.ts). */
export const oldRecsShape = z.looseObject({
  server: z.string(),
  cursor: z.number(),
  known: z.record(z.string(), z.looseObject({ v: z.number(), h: z.string() })),
  inflight: z.optional(z.nullable(z.array(z.looseObject({ opId: z.string(), kind: z.string(), id: z.string() }))))
})

export const stashShape = z.looseObject({ uid: z.string(), state: z.looseObject({}) })

export const takenShape = z.array(z.string())

export const latelyShape = z.array(
  z.looseObject({ at: z.number(), owner: z.string(), key: z.string(), why: z.string() })
)
