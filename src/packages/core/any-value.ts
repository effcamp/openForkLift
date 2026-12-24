// Numbers and text out of saved or synced data, which can hold anything. `Number()` and `String()` throw on an object that
// has no text of its own ({"toString":1} in JSON), and one such value must not keep the rest from being read. Whatever they
// do answer for stays as it is: ids are worked out from these (reading-ids.ts), and have to come out the same everywhere.

/** `Number(v)`; NaN where there is none. */
export function numberOf(v: unknown): number {
  try {
    return Number(v)
  } catch {
    return Number.NaN
  }
}

/** `String(v)`; '' where there is none. */
export function textOf(v: unknown): string {
  try {
    return String(v)
  } catch {
    return ''
  }
}
