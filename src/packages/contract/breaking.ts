/* The changes that broke older apps, oldest first: what the server and the app compare to know whether
 * they still understand each other (docs/API_CONTRACT.md). `pnpm contract` adds a line when it finds
 * one; never take a line out. */
// biome-ignore format: scripts/contract.mjs reads and writes one note a line
export const BREAKING_CHANGES: readonly string[] = [
  'after v0.71.4: each weigh-in is a record of its own, and it and a measurement have an id that never changes'
]

/** The contract this code speaks. Equal on both sides: they can sync. */
export const CONTRACT = BREAKING_CHANGES.length
