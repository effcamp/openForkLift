/* A service's settings, read once from its environment when it starts (docs/ENV.md).
 *
 * Each service has one config.ts: a Zod schema per variable, built from the helpers below, and one
 * call of `loadConfig`. That reports every problem at once, before the service opens anything, and
 * returns typed values. The rest of the service is handed those; it never reads process.env. */
import * as z from 'zod'

export type Env = Readonly<Record<string, string | undefined>>
/** One schema per variable. It is given the variable's text, or undefined when unset or blank. */
export type Shape = Readonly<Record<string, z.ZodType>>
export type ConfigOf<S extends Shape> = { readonly [K in keyof S]: z.output<S[K]> }

/* ---------- what a variable can be ---------- */

const ON = /^(1|true|yes|on)$/i
const OFF = /^(0|false|no|off)$/i

/** A schema for text that `read` turns into a value, or refuses by returning a reason. */
export function parsed<T>(read: (text: string) => { value: T } | { not: string }) {
  return z.string().transform((raw, ctx): T => {
    const r = read(raw.trim())
    if ('value' in r) return r.value
    ctx.addIssue({ code: 'custom', message: r.not })
    return z.NEVER
  })
}

/** On or off. */
export const onOff = () =>
  parsed<boolean>(s =>
    ON.test(s) ? { value: true } : OFF.test(s) ? { value: false } : { not: 'is not on or off (use 1 or 0)' }
  )

const range = (min: number, max: number) =>
  max === Infinity ? `of at least ${min}` : min === -Infinity ? `of at most ${max}` : `from ${min} to ${max}`
const numeric = (what: string, fits: (n: number) => boolean, min: number, max: number) =>
  parsed<number>(s => {
    const n = Number(s)
    return Number.isFinite(n) && fits(n) && n >= min && n <= max
      ? { value: n }
      : { not: `is not ${what} ${range(min, max)}` }
  })

/** A whole number. */
export const whole = ({ min = 0, max = Infinity } = {}) => numeric('a whole number', Number.isInteger, min, max)
/** A number, with a fraction if you like. */
export const number = ({ min = 0, max = Infinity } = {}) => numeric('a number', () => true, min, max)
/** A port to listen on; 0 lets the system pick one. */
export const port = () => whole({ max: 65535 })

/** One of some words, in any case. */
export const oneOf = <const W extends string>(...words: W[]) =>
  parsed<W>(s => {
    const hit = words.find(w => w === s.toLowerCase())
    return hit ? { value: hit } : { not: `is not one of ${words.join(', ')}` }
  })

/** Any text. */
export const text = () => z.string()

const urlOf = (s: string): URL | null => (URL.canParse(s) ? new URL(s) : null)
const isHttp = (u: URL | null): u is URL => u?.protocol === 'http:' || u?.protocol === 'https:'

/** An address as a browser names it: scheme, host and port, nothing after. Returned the way a browser
 *  writes it, so `https://Gym.example.com/` is `https://gym.example.com`. */
export const httpOrigin = () =>
  parsed<string>(s => {
    const u = urlOf(s)
    return isHttp(u) && u.pathname === '/' && !u.search && !u.hash && !u.username
      ? { value: u.origin }
      : { not: 'is not an address like https://gym.example.com (with the scheme, without a path)' }
  })

/** An http(s) URL, without a slash at its end. */
export const httpUrl = () =>
  parsed<string>(s =>
    isHttp(urlOf(s)) ? { value: s.replace(/\/+$/, '') } : { not: 'is not an http:// or https:// address' }
  )

/** A postgres:// URL. The text is kept as it is: a password may hold characters a URL would need escaped. */
export const postgresUrl = () =>
  parsed<string>(s => (/^postgres(ql)?:\/\/./.test(s) ? { value: s } : { not: 'is not a postgres:// URL' }))

/** A path the app is served under, like /gym. Returned without a slash at its end; '' for the root. */
export const basePath = () =>
  parsed<string>(s =>
    /^\/[^\s?#]*$/.test(s)
      ? { value: s.replace(/\/+$/, '') }
      : { not: 'is not a path like /gym (it starts with a slash)' }
  )

/* ---------- reading them ---------- */

interface Problem {
  name: string
  text: string
}

/** Thrown when a service cannot start; the message lists every problem. */
export class ConfigError extends Error {
  override name = 'ConfigError'
  readonly problems: readonly Problem[]
  constructor(service: string, problems: readonly Problem[]) {
    super(
      `${service}: cannot start, ${count(problems)} to fix:\n${table(problems)}\nEvery setting is explained in deploy/.env.example.`
    )
    this.problems = problems
  }
}
const count = (p: readonly Problem[]) => (p.length === 1 ? '1 setting' : `${p.length} settings`)
const table = (p: readonly Problem[]) => {
  const width = Math.max(...p.map(x => x.name.length))
  return p.map(x => `  ${x.name.padEnd(width)}  ${x.text}`).join('\n')
}

// Never shown: a value whose name says it is a secret, a database address, and anything with an @ in
// it, which may be a password before a host name.
const hidden = (name: string, value: string) =>
  /(^|_)(SECRET|PASSWORD|TOKEN|KEY|DATABASE_URL)$/i.test(name) || value.includes('@')
const shown = (name: string, value: string) =>
  hidden(name, value) ? '(hidden) ' : `"${value.length > 60 ? `${value.slice(0, 60)}…` : value}" `

export interface LoadOptions<S extends Shape> {
  /** What has to hold between settings: adds [name, why] for each thing that does not. */
  rules?: (config: ConfigOf<S>, add: (name: keyof S & string, why: string) => void) => void
  /** While a check is new, so that an update cannot stop a server over a typo it ran with until then:
   *  settings other than `strict` only warn, and take the value from `was` (how the code read it before
   *  the check), else their default. Leave it out and every problem stops the service. */
  warnOnly?: {
    strict: readonly (keyof S & string)[]
    was?: { readonly [K in keyof S]?: (raw: string) => z.output<S[K]> }
  }
  warn?: (message: string) => void
}

/** Reads `shape` from `env`. Throws a ConfigError naming everything that is wrong. */
export function loadConfig<const S extends Shape>(
  service: string,
  shape: S,
  env: Env,
  { rules, warnOnly, warn = m => console.warn(m) }: LoadOptions<S> = {}
): ConfigOf<S> {
  const config: Record<string, unknown> = {}
  const fatal: Problem[] = []
  const tolerated: Problem[] = []
  const before: Readonly<Record<string, ((raw: string) => unknown) | undefined>> = warnOnly?.was ?? {}
  const report = (name: string, text: string) =>
    (warnOnly && !warnOnly.strict.includes(name) ? tolerated : fatal).push({ name, text })

  for (const [name, schema] of Object.entries(shape)) {
    // Compose passes `NAME=` for a setting left empty in .env, so blank means unset.
    const raw = env[name]?.trim() ? env[name] : undefined
    const r = schema.safeParse(raw)
    if (r.success) {
      config[name] = r.data
      continue
    }
    if (raw === undefined) {
      fatal.push({ name, text: schema.description ? `is required: ${schema.description}` : 'is required' })
      continue
    }
    report(name, `${shown(name, raw)}${r.error.issues.map(i => i.message).join('; ')}`)
    const was = before[name]
    config[name] = was ? was(raw) : schema.safeParse(undefined).data
  }
  // Only over settings that were read: a rule about a missing one would say the same thing twice.
  if (!fatal.length) rules?.(config as ConfigOf<S>, report)
  if (fatal.length) throw new ConfigError(service, [...fatal, ...tolerated])
  if (tolerated.length)
    warn(
      `${service}: ${count(tolerated)} to fix. It starts anyway, as before, but a later version will not:\n${table(tolerated)}\nEvery setting is explained in deploy/.env.example.`
    )
  return config as ConfigOf<S>
}

/** `read`, for a service's entry point: prints what is wrong and exits with code 1 instead of throwing. */
export function orExit<T>(read: () => T): T {
  try {
    return read()
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e
    console.error(e.message)
    return process.exit(1)
  }
}
