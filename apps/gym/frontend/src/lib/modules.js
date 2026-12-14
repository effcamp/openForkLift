// What is left of upstream's Settings → Modules (v1.4.4), which ForkLift cut (FEATURES.md §21):
// every feature area is on. isOn(S, id) now only answers whether this build has an area at all
// (lib/build-caps.js: openGym Offline has no Integrations, since it has no network). A `modules`
// map in an older profile or backup is ignored, and syncs untouched (lib/sync-merge.js).
//
// The views still ask isOn(S, id) where an area used to be switchable; those calls go with the
// areas themselves as later phases rewrite or cut them.
// Pure: no imports, so lib/ helpers such as history.js can use it without a cycle.

// Areas this build cannot have (lib/build-caps.js).
let unavailable = new Set()
export function setUnavailableModules(ids) { unavailable = new Set(Array.isArray(ids) ? ids : []) }
/** Whether this build has area `id` at all. */
export const moduleBuilt = id => !unavailable.has(id)

/** Whether area `id` is shown: always, unless this build lacks it. */
export function isOn(_S, id) {
  return !unavailable.has(id)
}
