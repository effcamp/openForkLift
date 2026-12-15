/* A small JSON value of its own in localStorage (a running rest, the food waiting to be sent),
   read back through a Zod schema. What is missing, is not JSON or does not fit reads as null.
   The profile has its own check, which mends instead (lib/saved-data.ts). */
import * as z from 'zod/mini'

export const strings = z.array(z.string())

/** `text` as the value the schema describes, or null. The value is the one parsed, not a copy;
    the caller names its type where that says more than the schema. */
export function parseAs<S extends z.core.$ZodType>(schema: S, text: string | null | undefined): z.output<S> | null {
  if (!text) return null
  try {
    const v: unknown = JSON.parse(text)
    return z.safeParse(schema, v).success ? (v as z.output<S>) : null
  } catch {
    return null
  }
}
/** What localStorage holds under `key`, as parseAs reads it. */
export function readStored<S extends z.core.$ZodType>(schema: S, key: string): z.output<S> | null {
  try {
    return parseAs(schema, globalThis.localStorage?.getItem(key))
  } catch {
    return null // storage blocked
  }
}
