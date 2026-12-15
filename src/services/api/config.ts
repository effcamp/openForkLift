/* The API's settings (docs/ENV.md): what each variable may be and its default. The only file here that
 * knows the environment's names. server.ts reads them first thing, before it opens anything, and hands
 * the values on. What each one is for is in deploy/.env.example; a test keeps the two lists the same. */
import {
  basePath,
  httpOrigin,
  loadConfig,
  number,
  onOff,
  oneOf,
  parsed,
  port,
  postgresUrl,
  text,
  whole,
  type ConfigOf,
  type Env
} from '@forklift/env'
import { foodRules, foodShape } from '@forklift/env/food'
import type { BlockList } from 'node:net'
import { readPrivateIps } from './net-guard.ts'

/** Where the files are, and the admin socket recover.js asks (admin-socket.ts). */
export const socketShape = {
  DATA_DIR: text().default('/data'),
  ADMIN_SOCKET_DIR: text().optional()
} as const

/** Photos and videos (media.ts). Every MB is MiB, with a fraction if you like. */
export const mediaShape = {
  MEDIA_UPLOADS: onOff().default(true),
  MEDIA_QUOTA_MB: number().default(200), // 0 = no cap
  MEDIA_IMAGE_MAX_MB: number({ min: 0.001 }).default(2),
  MEDIA_GIF_MAX_MB: number({ min: 0.001 }).default(8),
  MEDIA_VIDEO_MAX_MB: number({ min: 0.001 }).default(100), // v1.4.5: 40 before; the app shrinks big videos first
  MEDIA_VIDEO_MAX_SEC: number({ min: 1 }).default(60),
  MEDIA_AUDIO_MAX_MB: number({ min: 0.001 }).default(2), // a sound of one's own: 30 s of WAV is 1.3 MB
  MEDIA_GC_GRACE_DAYS: number().default(14),
  MEDIA_UPLOADS_PER_HOUR: whole({ min: 1 }).default(600),
  MEDIA_MIN_FREE_MB: number().default(512) // 0 = no floor
} as const

const auditIp = () => {
  const modes = {
    off: 'off',
    '0': 'off',
    false: 'off',
    no: 'off',
    net: 'net',
    '1': 'net',
    true: 'net',
    yes: 'net',
    on: 'net',
    full: 'full'
  } as const
  return parsed<'off' | 'net' | 'full'>(s => {
    const key = s.toLowerCase()
    return Object.hasOwn(modes, key)
      ? { value: modes[key as keyof typeof modes] }
      : { not: 'is not one of off, net, full' }
  })
}
const privateIps = () =>
  parsed<BlockList>(s => {
    const { list, bad } = readPrivateIps(s)
    return bad.length
      ? { not: `has entries that are not an address, a range or a CIDR block: ${bad.map(b => `"${b}"`).join(', ')}` }
      : { value: list }
  })
/** A contact for push services. web-push refuses to start with anything else. */
const contact = () =>
  parsed<string>(s =>
    /^(https:|mailto:)./i.test(s) && URL.canParse(s) ? { value: s } : { not: 'is not a mailto: or https: address' }
  )

export const apiShape = {
  ...socketShape,
  ...mediaShape,
  ...foodShape,

  PORT: port().default(3000),
  /** The address the app is opened at. */
  ORIGIN: httpOrigin().default('http://localhost:8080'),
  BASE_PATH: basePath().default(''),
  DATABASE_URL: postgresUrl().describe('the address of Postgres, like postgres://user:password@db:5432/forklift'),
  /** Read the caller's address from the headers a proxy sets. */
  TRUST_PROXY: onOff().default(false),

  SESSION_DAYS: whole({ min: 1 }).default(90),
  SESSION_SAMESITE: oneOf('lax', 'strict').default('lax'),
  DEVICE_IDLE_DAYS: whole().default(180), // 0 = never

  AUDIT_LOG: onOff().default(true),
  AUDIT_MAX: whole().default(5000), // 0 = no count cap
  AUDIT_DAYS: number().default(90), // 0 = no age cap
  AUDIT_IP: auditIp().default('off'),
  SHARE_LOG_DAYS: number().default(365), // 0 = no age cap

  API_TOKENS: onOff().default(true),
  /** An MCP endpoint is served next to the app (the mcp container). */
  MCP: onOff().default(false),
  TOKEN_READS_PER_MIN: whole({ min: 1 }).default(120),
  TOKEN_WRITES_PER_HOUR: whole({ min: 1 }).default(60),
  OAUTH_ANON_PER_MIN: whole({ min: 1 }).default(30),
  /** The address Claude reaches the MCP endpoint at, when it is not ORIGIN (a tunnel, docs/MCP_REMOTE.md). */
  MCP_PUBLIC_URL: httpOrigin().optional(),
  /** The hosts whose client metadata documents may sign in (Claude's by default). */
  OAUTH_CLIENT_HOSTS: text().default('claude.ai,claude.com'),
  /** Open client registration (RFC 7591), for assistants without a metadata document. */
  OAUTH_REGISTRATION: onOff().default(false),

  /** Where problem reports from the app are filed as issues (reports.ts): a private repository. */
  REPORTS_GITHUB_REPO: parsed<string>(s =>
    /^[\w.-]+\/[\w.-]+$/.test(s) ? { value: s } : { not: 'is not a repository like owner/name' }
  ).optional(),
  REPORTS_GITHUB_TOKEN: text().optional(),
  /** The release the image was built as (deploy/docker/api.Dockerfile). */
  FORKLIFT_RELEASE: text().default('dev'),

  VAPID_SUBJECT: contact().optional(), // unset: ORIGIN
  /** Private addresses push messages may be sent to all the same (net-guard.ts). */
  ALLOWED_PRIVATE_IPS: privateIps().optional(),

  /** The food bundle (nutrition.ts). Unset: the build in the repo. */
  FORKLIFT_NUTRITION_API: text().optional(),
  /** Fill an empty food catalogue at the start. Unset: only in the image. */
  NUTRITION_SEED_ON_START: onOff().optional(),
  NODE_ENV: text().optional(),

  // The tests shorten these two.
  REMINDER_TICK_MS: whole({ min: 50 }).default(10_000),
  BODY_TIMEOUT_MS: whole({ min: 50 }).default(300_000)
} as const

export type ApiConfig = ConfigOf<typeof apiShape>
export type MediaConfig = ConfigOf<typeof mediaShape>
export type SocketConfig = ConfigOf<typeof socketShape>

/* What a value that does not fit did before it was checked (until 0.5.0). Such a server still starts
 * for one release, with a warning. Then this goes, with the `warnOnly` below (#214, docs/UPGRADING.md). */
const atLeast = (min: number, def: number) => (raw: string) => Math.max(min, +raw || def)
const noCap = (raw: string) => Math.max(0, +raw || 0)
const days = (def: number) => (raw: string) => {
  const n = Math.floor(+raw)
  return Number.isFinite(n) && n >= 0 ? n : def
}
const withoutSlash = (raw: string) => raw.replace(/\/+$/, '')

export function readConfig(env: Env = process.env, warn: (message: string) => void = m => console.warn(m)): ApiConfig {
  const config = loadConfig('gym-api', apiShape, env, {
    rules: foodRules,
    warnOnly: {
      // Without these three nothing ever worked.
      strict: ['DATABASE_URL', 'PORT', 'VAPID_SUBJECT'],
      was: {
        ORIGIN: raw => raw,
        BASE_PATH: withoutSlash,
        SESSION_DAYS: atLeast(1, 90),
        DEVICE_IDLE_DAYS: days(180),
        AUDIT_MAX: noCap,
        AUDIT_DAYS: noCap,
        SHARE_LOG_DAYS: noCap,
        TOKEN_READS_PER_MIN: atLeast(1, 120),
        TOKEN_WRITES_PER_HOUR: atLeast(1, 60),
        OAUTH_ANON_PER_MIN: atLeast(1, 30),
        ALLOWED_PRIVATE_IPS: raw => readPrivateIps(raw).list,
        REMINDER_TICK_MS: atLeast(50, 10_000),
        BODY_TIMEOUT_MS: atLeast(50, 300_000),
        MEDIA_UPLOADS_PER_HOUR: raw => (+raw >= 1 && Number.isFinite(+raw) ? Math.floor(+raw) : 600)
      }
    },
    warn
  })
  if (config.NODE_ENV === 'production' && !env.ORIGIN?.trim())
    warn(
      `gym-api: ORIGIN is not set, so only a browser at ${config.ORIGIN} can sign in. Set it to the address you open ForkLift at.`
    )
  if (!config.REPORTS_GITHUB_REPO !== !config.REPORTS_GITHUB_TOKEN)
    warn(
      'gym-api: problem reports need both REPORTS_GITHUB_REPO and REPORTS_GITHUB_TOKEN. With one of them, reports stay on this server.'
    )
  return config
}

/** The two settings recover.js shares with the server: any other one being wrong must not keep the
 *  owner from setting a new password. */
export const readSocketConfig = (env: Env = process.env): SocketConfig => loadConfig('recover.js', socketShape, env)

/** One line for the log: what is on. */
export const features = (c: ApiConfig): string =>
  Object.entries({
    'trusted proxy': c.TRUST_PROXY,
    uploads: c.MEDIA_UPLOADS,
    'API tokens': c.API_TOKENS,
    MCP: c.MCP,
    'public MCP address': !!c.MCP_PUBLIC_URL,
    'open client registration': c.OAUTH_REGISTRATION,
    'activity log': c.AUDIT_LOG,
    'problem reports to GitHub': !!c.REPORTS_GITHUB_REPO && !!c.REPORTS_GITHUB_TOKEN,
    'Open Food Facts': c.OFF_ENABLED,
    'USDA search': c.USDA_ENABLED && !!c.USDA_API_KEY,
    'NIH supplement labels': c.DSLD_ENABLED
  })
    .map(([name, on]) => `${name} ${on ? 'on' : 'off'}`)
    .join(', ')
