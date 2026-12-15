// The app's words. English is the only language, so the text a screen passes to t() is the text it
// shows: there is no catalogue file to keep in step with it. `node scripts/source-strings.mjs` lists
// every string the app has, with the files that use it.
//
// Plain Node-loadable: the MCP server imports this file through the training helpers.
import { shownNameOf } from './exercise-aliases.ts'

/** How Intl writes the app's dates, times and numbers. */
export const dateLocale = (): string => 'en-GB'

// Fills {0}, {1}… with the arguments, as String() writes them. The replacement is a function so a
// `$` in an argument ("Curl $$ set") is taken as it is, not as a replaceAll pattern.
const fill = (v: string, args: readonly unknown[]): string => {
  for (let i = 0; i < args.length; i++) v = v.replaceAll('{' + i + '}', () => String(args[i]))
  return v
}

// The strings shown as they stand, without a value in them: what isAppText() knows.
const shown = new Set<string>()

/** A string of the app; {0}, {1}… are replaced with the arguments. A missing one reads as ''. */
export const t = (s: string | null | undefined, ...args: unknown[]): string => {
  if (s == null) return ''
  if (args.length) return fill(s, args)
  if (shown.size < 10_000) shown.add(s)
  return s
}

/** Whether a text on the screen is the app's own words, not something of the person's (a food, a note,
 * a number). A problem report names a tapped button only then (the client's lib/trail.ts). */
export const isAppText = (text: string): boolean => shown.has(text)

/** A count: `one` when `n` is 1, else `other`. `n` is {0}, the rest of the arguments {1}, {2}… */
export const tn = (one: string, other: string, n: number | null | undefined, ...rest: unknown[]): string =>
  tnf(one, other, n, n, ...rest)

/** tn() with the count shown as `shown` (the number as formatted: "1,234") while `n` picks the form. */
export const tnf = (
  one: string,
  other: string,
  n: number | null | undefined,
  shown: unknown,
  ...rest: unknown[]
): string => fill(n === 1 ? one : other, [shown, ...rest])

/* ------------------------------------------------------------- exercise names -- */

/** What the name readers take of an exercise (types/model.ts Exercise). */
export interface NamedExercise {
  id?: string
  n?: string
  st?: string[]
  desc?: string
  custom?: unknown
  aliases?: unknown
}

/** The name an exercise is shown by everywhere: one of its other names (#903) as typed, else its own. */
export const exerciseNameFor = (ex: NamedExercise | null | undefined): string => shownNameOf(ex) || exerciseOwnName(ex)

/** The exercise's own name, whatever other name it is shown by. */
export const exerciseOwnName = (ex: NamedExercise | null | undefined): string => ex?.n || ''

// The catalogue stores its names lower-case and the UI title-cases them with CSS (#290). Callers
// spread this onto the element that holds exerciseNameFor(ex)'s output, nothing else: muscle and
// equipment labels next to it keep their own capitalize.
export const exerciseNameClass = (ex: NamedExercise | null | undefined): string =>
  shownNameOf(ex) ? '' : exerciseOwnNameClass(ex)
// One of your own exercises is shown exactly as you typed it: "DB press" stays that (app test
// 2026-11-11, P10). A name with no exercise behind it (an id this build does not know) keeps the
// catalogue's rule: it is most likely a catalogue name.
export const exerciseOwnNameClass = (ex: NamedExercise | null | undefined): string =>
  isOwnExercise(ex) ? '' : 'capitalize'
// exercises.ts knows which exercises are your own (isCustomEx, by where they live) and says
// so here once it has loaded; this module stays free of the catalogue. Until then the flag decides.
let isOwnExercise = (ex: NamedExercise | null | undefined): boolean => ex?.custom === true
export const bindOwnExercise = (fn: (ex: NamedExercise | null | undefined) => boolean): void => {
  isOwnExercise = fn
}
