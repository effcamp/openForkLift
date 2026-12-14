// What is left of upstream's Settings → Modules (v1.4.4), which ForkLift cut (FEATURES.md §21):
// every feature area is on, in every build. A `modules` map in an older profile or backup is
// ignored, and syncs untouched (lib/sync-merge.js).
//
// The views still ask isOn(S, id) where an area used to be switchable; those calls go with the
// areas themselves as later phases rewrite or cut them.
// Pure: no imports, so lib/ helpers such as history.ts can use it without a cycle.

/** Whether area `id` is shown: always. */
export function isOn(_S: unknown, _id: string): boolean {
  return true
}
