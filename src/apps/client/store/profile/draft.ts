import { clone } from './defaults.ts'

// The draft an update() hands its producer: a copy of the state in which each top-level field is
// copied (deep, as clone does) the first time the producer reads or writes it, and every field it
// never touched stays the very object the previous state holds. A ticked set touches `active` and
// little else, so it no longer copies the whole history (a full clone of a 400-workout profile was
// most of the ~200 ms each tick took). The untouched fields are the old state's own objects, which
// nothing mutates (every change goes through a draft like this one), and keeping them means that
// what reads them by identity — the stamps (sync-merge stampChange), the watch's ready sessions,
// a component's selector — sees them as unchanged, which they are. `done()` turns the fields still
// untouched into plain values; until then reading one copies it, as clone() would have.
//
// The history is copied a workout at a time, and each one that comes out as it went in is handed back as the
// old state's own object too: correcting one workout of a thousand then leaves the others the objects they
// were, for the sync as well, which reads the others' hashes and edits by them (lib/edit-times.ts).
export function draftOf<T extends object>(prev: T): { S: T; done(): T } {
  const S = {} as Record<string, unknown>
  const old = prev as Record<string, unknown>
  const history = new Map<string, unknown>()
  const copyHistory = (v: unknown[]) =>
    v.map(w => {
      const text = JSON.stringify(w) ?? 'null'
      if (w && typeof w === 'object') history.set(text, w)
      return JSON.parse(text) as unknown
    })
  const plain = (k: string, value: unknown) =>
    Object.defineProperty(S, k, { value, writable: true, enumerable: true, configurable: true })
  for (const k of Object.keys(prev)) {
    const v = old[k]
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue
    if (v === null || typeof v !== 'object') {
      S[k] = typeof v === 'number' && !Number.isFinite(v) ? null : v
      continue
    }
    Object.defineProperty(S, k, {
      enumerable: true,
      configurable: true,
      get() {
        const c = k === 'workouts' && Array.isArray(v) ? copyHistory(v) : clone(v)
        plain(k, c)
        return c
      },
      set(x: unknown) {
        plain(k, x)
      }
    })
  }
  return {
    S: S as T,
    done() {
      for (const k of Object.keys(S)) if (Object.getOwnPropertyDescriptor(S, k)?.get) plain(k, old[k])
      const { workouts } = S
      if (history.size && Array.isArray(workouts))
        plain(
          'workouts',
          workouts.map((w: unknown) => (w && typeof w === 'object' ? (history.get(JSON.stringify(w)) ?? w) : w))
        )
      return S as T
    }
  }
}
