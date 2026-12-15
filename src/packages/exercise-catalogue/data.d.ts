// Types for data.js, which scripts/catalogue/build.mjs generates from catalogue/: each is a JSON
// string, parsed by index.ts when it is first read.

/** The exercise list, as JSON. */
export declare const EXERCISES: string
/** The id of a drawing that is no exercise of its own, to the exercise it draws, as JSON. */
export declare const ALIAS: string
/** The muscle model per exercise id, as JSON. */
export declare const MUSCLES: string
