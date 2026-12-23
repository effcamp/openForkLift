/* gym-api: the owner's password, sessions and device tokens, and the gym's records sync
   No framework; the server's state and the records are in Postgres (records.ts). */
import http from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import zlib from 'node:zlib'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import * as webpush from 'web-push' // v4 is ESM with named exports only
import { checkinPush, dayReminderPush, nudgePush, restTimerPush, testPush } from './push-messages.ts'
import {
  dueKeys as checkinDueKeys,
  dueKind as checkinDueKind,
  reminderOf as checkinReminderOf
} from '@forklift/core/checkin-reminder'
import { originHint } from './verify-error.ts'
import { HttpError } from './http-error.ts'
import { handleTrpc } from './trpc/handler.ts'
import {
  hashPassword,
  verifyPassword,
  needsRehash,
  passwordProblem,
  passwordLength,
  BusyError,
  MIN_LENGTH,
  MAX_LENGTH,
  warmUp
} from './password.ts'
import { createBackoff, createWindow } from './rate-limit.ts'
import { cleanLabel, createAuth, type AuthSession, type LegacySession } from './auth.ts'
import { startAdminSocket } from './admin-socket.ts'
import { createMediaStore, mediaLimits, mediaConfig, MediaError, HASH_RE } from './media.ts'
import { minutesLate, nowIn, nudgeRoutineId, plannedRoutineId, zoneOf, type Now } from './reminders.ts'
import { atomicWrite as durableWrite } from './durable.ts'
import { orExit } from '@forklift/env'
import { features, readConfig } from './config.ts'
import { allowPrivateIps, ipv6Groups, guardedLookup, pushEndpointError, MAX_PUSH_ENDPOINT } from './net-guard.ts'
import { excusedOn } from '@forklift/core/day-notes'
import { nudgeWindowOpen, toneOf } from '@forklift/core/nudge'
import { createShareLog } from './share-log.ts'
import { createReports, type ReportInput } from './reports.ts'
import { HEALTH_TYPES } from '@forklift/db'
import type { Exchange, Heard, HealthBatch, UsageCount } from '@forklift/db'
import { checkType, createHealthData, spanOf, typesFor, type HealthData } from './health-data.ts'
import { cleaner, createFiling } from './report-filing.ts'
import { scopedState, mergeScoped, readCategories, allows, ScopeError, DEFAULT_DAYS } from './tokens.ts'
import { createGrants, letClientsAsk, clientHostAllowed, ALL_SCOPES } from './grants.ts'
import type { Grant } from './grants.ts'
import { ACCESS_PREFIX, KEY_PREFIX } from './auth.ts'
import {
  callFood,
  exportFood,
  foodPictures,
  nutritionReady,
  openNutrition,
  readFoodPictures,
  type ExportAsked
} from './nutrition.ts'
import type { BackoffSnapshot } from './rate-limit.ts'
import { TOKEN_CATEGORIES, TOKEN_DAYS, type TokenCategory, type TokenLevel } from '@forklift/contract/tokens'
import type { Profile } from './profile.ts'
import {
  recordsOn,
  openDatabase,
  startRecords,
  stopRecords,
  records as recordStore,
  recordsStarted as recordsOpen,
  cachedProfile,
  onProfile,
  refreshProfile,
  profileOf
} from './records.ts'
import { DAY_MS, isDay, today } from '@forklift/core/time'

/** A profile: the owner (one per server since openForkLift), as core.users keeps it. */
interface User {
  id: string
  name: string
  created?: string
  admin?: boolean
  owner?: boolean
  disabled?: boolean
  /** The password: its hash and when it was set (password.ts). */
  pw?: { h: string; set: string }
  /** The version scoped tokens and OAuth grants carry: moved on by "sign out everywhere". */
  sv?: number
  /** The local dates the reminder, the nudge and the check-in reminder last went out. */
  lastReminder?: string
  lastNudge?: string
  lastCheckin?: string
  /** Left by an older server: removed at boot. */
  email?: unknown
  pwReset?: unknown
}
/** A push subscription of one of the profile's browsers or phones. */
interface PushSub {
  userId: string
  endpoint: string
  keys: { p256dh: string; auth: string }
  deviceId?: string
  created?: string
}
/** One line of Settings → Recent sign-ins (noteSignIn). */
interface SignIn {
  ts: number
  ev: string
  uid: string
  ok: boolean
  kind: 'server' | 'device' | 'browser'
  label?: string
  ip?: string
  n?: number
  first?: number
  locked?: boolean
}
/** The server's own state, kept in core (src/packages/db server-store.ts). */
interface AppDb {
  users: User[]
  subs: PushSub[]
  /** The sessions from before Better Auth (#240): imported once into core.auth_session, then
      left as they are until the release that drops core.sessions. */
  sessions: LegacySession[]
  /** Set once those sessions are in core.auth_session. */
  authImported?: boolean
  signins?: SignIn[]
  throttle?: BackoffSnapshot
  /** Left by an older server: removed at boot. */
  creds?: unknown
  deviceLinks?: unknown
  /** Scoped tokens and OAuth clients from before Better Auth kept them (#240): removed at boot. */
  apiTokens?: unknown
  oauthClients?: unknown
}
/** What the audit log and the sign-in throttle read of a request; the hourly sweep and recover.js
 * have no request and pass one with no address. */
interface ReqInfo {
  headers: IncomingHttpHeaders
  url?: string | undefined
  socket?: { remoteAddress?: string | undefined; destroyed?: boolean }
}
/** A request as the routes get it: the media routes find the hash in the path (the dispatcher),
 * and bodyDeadline gives the upload route a way to take more time. */
type Req = IncomingMessage & { mediaHash?: string; allowSlowBody?: () => void }
type Res = ServerResponse
/** A JSON body: an object (readBody refuses anything else), its fields as the caller sent them. */
type Body = Record<string, unknown>
type Route = (req: Req, res: Res) => Promise<unknown>
// A field of a parsed body as an object, or null.
const objectOf = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
// The message of something caught: an Error's, or the thing itself as text.
const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const errCode = (e: unknown): unknown => (e && typeof e === 'object' && 'code' in e ? e.code : undefined)

// Every setting, checked before anything is opened: a server that cannot run says all of what is wrong
// and stops here (config.ts, docs/ENV.md).
const config = orExit(() => readConfig())
const DATA = config.DATA_DIR
const ORIGIN = config.ORIGIN
if (config.ALLOWED_PRIVATE_IPS) allowPrivateIps(config.ALLOWED_PRIVATE_IPS)
// One person uses this server: the first and only profile is the owner.
// Sign-up is open only while the server has no profile: the first profile is the owner, and once
// it exists every sign-up route answers 403 'closed'. Checked synchronously right before
// db.users.push, with no await in between, so two sign-ups racing each other cannot both win.
// The name tried is not logged: it is the caller's text, and may be an e-mail address.
function signupClosed(req: ReqInfo, res: Res): boolean {
  if (db.users.length === 0) return false
  audit(req, 'auth.register.denied', { ok: false, msg: 'closed' })
  json(res, 403, { error: 'this server already has its profile', code: 'closed' })
  return true
}
function claimOwner(req: ReqInfo, user: User): void {
  user.admin = true
  user.owner = true
  audit(req, 'admin.first-user', { user })
}
// Whether the address a request came from may be read from the headers a proxy sets. Only the
// sign-in throttle asks (limitAddress below); the bundled compose file sets it, because the API
// is reachable there only through the web container, which overwrites those headers.
const TRUST_PROXY = config.TRUST_PROXY
// 90 days keeps someone who trains a few times a week permanently signed in without a stolen
// cookie staying good for a year. Overridable because a family instance and one on the open
// internet don't want the same number. Only affects cookies minted from now on — the expiry is
// baked into each cookie when it's issued, so lowering this never cuts an existing session short.
const SESSION_DAYS = config.SESSION_DAYS
// The phone's device token (auth.ts): signed out after this many days without a use. 0 = never.
const { DEVICE_IDLE_DAYS } = config
const MAX_BODY = 5 * 1024 * 1024
// Secure cookies require HTTPS; over plain http://localhost the flag would drop the cookie
const SECURE = /^https:/i.test(ORIGIN) ? ' Secure;' : ''

fs.mkdirSync(DATA, { recursive: true })
// The image runs as the unprivileged `node` user (uid 1000). A data folder that Docker created as
// root, or that an older root-run image filled, can't be written: say how to fix it and stop,
// instead of failing later on the first write with a bare EACCES.
{
  const probe = path.join(DATA, '.write-test-' + process.pid)
  try {
    fs.writeFileSync(probe, '')
    fs.unlinkSync(probe)
  } catch (e) {
    const uid = typeof process.getuid === 'function' ? process.getuid() : '?'
    const gid = typeof process.getgid === 'function' ? process.getgid() : '?'
    console.error(
      `gym-api: cannot write to ${DATA} (${(e instanceof Error && 'code' in e && typeof e.code === 'string' && e.code) || errMessage(e)}). This process runs as uid ${uid}.`
    )
    console.error(`Give it the data folder on the host, e.g.: sudo chown -R ${uid}:${gid} ./data`)
    process.exit(1)
  }
}
/* The secrets are locked down file by file rather than by sealing the whole directory.
 *
 * A blanket `chmod 0700` on DATA looks stronger and is worse: ./data is a host bind mount, so it
 * lands on the host as 0700 owned by the container's user and anything else
 * the owner runs against their own data directory — a backup script, the MCP server in #19,
 * their own `jq` — gets EACCES on files that are theirs. Locking the four files that actually
 * hold secrets keeps anything else in the container out of them without taking the directory
 * hostage.
 *
 * Best-effort throughout: a bind-mounted host filesystem may refuse chmod, and that is not a
 * reason to refuse to boot. */
const lock = (f: string) => {
  try {
    fs.chmodSync(path.join(DATA, f), 0o600)
  } catch {
    /* not present yet, or host says no */
  }
}
;['secret', 'db.json'].forEach(lock)

/* ---------- secret + db ---------- */
const secretFile = path.join(DATA, 'secret')
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 })

const dbFile = path.join(DATA, 'db.json')
// The server's own state (the owner, the sessions, push subscriptions, API tokens, ...) lives in the
// one Postgres, in `core` (root docs/ARCHITECTURE.md, src/packages/db server-store.ts). A server
// that kept it in db.json moves it there on its first start with the database (importDbJson);
// db.json is then kept aside as db.json.imported and never read again.
const DATABASE = await openDatabase({ url: config.DATABASE_URL, max: config.DATABASE_POOL_MAX ?? 5 })
// db.json as the server last wrote it before the database: what the import reads. Only a missing
// file starts empty. An unreadable one (a write cut short, a damaged restore) is kept aside and
// db.json.bak, the copy of its last save, is imported instead; with neither readable the server
// refuses to start, saying why, rather than start as a new instance anyone could sign up to.
function loadDb(): AppDb {
  let raw
  try {
    raw = fs.readFileSync(dbFile, 'utf8')
  } catch (e) {
    if (errCode(e) === 'ENOENT') return { users: [], creds: [], subs: [], sessions: [] }
    throw e
  }
  // db.json as this server wrote it: its fields are checked as they are used, below.
  const parse = (text: string): AppDb => {
    const v: unknown = JSON.parse(text)
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object')
    return v as AppDb
  }
  try {
    return parse(raw)
  } catch (err) {
    const aside = `${dbFile}.unreadable-${Date.now()}`
    try {
      fs.copyFileSync(dbFile, aside)
    } catch {
      /* the original stays where it is anyway */
    }
    console.error(`db.json cannot be read (${errMessage(err)}); kept a copy as ${path.basename(aside)}`)
    try {
      const bak = parse(fs.readFileSync(dbFile + '.bak', 'utf8'))
      console.error('db.json: using db.json.bak, the copy of the last save')
      return bak
    } catch {
      console.error('db.json: no readable db.json.bak either. Refusing to start: restore db.json from a backup.')
      return process.exit(1)
    }
  }
}
// What this server saved: the same shape it keeps, checked below and as its fields are used.
const stored = (await DATABASE.mod.loadServerDb(DATABASE.db)) as AppDb | null
// What core holds now, to write only what each save changes.
let savedCore = stored ? DATABASE.mod.snapshotOf(stored) : null
const importedDbJson = !stored && fs.existsSync(dbFile)
const db: AppDb = stored ?? loadDb()
db.users = db.users ?? []
db.subs = db.subs ?? []
db.sessions = Array.isArray(db.sessions) ? db.sessions : [] // from before Better Auth, see AppDb
// Left by the passkeys, device links and e-mail sign-in this server no longer has: gone at the
// next save. Their sessions were signed cookies, which no longer verify, so everyone signs in
// once with the password.
delete db.creds
delete db.deviceLinks
// Scoped tokens and assistant connections are Better Auth's now (grants.ts). None carried over:
// a token is made again in Settings, an assistant connects again.
delete db.apiTokens
delete db.oauthClients
for (const u of db.users) {
  delete u.email
  delete u.pwReset
}
const isAdmin = (user: User | null | undefined): boolean => user?.admin === true
// The owner is the profile the server belongs to: the one that carries `owner: true` (the first and
// only profile since openForkLift). An instance from before the role has none, so it falls to the
// oldest admin record.
function ownerId(): string | null {
  const flagged = db.users.find(u => u.owner === true && isAdmin(u))
  return (flagged ?? db.users.find(isAdmin))?.id || null
}
const isOwner = (user: User | null | undefined): boolean => !!user && isAdmin(user) && user.id === ownerId()
// Each profile's sharing log (share/<uid>.json): what scoped tokens read and wrote.
const shareLog = createShareLog({
  dir: path.join(DATA, 'share'),
  keepDays: config.SHARE_LOG_DAYS
})
// Problem reports from the app (docs/PROBLEM_REPORTS.md).
const reports = createReports({
  dir: path.join(DATA, 'reports'),
  version: config.APP_BUILD,
  fileReport: config.REPORTS_GITHUB_TOKEN
    ? createFiling({
        repo: config.REPORTS_GITHUB_REPO,
        token: config.REPORTS_GITHUB_TOKEN,
        clean: cleaner([config.ORIGIN, config.MCP_PUBLIC_URL])
      })
    : null
})
reports.tick()
setInterval(() => reports.tick(), 5 * 60_000).unref()
// Saving to core is asynchronous: one save at a time, the next one covering every change made
// meanwhile. json() holds a response until the save in flight is done, so a client is never told
// of a change the database does not have yet. A save that fails stays owed: the next one writes
// everything that differs from what core last took.
let saving: Promise<boolean> | null = null,
  saveAgain = false
function saveDb(): Promise<boolean> {
  if (saving) {
    saveAgain = true
    return saving
  }
  saving = (async () => {
    do {
      saveAgain = false
      try {
        savedCore = await DATABASE.mod.saveServerDb(DATABASE.db, savedCore, db)
      } catch (e) {
        console.error('gym-api: saving to the database failed:', errMessage(e))
        return false
      }
    } while (saveAgain)
    return true
  })().finally(() => {
    saving = null
  })
  return saving
}
// The first start with the database: what db.json held goes into core, and db.json is kept aside.
if (importedDbJson) {
  await saveDb()
  if (savedCore) {
    for (const f of [dbFile, dbFile + '.bak']) {
      try {
        fs.renameSync(f, f.replace(/db\.json/, 'db.json.imported'))
      } catch {
        /* not there */
      }
    }
    console.log('gym-api: moved db.json into the database (kept as db.json.imported)')
  }
}

/* ---------- sign-in (auth.ts, Better Auth) ---------- */
// The connector sign-in's addresses (grants.ts, docs/MCP_REMOTE.md). The issuer, the token and
// revoke endpoints and the MCP endpoint are where Claude's servers reach them: MCP_PUBLIC_URL when
// a tunnel serves them, else ORIGIN. The authorize step and the consent page stay on ORIGIN, the
// address the owner's browser opens, which may be on the VPN only.
const APP_BASE = config.BASE_PATH
const OAUTH_ORIGIN = ORIGIN.replace(/\/+$/, '') + APP_BASE
const PUBLIC_ORIGIN = (config.MCP_PUBLIC_URL ?? ORIGIN).replace(/\/+$/, '') + APP_BASE
// The address people paste into Claude; a `resource` parameter has to name it.
const MCP_RESOURCE = PUBLIC_ORIGIN + '/mcp'
const CLIENT_HOSTS = config.OAUTH_CLIENT_HOSTS.split(',')
  .map(h => h.trim().toLowerCase())
  .filter(Boolean)
const AUTH = createAuth({
  db: DATABASE.db,
  secret: fs.readFileSync(secretFile, 'utf8').trim(),
  sessionDays: SESSION_DAYS,
  // 0 is "never": a hundred years stands for it.
  deviceIdleDays: DEVICE_IDLE_DAYS || 36500,
  maxSessions: 50,
  hash: hashPassword,
  // Longer than any password that can be set: wrong, without hashing a megabyte to find out.
  verify: async (pw, stored) => passwordLength(pw) <= MAX_LENGTH && verifyPassword(pw, stored),
  maxPasswordLength: 4 * MAX_LENGTH,
  ...(config.API_TOKENS
    ? {
        grants: {
          issuer: PUBLIC_ORIGIN,
          resource: MCP_RESOURCE,
          scopes: ALL_SCOPES,
          registration: config.OAUTH_REGISTRATION,
          // A metadata document comes from the public internet only (Better Auth's fetch refuses
          // private addresses), and only from the hosts allowed.
          clientAllowed: (url: string) => clientHostAllowed(CLIENT_HOSTS, url)
        }
      }
    : {})
})
const GRANTS = createGrants(AUTH, { issuer: PUBLIC_ORIGIN })
if (config.API_TOKENS) await letClientsAsk(AUTH, ALL_SCOPES)
// Every profile is a Better Auth user, and Better Auth's copy of the password hash is the one that
// counts: `pw.h` follows it, for what reads it here (hasPassword, the races in login).
{
  const hashes = await AUTH.syncUsers(db.users)
  for (const u of db.users) {
    const h = hashes.get(u.id)
    if (h && u.pw?.h !== h) u.pw = { h, set: u.pw?.set || new Date().toISOString() }
  }
}
// Once: the sessions signed in before the move keep working (their token hashes carry over).
if (!db.authImported) {
  const n = await AUTH.importSessions(db.sessions)
  db.authImported = true
  await saveDb()
  if (n) console.log(`gym-api: kept ${n} session(s) from before the move to Better Auth`)
}
// Flushed before and after the rename (durable.ts): a host reset must not bring back the file
// the client was told had been replaced.
function atomicWrite(file: string, content: string, mode?: number) {
  durableWrite(file, content, mode)
}
// The owner's profile document from before records: only read once, by the import (records.ts).
const stateFile = (uid: string) => path.join(DATA, 'state-' + uid.replace(/[^a-zA-Z0-9_-]/g, '') + '.json')
// The owner's profile as the records hold it (records.ts cachedProfile): what the reminder tick,
// the nudge check and the media store read. Null for anyone else, and until the records are read.
function readState(uid: string | null | undefined): Profile | null {
  const c = uid && uid === ownerId() ? cachedProfile() : null
  return c ? c.S : null
}
// An entry is an object a reader can dereference, and `records` is every entry of a list a token
// writes: a null workout or a routine that is a number carries nothing worth keeping.
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const records = (v: unknown) => (Array.isArray(v) ? v.filter(record) : [])

/* ---------- push notifications (Web Push / VAPID) ---------- */
const vapidFile = path.join(DATA, 'vapid.json')
let vapid: { publicKey: string; privateKey: string }
try {
  vapid = JSON.parse(fs.readFileSync(vapidFile, 'utf8')) as typeof vapid
} catch {
  vapid = webpush.generateVAPIDKeys()
  fs.writeFileSync(vapidFile, JSON.stringify(vapid), { mode: 0o600 })
}
const VAPID_SUBJECT = config.VAPID_SUBJECT || (SECURE ? ORIGIN : 'mailto:admin@localhost')
webpush.setVapidDetails(VAPID_SUBJECT, vapid.publicKey, vapid.privateKey)

/* A push subscription's `endpoint` is a URL this server connects out to, chosen by whoever is
   signed in — so without a check push.subscribe is a request-forgery lever, and the api container
   sits on the same Docker network as the rest of the self-hoster's stack. Three limits below:

   1. PUSH_AGENT rejects any connection to a private/loopback/link-local address at the moment
      the socket is opened. Validating the URL alone would leave a DNS-rebinding window — the
      name is resolved a second time inside web-push — so the check has to live in the lookup
      the request itself uses, not in a prior pass. A literal IP address never goes through
      that lookup at all — Node hands it straight to connect() — so literals are judged by
      pushEndpointError instead: at subscribe, and again in sendPush for an endpoint that got
      into db.json some other way.
   2. PUSH_TIMEOUT_MS: an endpoint that accepts TCP and then stalls used to hang the request
      handler that awaited it, indefinitely. web-push sets no timeout of its own.
   3. PUSH_CONCURRENCY: one small request must not turn into an unbounded burst of outbound
      connections (with MAX_SUBS_PER_USER below, that is the other half of the same problem). */
const PUSH_TIMEOUT_MS = 10000
const PUSH_CONCURRENCY = 6
const MAX_SUBS_PER_USER = 20

// Same shape as dns.lookup (net-guard.ts guardedLookup), so https.Agent can use it directly.
const PUSH_AGENT = new https.Agent({ lookup: guardedLookup, keepAlive: false })

// Real push services hand out endpoints of a few hundred characters (FCM, Mozilla, Apple are all
// well under 1 KB) and keys of 87 (p256dh, a 65-byte point) and 22 (auth, 16 bytes) base64url
// characters. Everything here lands in db.json, which every save rewrites whole, so nothing bigger
// is ever stored (GHSA-g65f-rj2m-6wj9).
// MAX_PUSH_ENDPOINT comes from net-guard.ts, next to the endpoint check itself.
const MAX_PUSH_KEY = 256
const PUSH_KEY_RE = /^[A-Za-z0-9_\-+/]+={0,2}$/
function pushKeyError(v: unknown): string | null {
  if (typeof v !== 'string' || !v || v.length > MAX_PUSH_KEY || !PUSH_KEY_RE.test(v)) return 'invalid subscription keys'
  return null
}

// A db.json from before these limits may already carry an oversized row: drop it once at boot,
// before the next save has to write it again.
if (Array.isArray(db.subs)) {
  const n = db.subs.length
  const tooBig = (v: unknown) => typeof v === 'string' && v.length > MAX_PUSH_KEY
  // Only size decides here: a row is never dropped for its format, just for being too big to keep.
  db.subs = db.subs.filter(
    // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- an older db.json may hold anything
    s => !(String(s?.endpoint ?? '').length > MAX_PUSH_ENDPOINT || tooBig(s?.keys?.p256dh) || tooBig(s?.keys?.auth))
  )
  if (db.subs.length !== n) {
    console.error(`push: dropped ${n - db.subs.length} oversized subscription(s)`)
    void saveDb()
  }
}

// `deviceId` narrows the send to the subscriptions one browser registered (the rest-timer alert
// belongs to the device that started the rest, #348); a subscription stored without one (an
// older client) still gets everything, as before. A resting device with no subscription of its
// own gets nothing: the phone in the bag must not ring for a rest timed on the desktop. The
// client re-sends its subscription with its id on every boot, so an id that changed heals there.
async function sendPush(userId: string, payload: unknown, deviceId?: string): Promise<void> {
  let subs = db.subs.filter(s => s.userId === userId)
  if (deviceId) subs = subs.filter(s => !s.deviceId || s.deviceId === deviceId)
  if (!subs.length) return
  const body = JSON.stringify(payload)
  let dirty = false
  let next = 0
  const worker = async () => {
    while (next < subs.length) {
      const sub = subs[next++]
      if (!sub) break
      // Re-judged before every send: PUSH_AGENT never sees a literal address, so an endpoint
      // that is private (however it got into db.json) is dropped here rather than connected to.
      const bad = pushEndpointError(sub.endpoint)
      if (bad) {
        console.error('push endpoint refused', userId, bad)
        db.subs = db.subs.filter(s => s.endpoint !== sub.endpoint)
        dirty = true
        continue
      }
      // urgency 'high' is the one lever we have over delivery speed — iOS/Android throttle
      // low-urgency background push more aggressively under battery-saving modes. TTL is left
      // at the library default (long) so a briefly-offline device still gets it once reconnected,
      // rather than risking it being dropped for the sake of shaving off latency that TTL doesn't
      // actually control anyway.
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body, {
          urgency: 'high',
          timeout: PUSH_TIMEOUT_MS,
          agent: PUSH_AGENT
        })
      } catch (e) {
        const status = e instanceof webpush.WebPushError ? e.statusCode : undefined
        console.error(
          'push send failed',
          userId,
          status,
          (e instanceof webpush.WebPushError && e.body) || errMessage(e)
        )
        // 404/410: the push service says the subscription is gone. 403: it refuses our VAPID
        // signature — a subscription made against a key this instance no longer has (data/vapid.json
        // regenerated). Neither will ever deliver again; keeping them only hides the fact from the
        // Settings toggle, which reads the browser's side. The client re-subscribes on its next boot.
        if (status === 404 || status === 410 || status === 403) {
          db.subs = db.subs.filter(s => s.endpoint !== sub.endpoint)
          dirty = true
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, subs.length) }, worker))
  // Pruning dead subscriptions is bookkeeping, not the send. Most callers do not await this
  // function at all (the rest-timer setTimeout, the Coach proposal hook), so a ./data that cannot
  // be written right now — disk full, read-only mount, EIO — would turn the throw into an
  // unhandled rejection and take the process down. saveDb() never rejects: the row is already gone
  // from db.subs in memory, and a save that fails stays owed to the next one.
  if (dirty) void saveDb()
}

// Rest-timer alerts: client schedules on start/extend, cancels on skip or on-screen completion —
// this only fires when the tab was backgrounded/suspended and never got to cancel it itself.
// One timer per device, not per account: a phone resting in the gym and a desktop tab at home
// each carry their own, so the tab's on-screen completion (which cancels) cannot silence the
// phone's alert. A client that sends no device id gets the old account-wide behaviour.
// In memory only — an API restart drops whatever is pending.
const restTimers = new Map<string, NodeJS.Timeout>() // `${userId}:${deviceId}` -> Timeout
const restKey = (userId: string, deviceId: string | undefined) => `${userId}:${deviceId || ''}`
// A browser holds one device id, so a person has a timer or two pending, never more than the
// devices they train with. Each request with a new id used to leave another hour-long timer (and
// its push to every id-less subscription) behind, without limit; past this many, the oldest goes.
const MAX_REST_TIMERS_PER_USER = 5
function scheduleRestTimer(
  userId: string,
  deviceId: string | undefined,
  sec: number,
  next: string | null = null
): void {
  const k = restKey(userId, deviceId)
  const t = restTimers.get(k)
  if (t) clearTimeout(t)
  restTimers.delete(k) // re-inserted below, so the map stays oldest first
  const mine = [...restTimers.keys()].filter(x => x.startsWith(userId + ':'))
  for (const old of mine.slice(0, Math.max(0, mine.length - MAX_REST_TIMERS_PER_USER + 1))) {
    clearTimeout(restTimers.get(old))
    restTimers.delete(old)
  }
  restTimers.set(
    k,
    setTimeout(() => {
      restTimers.delete(k)
      void sendPush(userId, restTimerPush(next), deviceId)
    }, sec * 1000)
  )
}
function cancelRestTimer(userId: string, deviceId: string | undefined): void {
  // no device id: an older client — clear everything the account has pending, as it always did
  for (const [k, t] of restTimers) {
    if (deviceId ? k === restKey(userId, deviceId) : k.startsWith(userId + ':')) {
      clearTimeout(t)
      restTimers.delete(k)
    }
  }
}
// A device id is what the browser made up for itself (lib/push.ts): one short token per browser
// profile, nothing identifying. Anything else is treated as absent.
const deviceIdOf = (v: unknown): string | undefined =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : undefined

// "Workout planned today" reminder — one per user per day, at their chosen time.
// The rules are in reminders.ts; each one fires by the user's own clock, wherever they are.
// The tick used to want the exact minute: `reminder.time === now.hhmm`, checked every 10 s. Any
// restart, redeploy or stalled event loop across that one minute lost the whole day's reminder —
// "sometimes it just doesn't come". A reminder that is due is now sent for up to this many
// minutes after its time, once per local date (`user.lastReminder`); later than that it is
// skipped rather than delivered at a time nobody asked for.
const REMINDER_WINDOW_MIN = 15
// How often the tick looks. 10 s keeps a reminder within ~9 s of its minute; the tests shorten it.
const REMINDER_TICK_MS = config.REMINDER_TICK_MS
// Missed-workout nudge (core nudge.ts): opt-in on top of the reminder, so it needs everything the
// reminder does (a push subscription, the reminder on, a zone). Owed from 20:00 — or 2 h after the
// reminder — until 21:30 on the user's clock, the same catch-up idea as the reminder's window: a
// restart inside the evening still sends it. Once per local date (`user.lastNudge`), never while
// a workout is on screen, and nudgeRoutineId() decides the day and the back-off.
function nudgeTick(user: User, S: Profile, now: Now): void {
  // The tick calls this only with the reminder on.
  const rem = S.reminder
  if (!rem?.nudge || user.lastNudge === now.date) return
  if (!nudgeWindowOpen(rem.time, now.hhmm)) return
  if (livePresence(user.id)) return // a session is under way — today's workout in the making
  const rid = nudgeRoutineId(S, now.date)
  if (!rid) return
  const routine = (S.routines ?? []).find(r => r?.id === rid)
  console.log('nudge firing', user.id, rid)
  user.lastNudge = now.date
  void saveDb()
  void sendPush(user.id, nudgePush(toneOf(S.reminder), routine, now.date))
}
// What the tick needs to know before it reads the profile: the reminder settings, kept per user
// for the profile it was read from, so a tick that finds nothing owed costs a lookup. A new read
// of the profile (after every write of records) is a new object, and a new summary.
interface StateSummary {
  S: Profile
  rem: { on: boolean; tz?: string | null; time?: string | undefined; nudge?: boolean }
  settled: string
  chk: { on: boolean; tz: string | null; time: string }
  chkSettled: string
}
const stateSummaries = new Map<string, StateSummary>() // uid -> { S, rem, settled, ... }
function stateSummary(uid: string): StateSummary | null {
  const S = readState(uid)
  if (!S) {
    stateSummaries.delete(uid)
    return null
  }
  const had = stateSummaries.get(uid)
  if (had?.S === S) return had
  const r = S?.reminder
  const sum: StateSummary = {
    S,
    // The profile's zone (zoneOf): the phone stamps it on every load, reminder on or off.
    rem: r && typeof r === 'object' ? { on: !!r.on, tz: zoneOf(S), time: r.time, nudge: !!r.nudge } : { on: false },
    settled: '', // a local date the reminder was found to owe nothing on, for this profile
    chk: (() => {
      const c = checkinReminderOf(S)
      return { on: c.on && Object.keys(c.items).length > 0, tz: zoneOf(S), time: c.time }
    })(),
    chkSettled: '' // a local date the check-in reminder was found to owe nothing on
  }
  stateSummaries.set(uid, sum)
  return sum
}
// The check-in reminder (core checkin-reminder.ts): one push on a
// day where a measurement, a weigh-in or a progress photo is due, at its own time on the user's
// clock, with the same catch-up window and once-per-date rule as the workout reminder
// (`user.lastCheckin`). Its own switch: it goes out with the workout reminder off too.
function checkinTick(user: User, sum: StateSummary): void {
  const now = nowIn(sum.chk.tz || 'UTC')
  if (user.lastCheckin === now.date || sum.chkSettled === now.date) return
  const late = minutesLate(sum.chk.time, now)
  if (!(late >= 0 && late <= REMINDER_WINDOW_MIN)) return
  const S = readState(user.id)
  const kind = checkinDueKind(checkinDueKeys(S, now.date))
  if (!kind) {
    sum.chkSettled = now.date
    return
  }
  console.log('checkin reminder firing', user.id, kind)
  user.lastCheckin = now.date
  void saveDb()
  void sendPush(user.id, checkinPush(kind))
}
// The day's reminder and the evening nudge, each at most once a day.
function reminderTick(user: User, sum: StateSummary): void {
  const now = nowIn(sum.rem.tz || 'UTC')
  const late = minutesLate(sum.rem.time, now)
  const reminderOpen =
    late >= 0 && late <= REMINDER_WINDOW_MIN && user.lastReminder !== now.date && sum.settled !== now.date
  const nudgeOpen = sum.rem.nudge && user.lastNudge !== now.date && nudgeWindowOpen(sum.rem.time, now.hhmm)
  if (!reminderOpen && !nudgeOpen) return
  const S = readState(user.id)
  if (!S?.reminder?.on) return
  if (nudgeOpen) nudgeTick(user, S, now)
  if (!reminderOpen) return
  // Nothing below depends on anything but the profile, so an answer of "nothing owed today"
  // holds until the profile changes (which drops the summary) or the date does.
  // Settled by a workout logged today, a day noted as sick, away, … (core day-notes.ts
  // excusedOn), or a rest day with nothing planned.
  const rid =
    (S.workouts ?? []).some(w => w?.d === now.date) || excusedOn(S, now.date) ? null : plannedRoutineId(S, now.date)
  if (!rid) {
    sum.settled = now.date
    return
  }
  const routine = (S.routines ?? []).find(r => r?.id === rid)
  console.log('reminder firing', user.id, rid)
  user.lastReminder = now.date
  void saveDb()
  void sendPush(user.id, dayReminderPush(routine))
}
setInterval(() => {
  for (const user of db.users) {
    if (user.disabled) continue // locked out everywhere, reminders included
    if (!db.subs.some(s => s.userId === user.id)) continue
    // A shape this tick cannot read is logged and skipped, not allowed to take the process (and
    // everyone else's reminders) down with it.
    try {
      const sum = stateSummary(user.id)
      if (sum?.chk?.on) checkinTick(user, sum)
      if (sum?.rem.on) reminderTick(user, sum)
    } catch (e) {
      console.error('reminder tick', user.id, e)
    }
  }
  // Checked every 10s (not 60s) — ticks aren't aligned to the top of the minute, so a 60s
  // interval could sit on your target minute for up to 59s before noticing. 10s caps that at ~9s.
}, REMINDER_TICK_MS).unref()

/* ---------- sessions (auth.ts, Better Auth) ---------- */
// With the __Host- prefix the *browser* guarantees the cookie is host-only (no Domain attribute
// is even allowed), which is what stops a sibling subdomain from planting a second session cookie
// for the shared parent domain and having it shadow the real one. The prefix also requires
// Secure, so it only works on an https ORIGIN; over plain http://localhost the plain name is used.
const COOKIE = SECURE ? '__Host-gymsid' : 'gymsid'
// Every value for a given name, in the order the browser sent them.
function cookieValues(req: ReqInfo, name: string): string[] {
  const out: string[] = []
  for (const c of (req.headers.cookie || '').split(';')) {
    const i = c.indexOf('=')
    if (i < 0) continue
    if (c.slice(0, i).trim() === name) out.push(c.slice(i + 1).trim())
  }
  return out
}
function cookieToken(req: ReqInfo): string | null {
  const vals = cookieValues(req, COOKIE)
  // Two different values under one name is not something a browser does on its own: somebody else
  // got to set one. There is no safe way to guess which is the real session, so both are refused.
  if (vals.some(v => v !== vals[0])) return null
  return vals[0] ?? null
}
// The session behind each request, looked up once (resolveSession) before anything reads it:
// { user, row, bearer }, `bearer` when the token came in an Authorization header (the phone app)
// rather than the cookie, or null for none at all.
type Signed = { user: User; row: AuthSession; bearer: boolean }
const SIGNED = new WeakMap<object, Signed | null>()
// Tokens that are not sessions: a scoped token (ogt_) and an assistant's OAuth token are checked
// by their own code, and need not cost a lookup here.
const NOT_A_SESSION = /^(ogt_|oat_|ort_)/
async function resolveSession(req: ReqInfo): Promise<Signed | null> {
  const auth = req.headers.authorization || ''
  const cookie = cookieToken(req)
  const tok = cookie || (auth.startsWith('Bearer ') ? auth.slice(7).trim() : null)
  let out: Signed | null = null
  if (tok && !NOT_A_SESSION.test(tok)) {
    const row = await AUTH.find(tok)
    const user = row ? (db.users.find(u => u.id === row.userId) ?? null) : null
    if (row && user && !user.disabled) out = { user, row, bearer: !cookie }
  }
  SIGNED.set(req, out)
  return out
}
function sessionOf(req: ReqInfo): Signed | null {
  return SIGNED.get(req) ?? null
}
function readSession(req: ReqInfo): User | null {
  return sessionOf(req)?.user ?? null
}
// A session ended while its request still runs (a logout in a tRPC batch): the calls after it in
// the same request are signed out.
const endedHere = (req: ReqInfo) => SIGNED.set(req, null)
const SWEEP_REQ: ReqInfo = { headers: {}, socket: {} } // what the hourly sweep is audited as: no address
setInterval(() => void sweepSessions(), 3600000).unref()
async function sweepSessions(): Promise<void> {
  try {
    if (API_TOKENS) await GRANTS.sweep()
    for (const r of await AUTH.sweep())
      if (r.kind === 'device')
        audit(SWEEP_REQ, 'auth.device.idle', {
          ok: false,
          uid: r.userId,
          msg: (r.label || 'device') + ', unused ' + DEVICE_IDLE_DAYS + ' days',
          kind: 'device',
          label: r.label,
          otherDevice: true
        })
  } catch (e) {
    console.error('session sweep failed', errMessage(e))
  }
}
// SESSION_SAMESITE=strict keeps the session cookie off every request another site starts.
const SAME_SITE = config.SESSION_SAMESITE === 'strict' ? 'Strict' : 'Lax'
const sessionCookie = (token: string) =>
  `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly;${SECURE} SameSite=${SAME_SITE}`
const clearCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly;${SECURE} SameSite=${SAME_SITE}`

/* ---------- CSRF ---------- */
// SameSite=Lax keeps the session cookie off a genuinely cross-*site* request. It does not keep it
// off a *sibling subdomain*: gym.example.com and anything-else.example.com are the same site, and
// that is the ordinary self-hosting layout — one domain, one reverse proxy, several apps. Nothing
// else in a request was being checked either; readBody() JSON.parse's the body whatever the
// Content-Type claims, so a hostile page could reach the state-changing routes with a form-style
// POST that needs no CORS preflight at all.
//
// So a state-changing request that came from a browser has to come from ORIGIN.
//
// The browser's password routes are deliberately NOT exempt: a cross-site POST that set a cookie
// would let any site sign a visitor's browser in or out behind their back (login CSRF).
//
// Exempt are the connector's OAuth routes (grants.ts), called by the assistant's own server. None
// reads a cookie: the code and verifier, or the token itself, in the body are the credential, and
// a registration (off unless OAUTH_REGISTRATION=on) opens nothing until the owner approves it.
// test/server-csrf-routes.test.js tries every route and holds the list of what is let through.
const CSRF_EXEMPT = new Set(['POST /api/oauth/register', 'POST /api/oauth/token', 'POST /api/oauth/revoke'])
// The phone app's two ways in: it calls them from its own WebView origin, which is never ORIGIN, so
// that origin is let through as well (csrfOk), and no other: only the app calls them from a page.
const DEVICE_ROUTES = new Set(['POST /api/login/device', 'POST /api/register/device'])
// The Capacitor WebView origins of the phone app.
const APP_ORIGINS = new Set(['https://localhost', 'http://localhost'])
// The ways in: the password in the body is the credential, never a Bearer, so a Bearer buys no
// shortcut on them (csrfOk below).
const SIGN_IN_ROUTES = new Set(['POST /api/login/password', 'POST /api/register/password', ...DEVICE_ROUTES])

const originsMatch = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
// Whether a Bearer is the credential that would act on this request: it verifies, and no session
// cookie sits beside it (readSession takes the cookie first, so a cookie is what would act then).
function bearerAuthenticates(req: ReqInfo): boolean {
  return sessionOf(req)?.bearer === true
}
function csrfOk(req: Req, key: string): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true
  if (CSRF_EXEMPT.has(key)) return true
  if (DEVICE_ROUTES.has(key) && req.headers.origin && APP_ORIGINS.has(req.headers.origin)) return true
  // The scoped token's calls: the token in the Authorization header is
  // the only credential they read, and no browser attaches one. Only a request that calls nothing else.
  // Read as it was sent: tRPC decodes the path before it splits the batch, so an encoded comma
  // (`tokenData.put%2Cauth.logoutAll`) hides a second call, and any encoding keeps the check on.
  if (key === 'POST /api/trpc/{path}' && /^token(Data|Food)\.\w+(,token(Data|Food)\.\w+)*$/.test(trpcPath(req.url)))
    return true
  // The paired mobile app authenticates with a Bearer token. A browser never attaches one on its
  // own, so there is no ambient authority for a hostile page to borrow and no origin to check.
  // That holds only when the Bearer is the credential that acts, so it has to authenticate by
  // itself: a header that merely starts with "Bearer " used to switch the check off, and then
  // readSession acted on the session cookie next to it — safe only because the CORS preflight
  // never allows credentials. And it buys nothing on the sign-in routes, where the body carries
  // the credential and a Bearer never is.
  if (!SIGN_IN_ROUTES.has(key) && bearerAuthenticates(req)) return true
  // Sec-Fetch-Site is set by the browser itself and no page can forge it, and it states exactly
  // the property wanted here — more precisely than comparing origins can. 'same-origin' is the
  // app talking to its own backend; a hostile page reports 'cross-site'; a sibling subdomain,
  // the case SameSite=Lax misses entirely, reports 'same-site'. It is also what keeps the Vite
  // dev server working, where the page is on another port and its Origin is legitimately not
  // ORIGIN. Absent on older Safari and on proxies that strip it, hence the fallback below.
  const site = req.headers['sec-fetch-site']
  if (site) return site === 'same-origin' || site === 'none'
  const origin = req.headers.origin
  // No Origin header at all means no browser sent this — curl, a script, a monitoring check.
  // Browsers put an Origin on every state-changing request and a page cannot suppress it, so the
  // forgery this exists to stop always carries one.
  if (!origin) return true
  return originsMatch(origin, ORIGIN)
}

/* ---------- helpers ---------- */
function json(res: Res, code: number, obj: unknown, extraHeaders?: Record<string, string | string[]>): void {
  const body = JSON.stringify(obj)
  const send = () => {
    res.writeHead(code, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    })
    res.end(body)
  }
  // A change this request made is in the database before the client hears of it (saveDb).
  if (saving) void saving.then(send, send)
  else send()
}
// A request the caller got wrong (http-error.ts). The catch-all at the bottom answers it with its
// status, message and code and does not log it: several routes are reachable without a session,
// and a stack trace per malformed body would let anyone fill the container log with noise that
// looks like a crash. Anything else that escapes a handler is still a real 500 and still logged.
// `gzip`: the route takes a body sent with Content-Encoding: gzip (the sync push,
// #1489). The wire cap above still holds, and so does the same cap on what the body unzips to:
// a few KB that would grow past MAX_BODY stop unzipping right there (maxOutputLength) and are a
// 413 like any other big body, so a gzip bomb costs the server 5 MiB at most. Only a route that
// asks, after its session check: a stranger's 5 KB never buys 5 MiB of unzipping. Everywhere
// else, and on any route for a body without the header, nothing changed.
const gunzipBody = (raw: Buffer): Buffer => {
  try {
    return zlib.gunzipSync(raw, { maxOutputLength: MAX_BODY })
  } catch (e) {
    if (errCode(e) === 'ERR_BUFFER_TOO_LARGE') throw new HttpError(413, 'body too large')
    throw new HttpError(400, 'invalid gzip')
  }
}
// What a device last heard of the server, when it says both parts of it.
const heardIn = ({ start, read }: Partial<Heard>): Heard | undefined =>
  start !== undefined && read !== undefined ? { start, read } : undefined

// Throws the 403 or 503 a sync route answers; the caller has already found the session.
function syncGate(user: User) {
  if (!isOwner(user)) throw new HttpError(403, 'only the owner has records')
  const r = recordsOpen() ? recordStore() : null
  if (!r)
    throw new HttpError(503, recordsOn() ? 'records not ready' : 'records off', {
      code: recordsOn() ? 'records-not-ready' : 'records-off'
    })
  return { ...r, user }
}
function readBody(req: Req, { gzip = false } = {}): Promise<Body> {
  return new Promise((resolve, reject) => {
    let size = 0,
      over = false
    const chunks: Buffer[] = []
    req.on('data', (d: Buffer) => {
      size += d.length
      if (over) {
        // The 413 is already on its way. The rest of the upload is read and thrown away rather
        // than the socket destroyed under it: closing with unread bytes on the wire makes the
        // kernel send a reset, and a client (node's own http client included) that hits the
        // reset before it has parsed the answer reports a dropped connection instead of the
        // 413. A client that keeps streaming past twice the cap is not a mistaken one, and is
        // cut off.
        if (size > 2 * MAX_BODY) req.destroy()
        return
      }
      if (size > MAX_BODY) {
        over = true
        chunks.length = 0
        reject(new HttpError(413, 'body too large'))
        return
      }
      chunks.push(d)
    })
    req.on('end', () => {
      if (over) return
      if (!chunks.length) return resolve({})
      // A body has to say it is JSON. The three types a form can send, and the ones a no-cors
      // fetch can send, are exactly the ones that need no CORS preflight; parsing them anyway
      // let another site's form reach any route that reads a body, and on the passkey sign-in
      // that meant setting the victim's session to an account the attacker holds. Every client
      // in the tree already sends application/json (lib/api.ts, sw.js).
      if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '')) {
        return reject(new HttpError(415, 'content-type must be application/json'))
      }
      let raw: Buffer = Buffer.concat(chunks)
      if (gzip) {
        const enc = (req.headers['content-encoding'] || '').trim().toLowerCase()
        if (enc === 'gzip') {
          try {
            raw = gunzipBody(raw)
          } catch (e) {
            return reject(e instanceof Error ? e : new HttpError(400, 'invalid gzip'))
          }
        } else if (enc && enc !== 'identity') {
          return reject(new HttpError(415, 'content-encoding must be gzip or none'))
        }
      }
      let body: unknown
      try {
        body = JSON.parse(raw.toString('utf8'))
      } catch {
        return reject(new HttpError(400, 'invalid json'))
      }
      // Every handler reads fields off the result, so a JSON `null`, string, number or array is
      // as much a client mistake as unparseable text — refused once here rather than dereferenced
      // (and turned into a TypeError) in each route.
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(new HttpError(400, 'invalid json'))
      resolve(body as Body)
    })
    // A browser hanging up mid-body — which is what pagehide does to an in-flight sync — is not
    // the caller getting a request wrong, it is nobody being left to answer. Marked so the
    // catch-all at the bottom says one line instead of a stack trace and a 500 into a dead socket.
    req.on('error', (e: Error) => reject(Object.assign(e, { clientGone: true })))
  })
}
// A caller-supplied field that is meant to be text. String() alone is not safe on a parsed body:
// `{"code":{"toString":1}}` is valid JSON and String() throws on it.
// A number field of a body, read as `+v` reads it. Not an object: `{"toString":1}` is valid JSON and
// Number() throws on it, so an object or a list reads as NaN.
const num = (v: unknown): number => (v !== null && typeof v === 'object' ? NaN : Number(v))
const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

/* ---------- live presence (in-memory) ---------- */
// Clients heartbeat (the `activity` procedure) while a workout is on screen; the reminders read it, so nobody
// is nudged to train mid-workout. Purely ephemeral — never persisted. Expires shortly after the last ping.
interface Presence {
  name: string
  exIdx: number
  exTotal: number
  setsDone: number
  setsTotal: number
  startedAt: number
  updatedAt: number
  hiddenAt?: number
}
const presence = new Map<string, Presence>() // uid -> { name, exIdx, exTotal, setsDone, setsTotal, startedAt, updatedAt, hiddenAt? }
const PRESENCE_TTL = 70000 // ~3.5× the 20s client heartbeat
// A "left" signal with reason `hidden` (the workout page went to the background) marks the row
// away at that moment instead of dropping it. A phone locked between sets keeps the page running
// and heartbeating, and the next heartbeat clears the mark, so the athlete never blinks off the
// list; an iOS home-screen app swiped away sends `hidden` and nothing after it, so it is gone
// this long after instead of the full TTL. Two heartbeat intervals and 5 s: browsers throttle a
// hidden page's timers, so its first heartbeat after the hide can run late, and one late
// heartbeat must not take a locked phone off the list.
const PRESENCE_HIDDEN_GRACE = 45000
// Whether a row counts as "training now". The one place that decides it: the reminders and the
// sweep below both ask here.
const presenceListed = (p: Presence, now: number) =>
  now - p.updatedAt < PRESENCE_TTL && (p.hiddenAt === undefined || now - p.hiddenAt < PRESENCE_HIDDEN_GRACE)
function livePresence(uid: string) {
  const p = presence.get(uid)
  if (!p) return null
  if (!presenceListed(p, Date.now())) {
    presence.delete(uid)
    return null
  }
  const { hiddenAt: _away, ...live } = p // the mark is bookkeeping; callers get the row it always was
  return live
}
setInterval(() => {
  const now = Date.now()
  for (const [k, v] of presence) if (!presenceListed(v, now)) presence.delete(k)
}, 30000).unref()

/* ---------- audit log ---------- */
// Who signed in, who tried and failed, and what an admin changed. One JSON object per line in
// ./data/audit.log, appended and never rewritten in place. It deliberately does not live in
// db.json: that file is rewritten whole on every save, and the login/register handshakes are
// unauthenticated (only the password routes are throttled, below), so an audit trail in there would
// turn one bogus request into a full db.json rewrite. A line torn by a crash costs one event and is
// dropped on read.
//
// On by default. It records strictly less than the instance already holds — every account is in
// the database and every workout is in its records, both readable by any admin — and a security
// feature that ships switched off protects nobody. IP addresses are the exception: off unless you
// ask for them, because they are the one field here that says where somebody physically is.
const { AUDIT_LOG: AUDIT_ON, AUDIT_MAX, AUDIT_DAYS, AUDIT_IP } = config
const auditFile = path.join(DATA, 'audit.log')
let auditSeq = 0 // never reset, not even by a clear — a wiped log leaves a visible id gap
let auditCount = 0

// Which header holds the caller depends on what is in front of the API. CF-Connecting-IP comes
// first because a Cloudflare tunnel does NOT forward the client in X-Forwarded-For — that header
// then only carries the tunnel's own container, which looks like a valid answer and isn't. After
// that, the first entry of X-Forwarded-For is the client and everything behind it is our own hops.
// All three are only as trustworthy as the proxy in front: it has to overwrite them rather than
// pass a client-supplied one through. In 'net' mode only the network survives — enough to tell
// one source from another, not enough to point at a person.
function clientIp(req: ReqInfo): string | null {
  if (AUDIT_IP === 'off') return null
  const raw =
    String(req.headers['cf-connecting-ip'] || '').trim() ||
    (String(req.headers['x-forwarded-for'] || '').split(',')[0] ?? '').trim() ||
    String(req.headers['x-real-ip'] || '').trim() ||
    // Nothing in front at all: the socket peer is the client, and it cannot be forged. Behind
    // the bundled web container a header always wins before this is reached.
    (req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim()
  const ip = raw.replace(/^\[|\]$/g, '').slice(0, 45)
  if (!/^[0-9a-fA-F:.]{3,45}$/.test(ip)) return null // never store a header verbatim
  if (AUDIT_IP === 'full') return ip
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.replace(/\.\d{1,3}$/, '.0/24')
  const g = ip.split(':').filter(Boolean).slice(0, 3).join(':')
  return g ? g + '::/48' : null
}

/** One line of audit.log (audit below). */
interface AuditRow {
  id: number
  ts: number
  ev: string
  ok: boolean
  uid?: string
  name?: string
  tgt?: string
  tname?: string
  msg?: string
  act?: string
  ip?: string
}
function auditLines(): AuditRow[] {
  let text
  try {
    text = fs.readFileSync(auditFile, 'utf8')
  } catch {
    return []
  }
  const rows: AuditRow[] = []
  for (const line of text.split('\n')) {
    if (!line) continue
    // A line this server wrote: only one without an id or an event is left out.
    try {
      const r = JSON.parse(line) as AuditRow | null
      if (r?.id && r.ev) rows.push(r)
    } catch {
      /* torn line */
    }
  }
  return rows
}
// Retention is a cap, not an archive: age first, then the newest AUDIT_MAX of what's left.
function auditKeep(rows: AuditRow[]): AuditRow[] {
  let out = rows
  if (AUDIT_DAYS) {
    const cut = Date.now() - AUDIT_DAYS * DAY_MS
    out = out.filter(r => r.ts >= cut)
  }
  if (AUDIT_MAX && out.length > AUDIT_MAX) out = out.slice(out.length - AUDIT_MAX)
  return out
}
function compactAudit() {
  const rows = auditLines()
  for (const r of rows) if (r.id > auditSeq) auditSeq = r.id
  const keep = auditKeep(rows)
  auditCount = keep.length
  if (keep.length === rows.length) return
  try {
    atomicWrite(auditFile, keep.map(r => JSON.stringify(r)).join('\n') + (keep.length ? '\n' : ''))
  } catch (e) {
    console.error('audit compact failed', errMessage(e))
  }
}

// Settings → Recent sign-ins: the account's last SIGNINS_MAX sign-in events, kept with the
// server's state in the database (core.server_state row "signins"), so a database backup carries
// them and they do not depend on AUDIT_LOG; AUDIT_DAYS ages them out like the log. The address is
// recorded as the audit log records it (AUDIT_IP: off by default), and only for what the caller
// did themselves, never on an event about another device. Wrong passwords in a row fold into one
// entry with a count (`n`, since `first`) and `locked` once they paused the account, so someone
// trying passwords cannot push the owner's own sign-ins out of the list.
const SIGNIN_EVENTS = new Set([
  'auth.password.ok',
  'auth.register.ok',
  'auth.password.fail',
  'auth.proof.fail',
  'auth.password.locked',
  'auth.password.change',
  'auth.logout',
  'auth.logout.all',
  'auth.session.revoke',
  'auth.device.idle',
  'server.password.reset'
])
const SIGNIN_FAILS = new Set(['auth.password.fail', 'auth.proof.fail'])
const SIGNINS_MAX = 50
function recentSignIns(): SignIn[] {
  const list = Array.isArray(db.signins) ? db.signins : []
  if (!AUDIT_DAYS) return list
  const cut = Date.now() - AUDIT_DAYS * DAY_MS
  return list.filter(r => r.ts >= cut)
}
/** What an audit line says about who did what (audit below). */
interface AuditFields {
  ok?: boolean
  user?: User | null
  uid?: string
  name?: string
  target?: { id: string; name?: string }
  msg?: string | undefined
  act?: string | undefined
  kind?: string | undefined
  label?: string | undefined
  otherDevice?: boolean
}
// The line a sign-in adds: when, what, who, from which kind of client, device and address.
function signInRecord(req: ReqInfo, ev: string, uid: string, f: AuditFields, now: number): SignIn {
  const device = f.kind
    ? f.kind === 'device'
    : (req.url || '').split('?')[0]?.endsWith('/device') === true ||
      (req.headers?.authorization || '').startsWith('Bearer ')
  const rec: SignIn = {
    ts: now,
    ev,
    uid,
    ok: f.ok !== false,
    kind: f.kind === 'server' ? 'server' : device ? 'device' : 'browser'
  }
  const label = f.label ?? (device || !req.headers ? '' : browserLabel(req))
  if (label) rec.label = label.slice(0, 60)
  const ip = f.otherDevice ? null : clientIp(req)
  if (ip) rec.ip = ip
  return rec
}
function noteSignIn(req: ReqInfo, ev: string, f: AuditFields): void {
  const uid = f.user?.id || f.uid
  if (!uid) return
  const list = recentSignIns()
  const last = list[list.length - 1]
  const now = Date.now()
  const folds = last?.uid === uid && SIGNIN_FAILS.has(last.ev)
  if (ev === 'auth.password.locked') {
    if (folds) {
      db.signins = list.map(r => (r === last ? { ...r, locked: true } : r))
      void saveDb()
    }
    return
  }
  const rec = signInRecord(req, ev, uid, f, now)
  if (SIGNIN_FAILS.has(ev) && folds && last) {
    rec.n = (last.n || 1) + 1
    rec.first = last.first || last.ts
    if (last.locked) rec.locked = true
    db.signins = [...list.slice(0, -1), rec]
  } else {
    db.signins = [...list, rec].slice(-SIGNINS_MAX)
  }
  void saveDb()
}
// Never throws: a log that can't be written must not break signing in.
function audit(req: ReqInfo, ev: string, f: AuditFields = {}): void {
  if (SIGNIN_EVENTS.has(ev)) {
    try {
      noteSignIn(req, ev, f)
    } catch (e) {
      console.error('sign-in note failed', errMessage(e))
    }
  }
  if (!AUDIT_ON) return
  const rec: AuditRow = { id: ++auditSeq, ts: Date.now(), ev, ok: f.ok !== false }
  if (f.user) {
    rec.uid = f.user.id
    rec.name = (f.user.name || '').slice(0, 40)
  } else {
    if (f.uid) rec.uid = f.uid
    if (f.name) rec.name = f.name.slice(0, 40)
  }
  if (f.target) {
    rec.tgt = f.target.id
    rec.tname = (f.target.name || '').slice(0, 40)
  }
  if (f.msg) rec.msg = f.msg.slice(0, 120)
  // What a failed proof of ownership was guarding: 'password' (the current one, before a change).
  if (f.act) rec.act = f.act.slice(0, 40)
  const ip = clientIp(req)
  if (ip) rec.ip = ip
  try {
    fs.appendFileSync(auditFile, JSON.stringify(rec) + '\n')
  } catch (e) {
    return console.error('audit write failed', errMessage(e))
  }
  // Amortized: a 5000-event cap rewrites the file once per ~1250 events.
  if (AUDIT_MAX && ++auditCount > AUDIT_MAX * 1.25) compactAudit()
}
if (AUDIT_ON) {
  compactAudit() // prune on boot, seed auditSeq/auditCount
  setInterval(compactAudit, 3600000).unref() // honour AUDIT_DAYS on an idle instance too
}

/* ---------- sign-in throttle ---------- */
// The password routes are counted (rate-limit.ts). Their failures are written to the audit log,
// but only a few per address a minute (auditFail below), so a flood of junk cannot push
// everything else out of it. Three counts:
//
//   AUTH_BURST   every request to a counted route, 60 a minute per address. Enough for a
//                household behind one proxy; not enough to run the hash as fast as one client
//                can ask.
//   ADDR_FAILS   wrong passwords per address: 20 free, then a pause of 30 s
//                that doubles up to 15 min.
//   ACCOUNT_FAILS  wrong passwords per *account*, whoever sends them: 5 free, then 1 min
//                doubling up to 1 h, forgotten after a day without one or on the next success.
//                Kept in Postgres, so a restart does not lift it (keepLockout below).
//                This is the one that protects the password: an address is cheap to change, an
//                account is not.
//
// A password check is counted against the name and the address the moment it starts, not when
// its answer comes back (passwordAttempt below): the hash takes tens of milliseconds, and counting
// afterwards let a burst sent at once be checked in full under a single allowance.
//
// Behind a proxy every request can come from the same address (the bundled web container passes
// the real one on; a second proxy in front of it may not). Then the per-address counts act for
// the whole instance: one client can pause *password* sign-in for everybody for a while, and the
// per-name pause is what still protects each password.
const AUTH_BURST = createWindow({ max: 60, windowMs: 60000 })
const ADDR_FAILS = createBackoff({ free: 20, baseMs: 30000, maxMs: 15 * 60000, forgetMs: 3600000 })
const ACCOUNT_FAILS = createBackoff({
  free: 5,
  baseMs: 60000,
  maxMs: 3600000,
  forgetMs: DAY_MS,
  // At most one per profile with a password, so this cannot grow without bound.
  keep: k => k.startsWith('acct:') && hasPassword(db.users.find(u => u.id === k.slice(5))),
  onChange: () => keepLockout()
})
// The account's count and pause outlive a restart (#100): they are kept in core.server_state as
// `throttle`, written when they change and read back here. One owner, so one small row.
function keepLockout(): void {
  const snap = ACCOUNT_FAILS.snapshot(k => k.startsWith('acct:'))
  const next = Object.keys(snap).length ? snap : undefined
  if (JSON.stringify(next) === JSON.stringify(db.throttle)) return
  if (next) db.throttle = next
  else delete db.throttle
  void saveDb()
}
ACCOUNT_FAILS.load(db.throttle)
setInterval(() => {
  AUTH_BURST.sweep()
  ADDR_FAILS.sweep()
  ACCOUNT_FAILS.sweep()
}, 60000).unref()

const THROTTLED: Record<string, string> = {
  'POST /api/login/password': 'password',
  'POST /api/login/device': 'password',
  'POST /api/register/password': 'signup',
  'POST /api/register/device': 'signup',
  'POST /api/account/password': 'password'
}

// Which address the throttle counts against. Unlike clientIp() above, which only labels a log
// line, this decides who is refused, so a header is believed only when TRUST_PROXY says the API
// sits behind a proxy that sets it. X-Forwarded-For is read from the right: the last entry is
// the one the trusted proxy added, anything before it is whatever the client claimed. An IPv6
// client is counted by its /64, which is what one household or one VPS is handed — counting the
// full address would give an attacker 2^64 fresh starts.
function limitAddress(req: ReqInfo): string {
  const sock = req.socket?.remoteAddress || ''
  let raw = sock
  if (TRUST_PROXY) {
    const xff = String(req.headers['x-forwarded-for'] || '')
      .split(',')
      .map(v => v.trim())
      .filter(Boolean)
    raw =
      String(req.headers['cf-connecting-ip'] || '').trim() ||
      xff[xff.length - 1] ||
      String(req.headers['x-real-ip'] || '').trim() ||
      sock
  }
  raw = raw.replace(/^\[|\]$/g, '')
  const g = ipv6Groups(raw.toLowerCase())
  if (g) {
    const [g6 = 0, g7 = 0] = g.slice(6)
    if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return `${g6 >> 8}.${g6 & 255}.${g7 >> 8}.${g7 & 255}`
    return (
      g
        .slice(0, 4)
        .map(x => x.toString(16))
        .join(':') + '::/64'
    )
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) ? raw : 'unknown'
}
function tooMany(res: Res, secs: number): void {
  const e = tooManyError(secs)
  json(res, 429, e.body(), e.headers)
}
const tooManyError = (secs: number, what = 'attempts') =>
  new HttpError(429, `too many ${what}, try again later`, {
    code: 'locked',
    extra: { retryAfter: secs },
    headers: { 'Retry-After': String(secs) }
  })
// A failure on a route anyone can call without a session (password sign-in and sign-up)
// is audited like any other, but only the first few per address and event a minute, and only so
// many from everybody together. The log keeps the newest AUDIT_MAX rows, so without this a few
// thousand junk requests pushed every sign-in, admin action and deletion out of it in seconds. Nobody is refused anything here: what is
// dropped is a row that says the same thing as the ten before it.
const FAIL_AUDIT = createWindow({ max: 10, windowMs: 60000 })
const FAIL_AUDIT_ALL = createWindow({ max: 120, windowMs: 60000 })
// A refused token (tokenAuth) can come from the public address (docs/MCP_REMOTE.md), all of them
// through the MCP container, so from one address here: ten a minute would still turn the whole log
// over (AUDIT_MAX) within half a day. Fifty a day say as much.
const TOKEN_FAIL_AUDIT = createWindow({ max: 50, windowMs: DAY_MS })
setInterval(() => {
  FAIL_AUDIT.sweep()
  FAIL_AUDIT_ALL.sweep()
}, 60000).unref()
function auditFail(req: ReqInfo, ev: string, f: AuditFields): void {
  if (FAIL_AUDIT.take(ev + '|' + limitAddress(req)) || FAIL_AUDIT_ALL.take(ev)) return
  if (ev === 'auth.token.fail' && TOKEN_FAIL_AUDIT.take(ev)) return
  audit(req, ev, f)
}

/* ---------- scoped tokens (tokens.ts) ---------- */
// API_TOKENS=off takes the routes away (404). MCP=on tells the app a /mcp endpoint is served next
// to it (the mcp container, docs/MCP_REMOTE.md), so Settings can show its address.
const { API_TOKENS, MCP: MCP_ON } = config
// Per token: reads a minute and writes an hour. A client looping on a tool meets these long
// before the profile's devices notice it; a refused token is not counted against an address,
// since 256 random bits are nothing to guess, and the MCP container sends every client's request
// from one address (only the audit of failures is throttled, auditFail).
const TOKEN_READS = createWindow({
  max: config.TOKEN_READS_PER_MIN,
  windowMs: 60000
})
const TOKEN_WRITES = createWindow({
  max: config.TOKEN_WRITES_PER_HOUR,
  windowMs: 3600000
})
setInterval(() => {
  TOKEN_READS.sweep()
  TOKEN_WRITES.sweep()
}, 60000).unref()
const tokenActor = (row: Grant) => ({ kind: 'token', id: row.id, name: row.name })
function logToken(uid: string, ev: string, row: Grant): void {
  try {
    shareLog.append(uid, {
      ev,
      actor: { kind: 'self', id: uid, name: '' },
      peer: tokenActor(row),
      msg: Object.entries(row.scopes ?? {})
        .filter(([, v]) => v !== 'off')
        .map(([k, v]) => k + ':' + v)
        .join(' ')
    })
  } catch (e) {
    console.error('share log', errMessage(e))
  }
}
// A look is noted once a day per token and category: the log folds them per day anyway, and a
// client reads before every tool call.
const tokenLooks = new Set<string>()
type TokenAuth = { row: Grant; user: User }
function noteTokenWrite(t: TokenAuth, cat: TokenCategory): void {
  try {
    shareLog.append(t.user.id, { ev: 'token.write', actor: tokenActor(t.row), cat })
  } catch (e) {
    console.error('share log', errMessage(e))
  }
}
/** The owner's day, for the usage counts: they come with the device's own days. */
const usageDay = (user: User): string => today(zoneOf(readState(user.id)) ?? 'UTC')
function noteTokenRead(t: TokenAuth, cats: TokenCategory[]): void {
  const day = today('UTC')
  for (const cat of cats) {
    const k = `${t.row.id}|${cat}|${day}`
    if (tokenLooks.has(k)) continue
    if (tokenLooks.size > 20000) tokenLooks.clear()
    tokenLooks.add(k)
    try {
      shareLog.noteAccess(t.user.id, tokenActor(t.row), cat)
    } catch (e) {
      console.error('share log', errMessage(e))
    }
  }
}
// The token a request carries, and its profile; throws the 401 (or 429) otherwise. Only the
// token routes ask this: a token is never a session. Either a scoped token (`ogt_`, Settings) or
// a connected assistant's access token (`oat_`), both checked by Better Auth (grants.ts).
async function tokenAuth(req: ReqInfo): Promise<TokenAuth> {
  const auth = req.headers.authorization || ''
  const tok = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  const row = tok.startsWith(KEY_PREFIX)
    ? await GRANTS.findKey(tok)
    : tok.startsWith(ACCESS_PREFIX)
      ? await GRANTS.findAccess(tok)
      : null
  const user = row && db.users.find(u => u.id === row.userId)
  if (!row || !user || user.disabled) {
    auditFail(req, 'auth.token.fail', { ok: false, msg: tok ? 'token-invalid' : 'no-token' })
    throw new HttpError(401, 'token not accepted', {
      code: 'token-invalid',
      headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' }
    })
  }
  // Every request spends the per-minute budget, a write too (its own hourly one comes on top,
  // once it would change something).
  const wait = TOKEN_READS.take(row.id)
  if (wait) throw tooManyError(wait)
  return { row, user }
}

// The profile a token reads and writes, read from the records as it is now, and the cursor it was
// read at (the token's revision); throws the 503 while the records are not ready.
// A profile with no records yet, or a token that is not the owner's, has none.
async function tokenProfile(t: TokenAuth) {
  const r = recordsOpen() ? recordStore() : null
  if (!r) throw new HttpError(503, 'records not ready', { code: 'records-not-ready' })
  if (t.user?.id !== ownerId()) return { r, S: null, rev: 0 }
  const rev = await r.mod.settledCursor(r.db)
  const S = rev && (await r.mod.hasProfile(r.db)) ? await r.mod.loadProfile(r.db) : null
  return { r, S, rev }
}

/* ---------- the owner's password (docs/ARCHITECTURE.md) ---------- */
// One profile per server, and its password is the one way in: a browser trades it for a session
// cookie, the phone app for a device token (auth.ts). Hashing and the policy live in
// password.ts, the throttle above. The name is not asked at sign-in, since there is only one
// profile to sign in to; an older app that still sends one is not refused for it.
const hasPassword = (u: User | null | undefined): boolean => typeof u?.pw?.h === 'string'
const acctKey = (u: User) => 'acct:' + u.id
// The profile the server belongs to, whatever its flags say: the one with a password.
const theOwner = (): User | null =>
  db.users.find(u => u.id === ownerId() && hasPassword(u)) ?? db.users.find(hasPassword) ?? null
const publicUser = (u: User) => ({ id: u.id, name: u.name, admin: isAdmin(u), ...(isOwner(u) ? { owner: true } : {}) })
const POLICY_ERRORS: Record<string, string> = {
  'too-short': `the password needs at least ${MIN_LENGTH} characters`,
  'too-long': `the password can have at most ${MAX_LENGTH} characters`,
  'too-common': 'this password is too easy to guess'
}
const policyError = (res: Res, problem: string) => json(res, 400, { error: POLICY_ERRORS[problem], code: problem })
const WRONG = { error: 'wrong password', code: 'bad-credentials' }

// Every session, device token, scoped token and assistant connection of the account ends: the
// rows go, and the version the scoped tokens and OAuth grants carry moves on.
async function endEverySession(user: User, keepId: string | null = null): Promise<void> {
  user.sv = (user.sv || 0) + 1
  for (const r of await GRANTS.revoke(user.id)) logToken(user.id, 'token.end', r)
  // A lost device stops getting this account's reminders and rest alerts too.
  if (!keepId) db.subs = db.subs.filter(s => s.userId !== user.id)
  presence.delete(user.id)
  await AUTH.revokeAll(user.id, keepId)
}

// A new password ends every other session of the account. Always a new record, never an edit of
// the old one: a check still running against the old one tells the two apart by that.
// Better Auth's copy first, the one sign-in checks: should it fail, nothing has changed. One write
// at a time (pwWrites), so a sign-in's rehash cannot land after a change and put the old password
// back.
let pwWrites: Promise<unknown> = Promise.resolve()
function pwWrite<T>(f: () => Promise<T>): Promise<T> {
  const run = pwWrites.then(f, f)
  pwWrites = run.catch(() => {})
  return run
}
async function setPassword(user: User, h: string, keepId: string | null = null): Promise<void> {
  await pwWrite(async () => {
    await AUTH.setPassword(user.id, h)
    user.pw = { h, set: new Date().toISOString() }
  })
  await endEverySession(user, keepId)
}

// One password check against the account key `k`, counted as a failure for it and for the
// caller's address before it runs, so that checks sent side by side cannot all start under the
// same allowance (see the throttle above). Answers 429 itself and returns null when either is
// paused. The caller settles it once: failed() for a wrong password, ok() for a right one,
// void() when the answer says nothing against the password (the queue was full, or the password
// changed while it was being checked).
function passwordAttempt(req: ReqInfo, res: Res, k: string) {
  const addr = 'password|' + limitAddress(req)
  const wait = ACCOUNT_FAILS.retryAfter(k) || ADDR_FAILS.retryAfter(addr)
  if (wait) {
    tooMany(res, wait)
    return null
  }
  const byName = ACCOUNT_FAILS.attempt(k)
  const byAddr = ADDR_FAILS.attempt(addr)
  const settle = () => {
    byName.undo()
    byAddr.undo()
  }
  return {
    // Better Auth's sign-in (auth.ts), which checks the password: what it gives back, or null
    // for a wrong one.
    async run<T>(f: () => Promise<T | null>): Promise<T | null> {
      try {
        return await f()
      } catch (e) {
        settle()
        throw e
      }
    },
    async verify(pw: string, stored: string | undefined): Promise<boolean> {
      // Longer than any password that can be set: wrong, without hashing a megabyte to find out.
      try {
        return passwordLength(pw) <= MAX_LENGTH && (await verifyPassword(pw, stored))
      } catch (e) {
        settle()
        throw e
      }
    },
    failed(
      user: User | null,
      msg: string,
      { ev = 'auth.password.fail', act, kind, label }: { ev?: string; act?: string; kind?: string; label?: string } = {}
    ): void {
      byName.keep()
      byAddr.keep()
      audit(req, ev, user ? { ok: false, user, msg, act, kind, label } : { ok: false, msg: 'no-owner', act })
      if (byName.lock) audit(req, 'auth.password.locked', user ? { ok: false, user } : { ok: false })
      if (byAddr.lock) audit(req, 'auth.throttled', { ok: false, msg: 'password' })
    },
    ok() {
      ACCOUNT_FAILS.clear(k)
      byAddr.undo()
    },
    void: settle
  }
}

// What a sign-in or sign-up hands back: a cookie for a browser, or for the phone app (the
// /device routes) a device token in the body, named by the `label` it sends, and no cookie.
async function signedIn(
  req: ReqInfo,
  res: Res,
  user: User,
  made: { token: string; session: AuthSession },
  ev: string
): Promise<void> {
  const row = made.session
  await AUTH.cap(user.id)
  // A browser that signs in over a session it already holds gets a fresh token, and the old one
  // ends here rather than lingering as a second valid session nobody sees in use.
  const old = sessionOf(req)
  if (row.kind === 'browser' && old && !old.bearer) await AUTH.revoke(old.user.id, old.row.id)
  audit(req, ev, { user, msg: row.kind, kind: row.kind, label: row.label })
  if (row.kind === 'device') return json(res, 200, { user: publicUser(user), token: made.token })
  json(res, 200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(made.token) })
}
// What a new session is called in Settings → Devices: the label the phone app sends, or for a
// browser a name from its user agent.
const sessionKind = (req: ReqInfo, body: Body, device: boolean) =>
  device
    ? { kind: 'device' as const, label: cleanLabel(body.label) || 'Phone' }
    : { kind: 'browser' as const, label: browserLabel(req), userAgent: req.headers['user-agent'] }
// A first name for a browser session in the list, from its user agent. Product names only.
function browserLabel(req: ReqInfo): string {
  const s = req.headers['user-agent'] || ''
  const os = /Android/.test(s)
    ? 'Android'
    : /iPhone|iPad/.test(s)
      ? 'iOS'
      : /CrOS/.test(s)
        ? 'ChromeOS'
        : /Macintosh|Mac OS X/.test(s)
          ? 'Mac'
          : /Windows/.test(s)
            ? 'Windows'
            : /Linux/.test(s)
              ? 'Linux'
              : ''
  const browser = /Edg(e|A|iOS)?\//.test(s)
    ? 'Edge'
    : /Firefox\/|FxiOS/.test(s)
      ? 'Firefox'
      : /Chrome\/|CriOS/.test(s)
        ? 'Chrome'
        : /Safari\//.test(s)
          ? 'Safari'
          : ''
  return [browser, os].filter(Boolean).join(' · ')
}

async function login(req: Req, res: Res, device: boolean): Promise<void> {
  const body = await readBody(req)
  const pw = typeof body.password === 'string' ? body.password : ''
  if (!pw) return json(res, 400, { error: 'password required', code: 'missing' })
  const user = theOwner()
  const check = passwordAttempt(req, res, user ? acctKey(user) : 'acct:none')
  if (!check) return
  const rec = user?.pw
  // Better Auth checks the password and makes the session. With no owner yet the check still runs
  // (against nothing), so the answer takes as long.
  const made =
    user && rec
      ? await check.run(() => AUTH.signIn(user.id, pw, sessionKind(req, body, device)))
      : (await check.verify(pw, undefined), null)
  if (!made || !user || !rec) {
    check.failed(user, 'bad-password')
    return json(res, 401, WRONG)
  }
  // Right for the password read before the await, which a change may have replaced since: a
  // session made now would outlive the "signed out everywhere" that came with the new one.
  const still = () => theOwner() === user && user.pw === rec
  const undo = async () => {
    await AUTH.revoke(user.id, made.session.id)
  }
  if (!still()) {
    check.void()
    await undo()
    return json(res, 401, WRONG)
  }
  if (user.disabled) {
    check.void()
    await undo()
    audit(req, 'auth.password.fail', { ok: false, user, msg: 'account-disabled' })
    return json(res, 403, { error: 'this account has been disabled', code: 'disabled' })
  }
  check.ok()
  // A hash made with older parameters is replaced now, while the password is at hand.
  if (needsRehash(rec.h)) {
    try {
      const h = await hashPassword(pw)
      await pwWrite(async () => {
        if (!still()) return
        await AUTH.setPassword(user.id, h)
        rec.h = h
        void saveDb()
      })
    } catch (e) {
      if (!(e instanceof BusyError)) throw e
    }
    if (!still()) {
      await undo()
      return json(res, 401, WRONG)
    }
  }
  await signedIn(req, res, user, made, 'auth.password.ok')
}

// The server's first start: the owner is made with a name and a password. Open only while the
// server has no profile (signupClosed), checked again after the hash.
async function register(req: Req, res: Res, device: boolean): Promise<void> {
  const body = await readBody(req)
  const name = text(body.name).trim().slice(0, 40)
  if (!name) return json(res, 400, { error: 'name required', code: 'missing' })
  if (signupClosed(req, res)) return
  const problem = passwordProblem(body.password, name)
  if (problem) return policyError(res, problem)
  const h = await hashPassword(body.password)
  if (signupClosed(req, res)) return
  const created = new Date().toISOString()
  const user: User = { id: crypto.randomBytes(12).toString('base64url'), name, created, pw: { h, set: created } }
  claimOwner(req, user)
  // No await from the check above to here: two sign-ups racing each other cannot both win.
  db.users.push(user)
  void saveDb()
  await AUTH.syncUsers([user])
  await signedIn(req, res, user, await AUTH.createSession(user.id, sessionKind(req, body, device)), 'auth.register.ok')
}

const passwordRoutes: Record<string, Route> = {
  'POST /api/login/password': (req, res) => login(req, res, false),
  'POST /api/login/device': (req, res) => login(req, res, true),
  'POST /api/register/password': (req, res) => register(req, res, false),
  'POST /api/register/device': (req, res) => register(req, res, true),

  // A new password, with the current one as proof: a session alone may be a cookie someone walked
  // off with. Every other session and device token ends; this one carries on.
  'POST /api/account/password': async (req, res) => {
    const s = sessionOf(req)
    if (!s) return json(res, 401, { error: 'not signed in' })
    const { user } = s
    const body = await readBody(req)
    const problem = passwordProblem(body.next, user.name)
    if (problem) return policyError(res, problem)
    const current = typeof body.current === 'string' ? body.current : ''
    if (!current) return json(res, 403, { error: 'enter your current password', code: 'current-required' })
    const check = passwordAttempt(req, res, acctKey(user))
    if (!check) return
    const rec = user.pw
    if (!(await check.verify(current, rec?.h))) {
      check.failed(user, 'bad-current', {
        ev: 'auth.proof.fail',
        act: 'password',
        kind: s.row.kind,
        label: s.row.label
      })
      return json(res, 403, { error: 'your current password is not right', code: 'current-wrong' })
    }
    if (user.pw !== rec) {
      check.void()
      return json(res, 403, { error: 'your current password is not right', code: 'current-wrong' })
    }
    check.ok()
    const h = await hashPassword(body.next)
    // Everything above awaited: "sign out everywhere" may have ended this session meanwhile.
    if ((await resolveSession(req))?.row.id !== s.row.id) return json(res, 401, { error: 'not signed in' })
    await setPassword(user, h, s.row.id)
    void saveDb()
    audit(req, 'auth.password.change', { user, kind: s.row.kind, label: s.row.label })
    json(res, 200, { ok: true })
  }
}

/* ---------- lockout: a new password from the server itself (recover.js) ---------- */
// The owner who forgot the password runs recover.js where the server runs; it asks for a new
// password and hands it over the admin socket (admin-socket.ts). Being able to run a command in
// the container is the proof. Every session ends, as with any new password.
async function resetPassword(
  req: ReqInfo,
  user: User,
  pw: string
): Promise<{ ok: true } | { error: string | undefined; code: string }> {
  const problem = passwordProblem(pw, user.name)
  if (problem) return { error: POLICY_ERRORS[problem], code: problem }
  const h = await hashPassword(pw)
  await setPassword(user, h)
  ACCOUNT_FAILS.clear(acctKey(user))
  void saveDb()
  audit(req, 'server.password.reset', { user, msg: 'recover.js', kind: 'server' })
  return { ok: true }
}

/* ---------- photos & videos of custom exercises (src/services/api/media.ts) ---------- */
// One photo, GIF or short video per custom exercise, stored per profile and named by its sha256.
// The state only ever carries a small ref; the bytes arrive and leave through the routes below.
// MEDIA_UPLOADS=0 takes the routes and the system.config block away, but the store is created
// either way: an admin deleting a profile must still remove files uploaded while it was on.
const MEDIA_LIMITS = mediaLimits(config)
const MEDIA_ON = MEDIA_LIMITS.enabled
const MEDIA = createMediaStore({ dir: path.join(DATA, 'uploads'), limits: MEDIA_LIMITS, readState, kept: foodPictures })
// Starts (or stops) the grace clock of every stored file the profile stopped (or started)
// referencing, after every read of it from the records. Bookkeeping only.
onProfile(c => {
  const uid = ownerId()
  if (!MEDIA_ON || !uid) return
  try {
    MEDIA.noteState(uid, c.S)
  } catch (e) {
    console.error('media noteState', e)
  }
})
// Leftovers of uploads the previous process was receiving when it stopped.
try {
  MEDIA.cleanTmp()
} catch (e) {
  console.error('media: boot cleanup failed', errMessage(e))
}
// Per profile, not per address: every upload is signed in, and behind a proxy one address can be
// a whole household. The hourly budget is generous (an import of a backup re-uploads everything
// at once); the two-in-flight cap in media.ts is what keeps one phone from holding many sockets.
const MEDIA_BURST = createWindow({ max: MEDIA_LIMITS.uploadsPerHour, windowMs: 3600000 })
// Deleting everything unreferenced is what "Reset everything" does; ten an hour is plenty.
const MEDIA_SWEEPS = createWindow({ max: 10, windowMs: 3600000 })
// Uid -> until when its throttle has already been recorded, so a client hammering a closed
// window writes one audit line per window, not one per request.
const mediaThrottleNoted = new Map<string, number>()
setInterval(() => {
  MEDIA_BURST.sweep()
  MEDIA_SWEEPS.sweep()
  for (const [k, until] of mediaThrottleNoted) if (until < Date.now()) mediaThrottleNoted.delete(k)
}, 600000).unref()
// Every one of these makes the server send pushes, one per subscription of the account. A
// person taps "send test" a few times and starts a rest after each set; a loop does neither.
const PUSH_TESTS = createWindow({ max: 10, windowMs: 600000 })
const REST_TIMER_SETS = createWindow({ max: 60, windowMs: 60000 })
setInterval(() => {
  PUSH_TESTS.sweep()
  REST_TIMER_SETS.sweep()
}, 600000).unref()
type Window = ReturnType<typeof createWindow>
function pushThrottle(win: Window, user: User): void {
  const wait = win.take(user.id)
  if (wait) throw tooManyError(wait, 'requests')
}
function mediaThrottle(req: ReqInfo, user: User, win: Window): void {
  const wait = win.take(user.id)
  if (!wait) return
  if ((mediaThrottleNoted.get(user.id) || 0) < Date.now()) {
    mediaThrottleNoted.set(user.id, Date.now() + wait * 1000)
    audit(req, 'media.throttled', { ok: false, user, msg: win === MEDIA_SWEEPS ? 'sweep' : 'upload' })
  }
  throw new MediaError(429, 'locked', { retryAfter: wait }, { 'Retry-After': String(wait) })
}
// Removes files that no profile's readable state has referenced for MEDIA_GC_GRACE_DAYS. Only
// profiles in db.json are swept, and only when their state parses (see media.ts for why a
// missing anything never means "delete"). First pass a few minutes after boot, so an instance
// that is redeployed more often than hourly still gets one.
async function mediaSweepAll() {
  await readFoodPictures()
  try {
    const r = MEDIA.sweepAll({ uids: db.users.map(u => u.id) })
    if (r.removed || r.tmp)
      console.log(
        `media: swept ${r.removed} unreferenced file(s), ${(r.freedBytes / 1048576).toFixed(1)} MB, ${r.tmp} stale upload(s)`
      )
  } catch (e) {
    console.error('media: sweep failed', e)
  }
}
if (MEDIA_ON) {
  setInterval(() => void mediaSweepAll(), 3600000).unref()
  setTimeout(() => void mediaSweepAll(), 5 * 60000).unref()
}

// A stored file, streamed. The headers are the point: the bytes were chosen by a user, so the
// answer must never be something a browser would run. The Content-Type comes from the sniffed
// extension (never text/* or SVG), nosniff stops a browser second-guessing it, the sandbox CSP
// neuters it even if opened as a page, CORP keeps other sites from embedding it, and no-store
// keeps a copy out of the HTTP cache — the app's own media store is the only client cache, and
// an HTTP-cache copy would outlive the sign-out purge. No Range and no ETag: nothing asks.
async function sendMediaFile(res: Res, f: NonNullable<ReturnType<typeof MEDIA.file>>, hash: string): Promise<void> {
  let fd
  try {
    fd = fs.openSync(f.path, 'r')
  } catch {
    throw new MediaError(404, 'media-missing')
  } // swept between the lookup and here
  const size = fs.fstatSync(fd).size
  res.writeHead(200, {
    'Content-Type': f.mime,
    'Content-Length': String(size),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Disposition': `inline; filename="${hash}.${f.ext}"`,
    'X-Robots-Tag': 'noindex',
    // The paired phone reads the length before the body to refuse an oversized answer; it is
    // CORS-safelisted already, this only spells it out for older WebViews.
    'Access-Control-Expose-Headers': 'Content-Length'
  })
  try {
    await pipeline(fs.createReadStream(f.path, { fd }), res)
  } catch {
    // the path is not opened again: fd is
    res.destroy()
  } // the client went away mid-download; nothing left to answer
}

// GHSA-699c-6p5r-q574: a device sends the account it means a media request for. A sync started
// under A that is still sending after this browser signed in as B (another tab) must not land in
// B's folder. Without the header the session alone decides.
const ACCOUNT_HEADER = 'x-forklift-account'
const wrongAccount = (req: ReqInfo, user: User) => {
  const want = req.headers[ACCOUNT_HEADER]
  return typeof want === 'string' && want !== '' && want !== user.id
}
const ACCOUNT_MISMATCH = { error: 'signed in as another account now', code: 'account-mismatch' }

const mediaRoutes: Record<string, Route> = {
  // The raw bytes of one file, named by the sha256 the client computed. media.ts checks the
  // hash, the magic bytes, the caps, the quota and the free disk; this route only adds the
  // session and the hourly budget.
  'PUT /api/media/{hash}': async (req, res) => {
    const user = readSession(req)
    if (!user) {
      MEDIA.discard(req)
      return json(res, 401, { error: 'not signed in' })
    }
    if (wrongAccount(req, user)) {
      MEDIA.discard(req)
      return json(res, 409, ACCOUNT_MISMATCH)
    }
    try {
      mediaThrottle(req, user, MEDIA_BURST)
    } catch (e) {
      MEDIA.discard(req)
      throw e
    }
    req.allowSlowBody?.() // a signed-in upload within its budget may take the half hour
    const r = await MEDIA.receive(user.id, req.mediaHash ?? '', req)
    json(res, r.status, r.body)
  },
  'GET /api/media/{hash}': async (req, res) => {
    const user = readSession(req)
    if (!user) return json(res, 401, { error: 'not signed in' })
    // Only ever the caller's own folder: another profile's file is exactly as missing as one
    // that was never uploaded.
    const hash = req.mediaHash ?? ''
    const f = MEDIA.file(user.id, hash)
    if (!f) throw new MediaError(404, 'media-missing')
    await sendMediaFile(res, f, hash)
  },
  // Which of these the server does not have, so a device uploads only those. Answered from the
  // in-memory list of the caller's own folder.
  'POST /api/media/missing': async (req, res) => {
    const user = readSession(req)
    if (!user) return json(res, 401, { error: 'not signed in' })
    const body = await readBody(req)
    if (wrongAccount(req, user)) return json(res, 409, ACCOUNT_MISMATCH)
    const hashes = body.hashes
    if (
      !Array.isArray(hashes) ||
      hashes.length > 1000 ||
      !hashes.every(h => typeof h === 'string' && HASH_RE.test(h))
    ) {
      throw new MediaError(400, 'bad-request', {
        error: 'hashes must be a list of at most 1000 lowercase sha256 hex strings'
      })
    }
    json(res, 200, MEDIA.missing(user.id, hashes))
  },
  // "Reset everything": every file the caller's current state does not reference goes now,
  // without the grace. A state that cannot be read removes nothing.
  'POST /api/media/sweep': async (req, res) => {
    const user = readSession(req)
    if (!user) return json(res, 401, { error: 'not signed in' })
    await readBody(req)
    mediaThrottle(req, user, MEDIA_SWEEPS)
    await readFoodPictures()
    const r = MEDIA.sweep(user.id, { graceMs: 0 })
    audit(req, 'media.sweep', {
      user,
      msg: `${r.removed} file(s), ${(r.freedBytes / 1048576).toFixed(1)} MB${r.skipped ? ', state unreadable' : ''}`
    })
    json(res, 200, { removed: r.removed, freedBytes: r.freedBytes, usage: MEDIA.usage(user.id) })
  }
}

/* ---------- routes ---------- */
// A health check that only proves the port answers is the one that lies on the day it matters:
// a full disk, or a bind mount that came back read-only, leaves every write path in here broken
// — no sync, no sign-in, no audit line — while the process sits there perfectly alive and the
// container stays "healthy". So the check writes: one empty file under DATA, removed again.
// Cheap next to what it proves, and it is the same directory every real write goes to.
// One probe per window, not one per request: this route is unauthenticated, so a create and an
// unlink on every call is a disk write anyone who can reach the port may ask for as fast as they
// like. The container polls every five minutes (deploy/docker/api.Dockerfile), so a five-second window is free
// to the check that matters and caps a flood at one probe per five seconds. The cost is that a
// poll can be up to five seconds stale — a mount that went read-only a second ago still reads
// healthy, and the poll after that does not.
const DATA_PROBE_MS = 5000
let dataProbe = { at: 0, ok: false }
function dataWritable(): boolean {
  const now = Date.now()
  if (dataProbe.at && now - dataProbe.at < DATA_PROBE_MS) return dataProbe.ok
  const probe = path.join(DATA, '.health-' + process.pid)
  let ok
  try {
    fs.writeFileSync(probe, '')
    ok = true
  } catch (e) {
    console.error('health: cannot write to', DATA + ':', errMessage(e))
    ok = false
  } finally {
    try {
      fs.unlinkSync(probe)
    } catch {
      /* never got created */
    }
  }
  dataProbe = { at: now, ok }
  return ok
}

/* ---------- the MCP connector's OAuth (grants.ts, docs/MCP_REMOTE.md) ---------- */
// The addresses are set with the sign-in, above (OAUTH_ORIGIN, PUBLIC_ORIGIN, MCP_RESOURCE).
// A sign-in waiting on the consent page: Better Auth's signed request, by the id in the page's
// address. Ten minutes, as the request itself.
const oauthPending = new Map<string, { query: string; at: number }>()
const PENDING_MS = 10 * 60000
// A form body, the way RFC 6749 sends the token request (JSON taken too), at most 16 KB.
function readForm(req: Req): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (d: Buffer) => {
      size += d.length
      if (size > 16384) {
        reject(new HttpError(413, 'body too large'))
        req.destroy()
        return
      }
      chunks.push(d)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (/json/i.test(req.headers['content-type'] || '')) {
        try {
          const o: unknown = JSON.parse(raw || '{}')
          return resolve(
            new URLSearchParams(Object.entries(o as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
          )
        } catch {
          return resolve(new URLSearchParams())
        }
      }
      resolve(new URLSearchParams(raw))
    })
    req.on('error', reject)
  })
}
const redirectTo = (res: Res, location: string) => {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' })
  res.end()
}
const oauthJson = (res: Res, status: number, body: unknown) => {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Pragma: 'no-cache'
  })
  res.end(JSON.stringify(body))
}
// Registering a client and starting a sign-in need no session: a budget per address, so nobody
// can fill the waiting sign-ins or have the server fetch one metadata document after another. The
// token and revoke endpoints get one too: they are the ones a public address exposes.
const OAUTH_ANON = createWindow({ max: config.OAUTH_ANON_PER_MIN, windowMs: 60000 })
setInterval(() => OAUTH_ANON.sweep(), 60000).unref()
const oauthBudget = (req: ReqInfo, res: Res) => {
  const wait = OAUTH_ANON.take(limitAddress(req))
  if (wait) tooMany(res, wait)
  return !wait
}
// `Authorization: Basic` as a client id and secret, or null.
function basicClient(header: string | undefined): { id: string; secret: string } | null {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec((header || '').trim())
  if (!m) return null
  try {
    const s = Buffer.from(m[1] ?? '', 'base64').toString('utf8')
    const i = s.indexOf(':')
    const id = decodeURIComponent(i < 0 ? s : s.slice(0, i))
    return id ? { id, secret: i < 0 ? '' : decodeURIComponent(s.slice(i + 1)) } : null
  } catch {
    return null
  }
}
// The session token the browser asking sent (the cookie, or the phone's bearer), when it is one.
function sessionToken(req: ReqInfo): string | null {
  if (!sessionOf(req)) return null
  const auth = req.headers.authorization || ''
  return cookieToken(req) || (auth.startsWith('Bearer ') ? auth.slice(7).trim() : null)
}
const DOCS = 'https://github.com/effcamp/openForkLift/blob/main/docs/MCP_REMOTE.md'
function authServerMetadata() {
  return {
    issuer: PUBLIC_ORIGIN,
    // The one step in the owner's own browser: on the app's address, which may be VPN only.
    authorization_endpoint: `${OAUTH_ORIGIN}/api/oauth/authorize`,
    token_endpoint: `${PUBLIC_ORIGIN}/api/oauth/token`,
    revocation_endpoint: `${PUBLIC_ORIGIN}/api/oauth/revoke`,
    ...(config.OAUTH_REGISTRATION ? { registration_endpoint: `${PUBLIC_ORIGIN}/api/oauth/register` } : {}),
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    // offline_access listed so Claude asks for it and gets a refresh token (its connector docs).
    scopes_supported: ALL_SCOPES,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: DOCS
  }
}
const protectedResourceMetadata = () => ({
  resource: MCP_RESOURCE,
  authorization_servers: [PUBLIC_ORIGIN],
  scopes_supported: ALL_SCOPES,
  bearer_methods_supported: ['header'],
  resource_name: 'ForkLift',
  resource_documentation: DOCS
})
/* Discovery under BASE_PATH (RFC 8414 / 9728 path insertion): /.well-known/<doc>/gym and
   /.well-known/oauth-protected-resource/gym/mcp are the same documents as at the root. The web
   container strips the prefix from /gym/.well-known/... itself. */
function wellKnownPath(p: string): string {
  if (!APP_BASE || !p.startsWith('/.well-known/')) return p
  for (const doc of ['oauth-authorization-server', 'openid-configuration', 'oauth-protected-resource']) {
    const at = '/.well-known/' + doc + APP_BASE
    if (p === at) return '/.well-known/' + doc
    if (p === at + '/mcp') return '/.well-known/' + doc + '/mcp'
  }
  return p
}
function oauthRoutes(): Record<string, Route> {
  const meta = async (_req: Req, res: Res) => json(res, 200, authServerMetadata())
  const resource = async (_req: Req, res: Res) => json(res, 200, protectedResourceMetadata())
  const pending = (id: unknown) => {
    const now = Date.now()
    for (const [k, v] of oauthPending) if (now - v.at > PENDING_MS) oauthPending.delete(k)
    return typeof id === 'string' ? (oauthPending.get(id) ?? null) : null
  }
  const expired = (res: Res) =>
    json(res, 404, { error: 'this sign-in has expired; start it again from the assistant', code: 'expired' })
  const plainError = (res: Res, message: string) => {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end('ForkLift could not start this sign-in: ' + message)
  }
  return {
    'GET /.well-known/oauth-authorization-server': meta,
    // The OpenID name for the same document: the MCP spec's clients try it after RFC 8414, and
    // under BASE_PATH it is the one address they look for below the prefix.
    'GET /.well-known/openid-configuration': meta,
    'GET /.well-known/oauth-protected-resource': resource,
    'GET /.well-known/oauth-protected-resource/mcp': resource,
    // RFC 7591, only with OAUTH_REGISTRATION=on: Claude names itself with a metadata document.
    'POST /api/oauth/register': async (req, res) => {
      if (!config.OAUTH_REGISTRATION) return json(res, 404, { error: 'not found' })
      if (!oauthBudget(req, res)) return
      const form = await readBody(req).catch(() => ({}))
      // A public client, whatever it asked for (RFC 7591 3.2.1: the server's answer is what counts):
      // the metadata offers `none` only, with PKCE.
      const r = await GRANTS.register(JSON.stringify({ ...form, token_endpoint_auth_method: 'none' }))
      oauthJson(res, r.status, r.body)
    },
    // The assistant sends the browser here. Better Auth checks the client, the redirect, PKCE and
    // the resource; then the browser goes on to the app's consent page (views/Connect.tsx), or
    // straight back with a code when the owner already allowed this assistant as much.
    'GET /api/oauth/authorize': async (req, res) => {
      if (!oauthBudget(req, res)) return
      const q = new URL(req.url ?? '', 'http://x').searchParams
      const r = await GRANTS.authorize(q, sessionToken(req))
      if (r.kind === 'error') return plainError(res, r.message)
      if (r.kind === 'redirect') return redirectTo(res, r.url)
      pending(null)
      const oldest = oauthPending.keys().next()
      if (oauthPending.size >= 1000 && !oldest.done) oauthPending.delete(oldest.value)
      const id = GRANTS.newId()
      oauthPending.set(id, { query: r.query, at: Date.now() })
      redirectTo(res, `${OAUTH_ORIGIN}/#/connect/${id}`)
    },
    'GET /api/oauth/request': async (req, res) => {
      const user = readSession(req)
      if (!user) return json(res, 401, { error: 'not signed in' })
      const id = new URL(req.url ?? '', 'http://x').searchParams.get('id') || ''
      const p = pending(id)
      const d = p && (await GRANTS.describe(p.query))
      if (!d) return expired(res)
      json(res, 200, { id, ...d, categories: TOKEN_CATEGORIES })
    },
    'POST /api/oauth/approve': async (req, res) => {
      const user = readSession(req)
      const token = sessionToken(req)
      if (!user || !token) return json(res, 401, { error: 'not signed in' })
      const body = await readBody(req)
      const p = pending(body.id)
      if (!p) return expired(res)
      try {
        const r = await GRANTS.consent(p.query, token, true, body.scopes)
        if (!r.ok) return json(res, r.status, { error: r.error, code: 'expired' })
        oauthPending.delete(String(body.id))
        const made = await GRANTS.connection(new URLSearchParams(p.query).get('client_id') || '', user.id)
        if (made) {
          audit(req, 'auth.token.create', { user, msg: made.name })
          logToken(user.id, 'token.create', made)
        }
        json(res, 200, { redirect: r.redirect })
      } catch (e) {
        if (e instanceof ScopeError) return json(res, e.status, { error: e.message, code: e.code })
        throw e
      }
    },
    'POST /api/oauth/deny': async (req, res) => {
      const token = sessionToken(req)
      if (!token) return json(res, 401, { error: 'not signed in' })
      const body = await readBody(req)
      const p = pending(body.id)
      if (!p) return expired(res)
      oauthPending.delete(String(body.id))
      const r = await GRANTS.consent(p.query, token, false)
      if (!r.ok) return json(res, r.status, { error: r.error, code: 'expired' })
      json(res, 200, { redirect: r.redirect })
    },
    // Called by the assistant's servers: the code, or a refresh token, for tokens.
    'POST /api/oauth/token': async (req, res) => {
      if (!oauthBudget(req, res)) return
      const form = await readForm(req)
      // A public client that sends its id the way its library does by default, in Basic with no
      // secret: the id goes in the form, as a public client sends it.
      let authorization = req.headers.authorization
      const basic = basicClient(authorization)
      if (basic && !basic.secret) {
        if (!form.get('client_id')) form.set('client_id', basic.id)
        authorization = undefined
      }
      const r = await GRANTS.token(form.toString(), {
        authorization,
        dpop: typeof req.headers.dpop === 'string' ? req.headers.dpop : undefined
      })
      oauthJson(res, r.status, r.body)
    },
    // RFC 7009. Always 200, known token or not, so it says nothing about which ones exist. The
    // connection the token belongs to ends with it.
    'POST /api/oauth/revoke': async (req, res) => {
      if (!oauthBudget(req, res)) return
      const form = await readForm(req)
      const gone = await GRANTS.revokeToken(form.get('token') || '', form.get('client_id'))
      if (gone) logToken(gone.userId, 'token.end', gone)
      res.writeHead(200, { 'Cache-Control': 'no-store' })
      res.end()
    }
  }
}

/* ---------- what the procedures do (trpc/) ---------- */
// Each operation of the app and the MCP server, called by its tRPC procedure (trpc/router.ts) with
// Zod-checked input; the health and nudge checks are REST routes below. A refusal is an HttpError
// (http-error.ts), answered with its status, message and code; a change is in the database before
// the answer goes out (`settled`, json()).
type Session = NonNullable<ReturnType<typeof sessionOf>>
const notSignedIn = () => new HttpError(401, 'not signed in')
// A failed query's error can quote the row it failed on, and the 500 it becomes is logged: for health
// records only the database's code goes on.
async function healthDb<T>(query: Promise<T>): Promise<T> {
  try {
    return await query
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : 'no code'
    // oxlint-disable-next-line preserve-caught-error -- the cause is what must not reach the log
    throw new Error(`health records: the database refused (${code})`)
  }
}
const healthData: HealthData = createHealthData(DATABASE.db)
type KnownCategory = { id: Exclude<TokenCategory, 'health' | 'cycle'>; max: TokenLevel }
const ops = {
  /** Resolves once the save in flight, if any, has finished (json() waits the same way). */
  settled: async (): Promise<void> => {
    try {
      await saving
    } catch {
      /* a failed save was logged where it failed; the answer goes out either way, as json()'s does */
    }
  },
  /** The session behind a request, or null (sessionOf): the phone's device token or the cookie. */
  sessionOf: (req: ReqInfo) => sessionOf(req),
  /** The session behind a request; throws the 401 otherwise. */
  session(req: ReqInfo): Session {
    const s = sessionOf(req)
    if (!s) throw notSignedIn()
    return s
  },
  /** A scoped token (Settings → API tokens); throws the 401 or 429 otherwise. */
  async token(req: ReqInfo): Promise<TokenAuth> {
    if (!API_TOKENS) throw new HttpError(404, 'not found')
    return tokenAuth(req)
  },
  /** The Set-Cookie values that end the browser's session cookie. */
  clearCookie,
  /** Whether the API can take the session of the owner's gzipped sync push. */
  gzipFor: (s: Session | null) => !!s && isOwner(s.user),

  /** Nutrition's operations (nutrition.ts), for the owner; throws the 403 otherwise. */
  food(user: User): typeof callFood {
    if (!isOwner(user)) throw new HttpError(403, 'only the owner has nutrition data')
    return callFood
  },
  /** The food export as a file, for the owner too. */
  foodExport(user: User, asked: ExportAsked) {
    if (!isOwner(user)) throw new HttpError(403, 'only the owner has nutrition data')
    return exportFood(asked)
  },

  /** A problem report from the app (reports.ts), the owner's. */
  sendReport(user: User, report: ReportInput) {
    if (!isOwner(user)) throw new HttpError(403, 'only the owner can send reports')
    return reports.receive(report)
  },
  /** The repository reports are published in, or null when they stay here. */
  reportsStatus(user: User) {
    if (!isOwner(user)) throw new HttpError(403, 'only the owner can send reports')
    return { repo: config.REPORTS_GITHUB_TOKEN ? config.REPORTS_GITHUB_REPO : null, ...reports.status() }
  },

  /** What the app counted of its own use (docs/USAGE_STATS.md), the owner's. */
  async addUsage(user: User, client: 'app' | 'web', counts: UsageCount[]) {
    if (!isOwner(user)) throw new HttpError(403, 'only the owner can send usage counts')
    if (config.USAGE_STATS) await DATABASE.mod.addUsage(DATABASE.db, client, counts, usageDay(user))
    return { ok: true as const }
  },

  /** What the phone read from Health Connect (docs/HEALTH_DATA.md), the owner's, each under its own id. */
  healthCursors(user: User, source: string) {
    if (!isOwner(user)) throw new HttpError(403, 'only the owner has health data')
    return healthDb(DATABASE.mod.healthCursors(DATABASE.db, user.id, source))
  },
  healthUpload(user: User, batch: HealthBatch) {
    if (!isOwner(user)) throw new HttpError(403, 'only the owner has health data')
    return healthDb(DATABASE.mod.uploadHealth(DATABASE.db, user.id, batch))
  },

  // `version` and `food` are for whatever updates the server (#272): is the new release the one that
  // answers, and is all of it up. Food starts after the port is open, so it is not part of `ok`.
  health() {
    const about = { version: config.APP_BUILD, food: nutritionReady() }
    return dataWritable()
      ? { ok: true as const, users: db.users.length, writable: true as const, ...about }
      : { ok: false as const, writable: false as const, ...about }
  },

  config(s: Session | null) {
    return {
      // One profile per server: sign-up is open only until it exists.
      signup_open: db.users.length === 0,
      // Whether this request came with a session auth.me would accept (the same check). The
      // cookie is HttpOnly, so the app cannot look for itself: a signed-out start asked
      // auth.me only to be told 401, which browsers print in the console as an error. With a
      // `false` here the app does not ask. auth.me itself answers 401: a paired phone reads that
      // status.
      signed_in: !!s,
      // Only when on, so an instance without passwords answers exactly as it did before (#118).
      // Scoped tokens (Settings → API tokens), and whether /mcp is served beside the app: for a
      // signed-in profile only, which is who can make one, so a stranger's answer stays as it was.
      ...(API_TOKENS && s ? { api_tokens: true, ...(MCP_ON ? { mcp: true } : {}) } : {}),
      // Public like the two flags above: the caps are not a secret, and the absence of the
      // block is how the app knows this server does not take photos and videos at all.
      // Whether the app counts which screens and buttons are used (docs/USAGE_STATS.md).
      ...(config.USAGE_STATS && isOwner(s?.user) ? { usage_stats: true } : {}),
      ...(MEDIA_ON ? { media: mediaConfig(MEDIA_LIMITS) } : {})
    }
  },

  me(s: Session) {
    return { user: publicUser(s.user) }
  },

  // Ends this session: its row goes, so the token stops working wherever a copy of it is.
  async logout(req: ReqInfo, s: Session | null) {
    if (s) {
      // Before the await: the calls of a batch run side by side, and the next one must not see it.
      endedHere(req)
      await AUTH.revoke(s.user.id, s.row.id)
      audit(req, 'auth.logout', { user: s.user, msg: s.row.kind, kind: s.row.kind, label: s.row.label })
    }
    return { ok: true as const }
  },

  // "Sign out everywhere": every session and device token of the owner goes, this one included,
  // and so does every scoped token and assistant connection (their `sv` stops matching). The
  // password is untouched: signing back in works at once.
  async logoutAll(req: ReqInfo, s: Session) {
    const { user } = s
    endedHere(req) // before the await, as in logout
    await endEverySession(user)
    void saveDb()
    audit(req, 'auth.logout.all', { user, kind: s.row.kind, label: s.row.label })
    return { ok: true as const }
  },

  // Settings → Recent sign-ins: the account's last 20 sign-in events, newest first (noteSignIn).
  signins(s: Session) {
    const mine = recentSignIns().filter(r => r.uid === s.user.id)
    return {
      signins: mine
        .slice(-20)
        .reverse()
        .map(({ uid: _uid, ...r }) => r)
    }
  },

  // Settings → Devices: every browser and phone signed in, and taking one away.
  async sessions(s: Session) {
    return { sessions: await AUTH.list(s.user.id, s.row.id) }
  },
  async revokeSession(req: ReqInfo, s: Session, id: string) {
    if (!id) throw new HttpError(400, 'id required')
    if (id === s.row.id) endedHere(req)
    const gone = await AUTH.revoke(s.user.id, id)
    if (!gone) throw new HttpError(404, 'no such session')
    audit(req, 'auth.session.revoke', {
      user: s.user,
      msg: id,
      kind: gone?.kind,
      label: gone?.label,
      otherDevice: true
    })
    return { ok: true as const }
  },

  // What Settings shows about the password.
  passwordStatus(user: User) {
    return { set: hasPassword(user), setAt: user.pw?.set || null, name: user.name }
  },

  /* ---------- scoped tokens (tokens.ts, docs/API_TOKENS.md) ---------- */
  // Made and revoked by the profile itself, in Settings, with a session. The token is shown once.
  // A token never reaches these three: they are session routes, and sessionOf() does not know
  // a token.
  async tokens(user: User) {
    if (!API_TOKENS) throw new HttpError(404, 'not found')
    return {
      tokens: await GRANTS.list(user.id),
      // As apps from before the health categories know it. The app goes by its own list.
      categories: TOKEN_CATEGORIES.filter((c): c is KnownCategory => c.id !== 'health' && c.id !== 'cycle'),
      days: TOKEN_DAYS,
      defaultDays: DEFAULT_DAYS,
      mcp: MCP_ON
    }
  },
  async createToken(req: ReqInfo, user: User, input: { name: string; scopes: unknown; days?: unknown }) {
    if (!API_TOKENS) throw new HttpError(404, 'not found')
    let made
    try {
      made = await GRANTS.createKey(user.id, input)
    } catch (e) {
      if (e instanceof ScopeError) throw new HttpError(e.status, e.message, { code: e.code })
      throw e
    }
    audit(req, 'auth.token.create', { user, msg: made.grant.name })
    logToken(user.id, 'token.create', made.grant)
    return { token: made.token, tokens: await GRANTS.list(user.id), id: made.grant.id }
  },
  async revokeTokens(req: ReqInfo, user: User, id: string | null) {
    if (!API_TOKENS) throw new HttpError(404, 'not found')
    const gone = await GRANTS.revoke(user.id, id)
    if (gone.length) {
      audit(req, 'auth.token.revoke', { user, msg: gone.length === 1 ? gone[0]?.name : `${gone.length} tokens` })
      for (const r of gone) logToken(user.id, 'token.end', r)
    }
    return { ok: true as const, revoked: gone.length, tokens: await GRANTS.list(user.id) }
  },

  // The token's side. Whose profile, and what it may do.
  tokenMe(t: TokenAuth) {
    return {
      user: { id: t.user.id, name: t.user.name || '' },
      token: { id: t.row.id, name: t.row.name, scopes: { ...t.row.scopes }, exp: t.row.exp || null }
    }
  },
  // The part of the profile the token may read (tokens.ts scopedState), put back together from
  // the records, with the revision to write back over: the records' cursor, which moves with
  // every write of a record.
  async tokenData(t: TokenAuth) {
    const p = await tokenProfile(t)
    // The document has no food, no reports and no health records in it: those are read, and noted, on
    // their own (below).
    noteTokenRead(
      t,
      readCategories(t.row.scopes).filter(c => !['nutrition', 'reports', 'health', 'cycle'].includes(c))
    )
    return { state: p.S ? scopedState(p.S, t.row.scopes) : null, rev: p.rev }
  },
  /** Nutrition's operations for a token that holds `nutrition` at `level` (trpc/token-food.ts);
   *  throws the 403 otherwise. */
  tokenFood(req: ReqInfo, t: TokenAuth, level: TokenLevel): typeof callFood {
    if (!allows(t.row.scopes, 'nutrition', level)) {
      auditFail(req, 'token.denied', { ok: false, user: t.user, msg: t.row.name })
      throw new HttpError(403, 'this token may not see or change nutrition', { code: 'scope' })
    }
    if (!isOwner(t.user)) throw new HttpError(403, 'only the owner has nutrition data')
    noteTokenRead(t, ['nutrition'])
    return callFood
  },
  /** A change `write` makes to the food diary for a token: counted, and in both logs once made.
   *  What it may do, tokenFood has checked. */
  async tokenFoodWrite<T>(req: ReqInfo, t: TokenAuth, write: () => Promise<T>): Promise<T> {
    const wait = TOKEN_WRITES.take(t.row.id)
    if (wait) throw tooManyError(wait)
    const done = await write()
    audit(req, 'token.write', { user: t.user, msg: `${t.row.name}: nutrition` })
    noteTokenWrite(t, 'nutrition')
    return done
  },
  /** The problem reports for a token that holds `reports` at `level` (trpc/token-reports.ts); throws
   *  the 403 otherwise. */
  tokenReports(req: ReqInfo, t: TokenAuth, level: TokenLevel): typeof reports {
    if (!allows(t.row.scopes, 'reports', level)) {
      auditFail(req, 'token.denied', { ok: false, user: t.user, msg: t.row.name })
      throw new HttpError(403, 'this token may not see or close problem reports', { code: 'scope' })
    }
    if (!isOwner(t.user)) throw new HttpError(403, 'only the owner has problem reports')
    noteTokenRead(t, ['reports'])
    return reports
  },
  /** The usage counts, for the same token: both are for whoever works on the app. */
  async tokenUsage(req: ReqInfo, t: TokenAuth, days: number) {
    ops.tokenReports(req, t, 'view')
    return { on: config.USAGE_STATS, days, ...(await DATABASE.mod.usageSummary(DATABASE.db, days, usageDay(t.user))) }
  },
  /** The health records for a token that holds `health` or `cycle` (trpc/token-health.ts), reading only;
   *  throws the 403 otherwise. Which types it gets follows from the two (health-data.ts). */
  tokenHealth(req: ReqInfo, t: TokenAuth) {
    const held = (['health', 'cycle'] as const).filter(c => allows(t.row.scopes, c, 'view'))
    const denied = (message: string) => {
      auditFail(req, 'token.denied', { ok: false, user: t.user, msg: t.row.name })
      return new HttpError(403, message, { code: 'scope' })
    }
    if (!held.length) throw denied('this token may not see health data')
    if (!isOwner(t.user)) throw new HttpError(403, 'only the owner has health data')
    const who = {
      user: t.user.id,
      zone: zoneOf(readState(t.user.id)) ?? 'UTC',
      scopes: t.row.scopes,
      gone: () => req.socket?.destroyed === true
    }
    /** Refuses what the token does not hold, and notes what it looked at. */
    const look = (type: string) => {
      try {
        checkType(who.scopes, type)
      } catch (e) {
        throw e instanceof HttpError && e.code === 'scope' ? denied(e.message) : e
      }
      noteTokenRead(t, [HEALTH_TYPES[type]?.cycle ? 'cycle' : 'health'])
    }
    const lookAtDays = () => {
      // The daily numbers hold nothing of cycle tracking: any type of `health` stands for them.
      look('StepsDaily')
      // And the weight and the body from the log, as far as it may see those.
      noteTokenRead(
        t,
        (['bodyweight', 'measurements'] as const).filter(c => allows(who.scopes, c, 'view'))
      )
    }
    return {
      overview() {
        noteTokenRead(t, held)
        return healthData.overview(who)
      },
      days(input: Parameters<HealthData['days']>[1]) {
        lookAtDays()
        return healthData.days(who, input)
      },
      day(input: Parameters<HealthData['day']>[1]) {
        lookAtDays()
        return healthData.day(who, input)
      },
      samples(input: Parameters<HealthData['samples']>[1]) {
        look(input.type)
        return healthData.samples(who, input)
      },
      records(input: Parameters<HealthData['records']>[1]) {
        look(input.type)
        return healthData.records(who, input)
      },
      /** Lines of JSON of the types asked for, or of every type the token holds. */
      exportLines(input: {
        types: string[]
        from: string | undefined
        to: string | undefined
        app: string | undefined
      }) {
        const types = input.types.length ? [...new Set(input.types)] : typesFor(who.scopes)
        const span = spanOf(input.from ?? '1970-01-01', input.to, who.zone)
        if (input.app?.includes('\0')) throw new HttpError(400, 'that is not the name of an app')
        for (const type of types) look(type)
        audit(req, 'token.export', { user: t.user, msg: `${t.row.name}: ${held.join(', ')}` })
        return healthData.exportLines(who, { ...span, types, app: input.app })
      }
    }
  },
  tokenCloseReport(req: ReqInfo, t: TokenAuth, id: string, note: string) {
    const open = ops.tokenReports(req, t, 'apply')
    const wait = TOKEN_WRITES.take(t.row.id)
    if (wait) throw tooManyError(wait)
    const done = open.close(id, note)
    audit(req, 'token.write', { user: t.user, msg: `${t.row.name}: reports` })
    noteTokenWrite(t, 'reports')
    return done
  },
  async tokenRev(t: TokenAuth) {
    const r = recordsOpen() ? recordStore() : null
    if (!r) throw new HttpError(503, 'records not ready', { code: 'records-not-ready' })
    return { rev: t.user.id === ownerId() ? await r.mod.currentCursor(r.db) : 0 }
  },
  // A write: the keys the token may change, over the exact revision it read (no blind writes,
  // a 409 carries the current scoped profile). It is written as records: only what differs
  // from the profile it was made on (src/packages/db writeDiff), so the rest stays as stored.
  async tokenWrite(req: ReqInfo, t: TokenAuth, input: { state: unknown; baseRev: unknown }) {
    const state = objectOf(input.state)
    if (!state) throw new HttpError(400, 'state required')
    if (!Number.isInteger(input.baseRev))
      throw new HttpError(400, 'baseRev required: write over the revision you read', { code: 'base-rev' })
    const p = await tokenProfile(t)
    const cur = p.S
    if (!cur) throw new HttpError(409, 'this profile has not synced from a device yet', { code: 'not-synced' })
    if (input.baseRev !== p.rev)
      throw new HttpError(409, 'conflict', { extra: { rev: p.rev, state: scopedState(cur, t.row.scopes) } })
    let merged
    try {
      merged = mergeScoped(cur, state, t.row.scopes)
    } catch (e) {
      if (e instanceof ScopeError) {
        auditFail(req, 'token.denied', { ok: false, user: t.user, msg: t.row.name })
        throw new HttpError(e.status, e.message, { code: e.code })
      }
      throw e
    }
    if (!merged.touched.length) return { ok: true as const, unchanged: true as const, rev: p.rev }
    const next = merged.next
    const list = (v: unknown) => v == null || Array.isArray(v)
    if (!list(next.workouts) || !list(next.routines)) throw new HttpError(400, 'invalid state')
    for (const k of ['workouts', 'routines'] as const) if (Array.isArray(next[k])) next[k] = records(next[k])
    const wait = TOKEN_WRITES.take(t.row.id)
    if (wait) throw tooManyError(wait)
    let rev: number
    try {
      // Checked again in there, once no other write can come in between (#192).
      ;({ rev } = await p.r.mod.writeDiff(p.r.db, profileOf(cur), profileOf(next), Date.now(), p.rev))
    } catch (e) {
      if (e instanceof p.r.mod.RevisionMoved) {
        const now = await tokenProfile(t)
        throw new HttpError(409, 'conflict', {
          extra: { rev: now.rev, state: now.S && scopedState(now.S, t.row.scopes) }
        })
      }
      if (e instanceof RangeError) throw new HttpError(400, 'invalid state')
      throw e
    }
    await refreshProfile()
    audit(req, 'token.write', { user: t.user, msg: `${t.row.name}: ${merged.touched.join(', ')}` })
    for (const cat of merged.touched) noteTokenWrite(t, cat)
    return { ok: true as const, rev }
  },

  // The phone app's background check before a missed-day nudge or a workout-day reminder it
  // scheduled on itself (frontend lib/nudge-check.ts, the native NudgeCheck plugin): whether the
  // day was trained or excused somewhere else since the phone last synced. A few bytes instead of
  // the whole document, which can be megabytes, because the phone pays for every byte of a
  // background check: `done` (a workout dated that day, or a day
  // note), `nudge` (whether the server would still nudge that day; a plan changed on another device moves it too) and the records' cursor it was read
  // at. Nothing of the workouts themselves.
  nudgeCheck(user: User, date: string) {
    if (!isDay(date)) {
      throw new HttpError(400, 'date must be YYYY-MM-DD', { code: 'date-invalid' })
    }
    const doc: Profile = readState(user.id) ?? {}
    const workouts = Array.isArray(doc.workouts) ? doc.workouts : []
    const done = workouts.some(w => w?.d === date) || excusedOn(doc, date)
    let nudge = false
    try {
      nudge = !done && !!nudgeRoutineId(doc, date)
    } catch {
      nudge = true
    } // unreadable: keep what the phone planned
    return { date, done, nudge, rev: (user.id === ownerId() && cachedProfile()?.cursor) || 0 }
  },

  // Per-record sync (docs/design/SYNC.md): the owner's records in Postgres, one at a time. `since` is
  // the cursor a device last got; the answer is every record written after it, oldest first, in
  // pages (`more`). A device writes with changes, each made on the version it last saw; a change
  // that lost to a later edit comes back `kept`, with the record as the server has it.
  // Both say which start of the server this is (`start`), and when the database was put back to an earlier
  // backup since what the device heard, up to where it is still as the device knew it (`putBackTo`).
  async syncPull(user: User, input: { since: number; limit: number } & Partial<Heard>) {
    const r = syncGate(user)
    const { since, limit } = input
    if (!Number.isSafeInteger(since) || since < 0)
      throw new HttpError(400, 'since must be a whole number', { code: 'since-invalid' })
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000)
      throw new HttpError(400, 'limit must be 1 to 5000', { code: 'limit-invalid' })
    // `now`: the server's clock, which each device corrects its own by (lib/sync-transport.ts
    // clockOffset), so a phone whose clock is off does not decide a conflict (#92).
    const page = await r.mod.changesSince(r.db, since, limit)
    return { ...page, ...(await r.mod.serverStart(r.db, heardIn(input))), now: Date.now() }
  },
  async syncPush(user: User, input: { changes: unknown } & Partial<Heard>) {
    const r = syncGate(user)
    const { changes } = input
    if (!Array.isArray(changes) || changes.length > 500)
      throw new HttpError(400, 'changes must be a list of at most 500', { code: 'changes-invalid' })
    // Put back: nothing is written yet. The versions these were made on are those of what is gone, and could be
    // taken for later ones. The device reads everything first, and sends them again.
    const heard = heardIn(input)
    const was = await r.mod.serverStart(r.db, heard)
    const taken = was.putBackTo !== null ? [] : (changes as Parameters<typeof r.mod.applyChanges>[1])
    // Each change is checked on its own there (src/packages/db sync.ts invalidChange).
    const results = await r.mod.applyChanges(r.db, taken)
    // The server's own readers (reminders, the nudge check) see the change before the device
    // hears it landed.
    if (results.some(x => x.status === 'ok')) await refreshProfile()
    const { start } = await r.mod.serverStart(r.db)
    return { results, cursor: await r.mod.currentCursor(r.db), start, putBackTo: was.putBackTo, now: Date.now() }
  },
  // Both in one call, by the time of each edit and without versions (src/packages/db sync.ts exchange).
  async syncExchange(user: User, input: Omit<Exchange, 'heard' | 'edits'> & { edits: unknown[] } & Partial<Heard>) {
    const r = syncGate(user)
    const { unit, since, limit } = input
    // Each edit is checked on its own there (invalidEdit).
    const edits = input.edits as Exchange['edits']
    const done = await r.mod.exchange(r.db, { unit, since, limit, edits, heard: heardIn(input) })
    if (done.written) await refreshProfile()
    return { ...done, now: Date.now() }
  },
  // kg or lb for the whole profile, converted here in one go. What changed comes with the device's next pull. A server
  // that was put back changes nothing, as with a push: the device reads it first, and asks again.
  async switchUnit(user: User, input: { unit: 'kg' | 'lb'; convert: boolean; at?: number } & Partial<Heard>) {
    const r = syncGate(user)
    const { start, putBackTo } = await r.mod.serverStart(r.db, heardIn(input))
    if (putBackTo !== null) return { ...(await r.mod.unitSwitch(r.db)), start, putBackTo, now: Date.now() }
    const is = await r.mod.switchUnit(r.db, input.unit, input.convert, input.at)
    await refreshProfile()
    return { ...is, start, putBackTo, now: Date.now() }
  },

  pushPublicKey: () => ({ key: vapid.publicKey }),

  pushSubscribe(user: User, input: { subscription: unknown; deviceId?: unknown }) {
    const sub = objectOf(input.subscription)
    const subKeys = objectOf(sub?.keys)
    if (!sub?.endpoint || !subKeys?.p256dh || !subKeys.auth) throw new HttpError(400, 'invalid subscription')
    const bad = pushEndpointError(sub.endpoint) || pushKeyError(subKeys.p256dh) || pushKeyError(subKeys.auth)
    if (bad) throw new HttpError(400, bad)
    const { endpoint } = sub
    const { p256dh, auth } = subKeys
    // Strings already: the two checks above refuse anything else.
    if (typeof endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string')
      throw new HttpError(400, 'invalid subscription')
    // Only the two keys the push protocol needs are kept: `sub` is caller-supplied and would
    // otherwise put arbitrary fields into db.json, which every admin route reads back out.
    const keys = { p256dh, auth }
    const deviceId = deviceIdOf(input.deviceId)
    // An upsert: the client re-sends its subscription on every boot (lib/push.ts) so a row this
    // instance lost — pruned after a dead send, a rebuilt db.json — comes back without anyone
    // touching Settings. The same endpoint sent again keeps its original `created`.
    //
    // A row filed under another account moves only for a caller that sends its keys. The endpoint
    // alone is a URL, and whoever learned it could otherwise re-file it as theirs: the owner's
    // device stops getting their alerts, and the caller's are sent to it instead, encrypted to
    // keys of the caller's choosing. The keys are what the browser holds (the auth secret never
    // leaves it and this server), and the legitimate move carries them: a shared browser signed
    // into a second account re-registers the same subscription on boot, and the row should
    // follow the person now using it. Refusing that, or keeping both rows, would leave the first
    // account's reminders arriving on a device somebody else is using.
    const keyDigest = (k: PushSub['keys'] | undefined) =>
      crypto.createHash('sha256').update(`${k?.p256dh}\n${k?.auth}`).digest()
    const sameKeys = (k: PushSub['keys'] | undefined) => crypto.timingSafeEqual(keyDigest(k), keyDigest(keys))
    if (db.subs.some(s => s.endpoint === endpoint && s.userId !== user.id && !sameKeys(s.keys))) {
      throw new HttpError(409, 'this subscription belongs to another account')
    }
    const prev = db.subs.find(s => s.endpoint === endpoint)
    // No usable id in the request (none, or not a short token) leaves the id the row already
    // has: the request is a re-send, not a request to forget which device the row is.
    const storedDevice = deviceId || prev?.deviceId
    db.subs = db.subs.filter(s => s.endpoint !== endpoint)
    // A browser holds one subscription per device, so this cap is far above real use. Without
    // it a single account could pile up endpoints without limit — every one of them a target
    // sendPush() would then contact, and a whole rewrite of db.json per addition.
    const mine = db.subs.filter(s => s.userId === user.id)
    if (mine.length >= MAX_SUBS_PER_USER) {
      const drop = new Set(mine.slice(0, mine.length - MAX_SUBS_PER_USER + 1).map(s => s.endpoint))
      db.subs = db.subs.filter(s => !drop.has(s.endpoint))
    }
    db.subs.push({
      userId: user.id,
      endpoint,
      keys,
      ...(storedDevice ? { deviceId: storedDevice } : {}),
      created: prev?.created || new Date().toISOString()
    })
    void saveDb()
    return { ok: true as const }
  },

  // Whether this instance still holds the caller's subscription for `endpoint`. The browser's
  // side (PushManager.getSubscription) says nothing about ours — a row pruned after a dead send
  // leaves the browser subscribed to nowhere — so Settings asks here before it shows "on".
  // A stored row also says which device it is filed under, `null` for none: a row from before
  // device ids, or one the worker re-sent without its id, sends that device's rest-timer alert
  // to every device of the account (sendPush), and the client re-sends its subscription with its
  // id when this is not its own.
  pushStatus(user: User, endpoint: string) {
    const row = db.subs.find(s => s.userId === user.id && s.endpoint === endpoint)
    return row ? { subscribed: true as const, deviceId: row.deviceId || null } : { subscribed: false as const }
  },

  pushUnsubscribe(user: User, endpoint: unknown) {
    db.subs = db.subs.filter(s => !(s.userId === user.id && s.endpoint === endpoint))
    void saveDb()
    return { ok: true as const }
  },

  async pushTest(user: User) {
    pushThrottle(PUSH_TESTS, user)
    await sendPush(user.id, testPush())
    return { ok: true as const }
  },

  /** Throws the 429 once the account has started too many rest timers this minute. */
  restTimerBudget: (user: User) => pushThrottle(REST_TIMER_SETS, user),
  restTimer(user: User, input: { seconds: unknown; deviceId?: unknown; next?: unknown }) {
    // Validated before it is clamped: the clamp used to run first, which turned a missing or
    // unusable value into a 1-second push and made the 400 below unreachable. `Number()` only
    // on a number or a string — on an object it can throw.
    const raw = input.seconds
    const n = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : NaN
    if (!(n >= 1)) throw new HttpError(400, 'seconds required')
    const sec = Math.min(3600, Math.round(n))
    scheduleRestTimer(user.id, deviceIdOf(input.deviceId), sec, typeof input.next === 'string' ? input.next : null)
    return { ok: true as const }
  },

  cancelRestTimer(user: User, deviceId: unknown) {
    cancelRestTimer(user.id, deviceIdOf(deviceId))
    return { ok: true as const }
  },

  // Live-workout heartbeat: client pings while a workout is on screen; { active:false } drops it,
  // except with reason `hidden`, which marks it away (see PRESENCE_HIDDEN_GRACE). `navigated`,
  // `closed`, and no reason at all (older clients), drop it at once.
  activity(user: User, body: Record<string, unknown>) {
    if (body.active) {
      // a fresh row, which also clears any hidden mark
      presence.set(user.id, {
        name: text(body.name).slice(0, 60),
        exIdx: num(body.exIdx) || 0,
        exTotal: num(body.exTotal) || 0,
        setsDone: num(body.setsDone) || 0,
        setsTotal: num(body.setsTotal) || 0,
        startedAt: num(body.startedAt) || Date.now(),
        updatedAt: Date.now()
      })
    } else if (body.reason === 'hidden') {
      // The first mark stands: a repeat without a heartbeat between cannot stretch the grace.
      const p = presence.get(user.id)
      if (p && p.hiddenAt === undefined) p.hiddenAt = Date.now()
    } else presence.delete(user.id)
    return { ok: true as const }
  }
}
/** What the tRPC procedures call (trpc/init.ts Context, trpc/router.ts): the operations above. */
export type Ops = typeof ops

// Exports being sent: each one reads the database for as long as it runs.
const HEALTH_EXPORTS_AT_ONCE = 2
let healthExports = 0
const query = (req: Req) => new URL(req.url ?? '', 'http://x').searchParams
/** Exported for test/server-csrf-routes.test.js, which tries every one of them from another site. */
export const routes: Record<string, Route> = {
  // 503 rather than a flag in a 200: the container healthcheck is `wget --spider`, which reads
  // the status and nothing else, and an instance that cannot write its data directory is exactly
  // what "unhealthy" is for. The 200 keeps the shape it had, plus the flag it is now asserting.
  'GET /api/health': async (req, res) => {
    const h = ops.health()
    json(res, h.ok ? 200 : 503, h)
  },

  // MCP connector sign-in for Claude, ChatGPT and other assistants (grants.ts): only with the mcp
  // container on. What it hands out is an ordinary scoped token, made on the consent screen.
  ...(API_TOKENS && MCP_ON ? oauthRoutes() : {}),

  // One owner, one password: sign-in, sign-up while the server has no owner, the password
  // change and the sessions list (docs/ARCHITECTURE.md).
  ...passwordRoutes,

  'GET /api/nudge-check': async (req, res) =>
    json(res, 200, ops.nudgeCheck(ops.session(req).user, query(req).get('date') || '')),

  // The food export, the owner's: ?format=csv&kind=... for one table, everything as JSON without.
  'GET /api/nutrition/v1/me/export': async (req, res) => {
    const { user } = ops.session(req)
    const q = query(req)
    const f = await ops.foodExport(user, { format: q.get('format'), kind: q.get('kind') })
    res.writeHead(200, {
      'Content-Type': f.type,
      'Content-Disposition': `attachment; filename="${f.name}"`,
      'Cache-Control': 'no-store'
    })
    res.end(f.text)
  },

  // The health records as a file, for a script with a scoped token: one JSON record a line, sent on as it
  // is read (docs/HEALTH_DATA.md). ?type=A,B&from=&to=&app=, each may be left out.
  'GET /api/health-records/export': async (req, res) => {
    const t = await ops.token(req)
    if (healthExports >= HEALTH_EXPORTS_AT_ONCE) throw tooManyError(30, 'exports at once')
    const q = query(req)
    const lines = ops.tokenHealth(req, t).exportLines({
      types: (q.get('type') ?? '').split(',').filter(Boolean),
      from: q.get('from') ?? undefined,
      to: q.get('to') ?? undefined,
      app: q.get('app') ?? undefined
    })
    healthExports++
    try {
      // The first page before the headers: what fails there is still answered as an error.
      const first = await lines.next()
      const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': 'attachment; filename="forklift-health.ndjson"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        // Not through a temporary file of the web container (nginx): a slow reader slows the database instead.
        'X-Accel-Buffering': 'no',
        ...(gzip ? { 'Content-Encoding': 'gzip' } : {})
      })
      // A reader that stops reading does not keep its place.
      res.setTimeout(120_000, () => res.destroy())
      const body = Readable.from(
        (async function* () {
          if (first.value) yield first.value
          yield* lines
        })()
      )
      // One that fails half way cuts the connection, so that a short file is never taken for a whole one.
      await (gzip ? pipeline(body, zlib.createGzip(), res) : pipeline(body, res))
    } catch (e) {
      if (!res.headersSent) throw e
      if (!res.destroyed) res.destroy()
      if (!(e instanceof Error && 'code' in e && e.code === 'ERR_STREAM_PREMATURE_CLOSE'))
        console.error('health export stopped:', errMessage(e))
    } finally {
      healthExports--
    }
  },

  // Everything else the app and the MCP server call: the operations above as tRPC procedures
  // (trpc/router.ts). GET for queries, POST for mutations; the origin check below covers the POSTs.
  'GET /api/trpc/{path}': trpcRoute,
  'POST /api/trpc/{path}': trpcRoute,

  /* ---------- photos & videos ---------- */
  // Absent, not refusing, when MEDIA_UPLOADS=0: a 404 is what a server from before the feature
  // answers, and the client already treats that as "this server does not store them".
  ...(MEDIA_ON ? mediaRoutes : {})
}

// The tRPC endpoint (trpc/handler.ts). The body is read here, with every rule readBody keeps
// (the size cap, JSON only, a gzipped body only from the owner's session), and handed to tRPC
// already parsed; a body readBody refuses is answered by tRPC, in its shape. The session is
// looked up once per request (resolveSession); a logout or sign out everywhere in a batch clears
// it there (endedHere), so the calls after it in the same batch are signed out.
async function trpcRoute(req: Req, res: Res): Promise<void> {
  let bodyError: HttpError | null = null
  if (req.method === 'POST') {
    try {
      const s = sessionOf(req)
      const gzip = ops.gzipFor(s)
      // A gzipped body is only for the owner's push: anyone else hears why here, instead of
      // "invalid json" about bytes that were never unpacked.
      if (!gzip && /gzip/i.test(req.headers['content-encoding'] ?? ''))
        throw s ? new HttpError(403, 'only the owner has records') : new HttpError(401, 'not signed in')
      ;(req as Req & { body?: unknown }).body = await readBody(req, { gzip })
    } catch (e) {
      if (!(e instanceof HttpError)) throw e
      bodyError = e
    }
  }
  await handleTrpc({ req, res, ops, session: () => sessionOf(req), path: trpcPath(req.url), bodyError })
}
// The procedures a /api/trpc request calls: `a.b` or, batched, `a.b,c.d`.
function trpcPath(url: string | undefined): string {
  return new URL(url ?? '', 'http://x').pathname.slice('/api/trpc/'.length)
}

// node's requestTimeout is one number for every route, and it is half an hour (below) for the
// sake of one: a video uploaded over a slow uplink. Every other request keeps node's old five
// minutes to finish sending its body — readBody has no timer of its own, and a trickled body on
// any route, the unauthenticated CSRF-exempt POSTs included, would otherwise hold its socket six
// times as long. The upload route lifts it (req.allowSlowBody) only once the session and the
// hourly budget have let the upload in; from there media.ts's own idle timer takes over. The
// tests shorten it, as they do REMINDER_TICK_MS.
const BODY_TIMEOUT_MS = config.BODY_TIMEOUT_MS
function bodyDeadline(req: Req): void {
  if (req.complete) return
  // The socket itself, not req: a route that answered without reading the body has finished its
  // response, and node has already closed req (a no-op to destroy again) while the body trickles
  // on. Only 'end' clears it — 'close' also fires at that early answer.
  const socket = req.socket
  const timer = setTimeout(() => {
    if (!req.complete) socket.destroy()
  }, BODY_TIMEOUT_MS)
  timer.unref()
  const clear = () => clearTimeout(timer)
  req.once('end', clear)
  req.allowSlowBody = clear
}

// The answer to a CORS preflight.
function answerPreflight(req: Req, res: Res, origin: string | undefined): void {
  // Chrome's Private Network Access asks before a page reaches a LAN address (a phone pairing
  // with 192.168.x.x); an answer without this header is refused like a CORS failure (#329).
  // Only the app's own WebView origins get it, so an arbitrary website still can't reach a
  // LAN-only instance through the visitor's browser.
  const pna =
    String(req.headers['access-control-request-private-network'] || '').toLowerCase() === 'true' &&
    !!origin &&
    APP_ORIGINS.has(origin)
  res.writeHead(204, {
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    // The CF-Access-* pair: a phone's Cloudflare Access service token (frontend lib/cf-access.ts),
    // for an Access application that passes OPTIONS through to the origin.
    // X-ForkLift-Account: the account a media upload is meant for (GHSA-699c-6p5r-q574).
    // Content-Encoding: a paired phone's gzipped sync push (readBody, #1489).
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret, X-ForkLift-Account, Content-Encoding',
    'Access-Control-Max-Age': '86400',
    ...(pna ? { 'Access-Control-Allow-Private-Network': 'true' } : {})
  })
  res.end()
}

async function onRequest(req: Req, res: Res): Promise<void> {
  bodyDeadline(req)
  // Same-origin (the deployed nginx-proxied web app) never triggers CORS, so this only matters
  // for the paired mobile app calling in from its own WebView origin. It carries no cookie
  // (auth is the Authorization header instead), so Allow-Credentials is deliberately never set —
  // reflecting the origin here can't expose the cookie session to anyone.
  const origin = req.headers.origin
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  if (req.method === 'OPTIONS') {
    answerPreflight(req, res, origin)
    return
  }
  // A target that does not parse (`//`, `//api%2Fhealth`) is a bad request, not a server error —
  // and the try below only covers the route handler, so it is refused here.
  let url
  try {
    url = new URL(req.url ?? '', 'http://x')
  } catch {
    return json(res, 400, { error: 'bad request' })
  }
  // The path routed on has to be the path that was sent. The URL parser turns a backslash into a
  // slash and resolves dot segments; nginx does neither, so `/api/media/..\health` matched nginx's
  // media block (its body size and buffering) and reached `/api/health` here. Any rule the proxy
  // keys on the path could be stepped around the same way. No client sends such a path.
  const sent = (req.url ?? '').split('?')[0] ?? ''
  if (sent.startsWith('/') && sent !== url.pathname) return json(res, 400, { error: 'bad request' })
  // None of this server's addresses has an encoded slash in its path.
  if (/%2f/i.test(sent)) return json(res, 400, { error: 'bad request' })
  const key = routeKey(req, url.pathname)
  const handler = routes[key]
  if (!handler) return json(res, 404, { error: 'not found' })
  // The session, once, before the CSRF rule and every route read it (sessionOf).
  try {
    await resolveSession(req)
  } catch (e) {
    console.error('session lookup failed', errMessage(e))
    return json(res, 503, { error: 'the server cannot reach its database' })
  }
  if (!csrfOk(req, key)) {
    refuseCrossOrigin(req, res, key)
    return
  }
  // After the origin check, so a forged request spends nobody's budget. The password routes only
  // (see the sign-in throttle above).
  const wait = throttleWait(req, key)
  if (wait) return tooMany(res, wait)
  try {
    await handler(req, res)
  } catch (e) {
    answerError(res, key, e)
  }
}
// A request the CSRF rule refused.
function refuseCrossOrigin(req: Req, res: Res, key: string): void {
  // A Bearer that does not verify and no cookie beside it: nothing ambient is in play, the caller
  // is simply not signed in. That is the paired app once its token is revoked or expired, and it
  // needs the 401 to know it (lib/api.ts callers and the boot path act on the status), not a 403
  // and a log line that blames ORIGIN. Still refused before any handler runs.
  if ((req.headers.authorization || '').startsWith('Bearer ') && !cookieToken(req) && !bearerAuthenticates(req)) {
    return json(res, 401, { error: 'not signed in' })
  }
  // Logged, not audited: this is reachable without a session, and an audit entry per attempt
  // would let anyone fill the log. An operator who has genuinely mis-set ORIGIN needs to see
  // the mismatch, and the container log is where they will look.
  // The answer carries ORIGIN too (the app shows it, see refusal in lib/api.ts): it is no
  // secret, and a hostile page cannot read a response CORS never allowed it.
  console.warn(originHint(key, req.headers.origin, ORIGIN, req.headers['sec-fetch-site']))
  json(res, 403, { error: 'cross-origin request refused', code: 'origin-mismatch', expected: ORIGIN })
}
// How long a password route has to wait, 0 when it need not.
function throttleWait(req: Req, key: string): number {
  if (!(key in THROTTLED)) return 0
  const addr = limitAddress(req)
  const kind = THROTTLED[key]
  return AUTH_BURST.take(addr) || (kind ? ADDR_FAILS.retryAfter(kind + '|' + addr) : 0)
}
// What a route that threw answers.
function answerError(res: Res, key: string, e: unknown): void {
  if (e && typeof e === 'object' && 'clientGone' in e && e.clientGone) {
    console.warn(key, 'client went away mid-body:', errMessage(e))
    return
  }
  if (e instanceof HttpError) {
    if (!res.headersSent) json(res, e.status, e.body(), e.headers)
    return
  }
  // A refused upload or a missing file: the caller's to act on, never a logged 500.
  if (e instanceof MediaError) {
    if (!res.headersSent) json(res, e.status, { error: e.message, code: e.code, ...e.extra }, e.headers)
    return
  }
  // Every hashing slot and the short queue behind them are taken (password.ts).
  if (e instanceof BusyError) {
    if (!res.headersSent)
      json(res, 503, { error: 'the server is busy, try again in a moment', code: 'busy' }, { 'Retry-After': '2' })
    return
  }
  console.error(key, e)
  if (!res.headersSent) json(res, 500, { error: 'server error' })
}
// The route a request goes to. The one route with a parameter in its path is mapped onto its
// template key here so the table above stays a plain lookup, and so csrfOk and the catch-all see
// one name for every file.
function routeKey(req: Req, pathname: string): string {
  const mm = /^\/api\/media\/([0-9a-f]{64})$/.exec(pathname)
  if (mm?.[1]) {
    req.mediaHash = mm[1]
    return req.method + ' /api/media/{hash}'
  }
  if (pathname.startsWith('/api/trpc/')) return req.method + ' /api/trpc/{path}'
  return req.method + ' ' + (MCP_ON ? wellKnownPath(pathname) : pathname)
}
// Every request goes through onRequest, which answers its own errors.
const server = http.createServer((req, res) => void onRequest(req, res))
// Node's default of 300 s for a whole request would answer 408 to a 40 MB video on a ~1 Mbit/s
// uplink. Half an hour covers that; a stalled upload is cut much sooner by its own 60 s idle
// timer in media.ts, a client that never finishes its headers still meets headersTimeout, and
// every other route's body still has to arrive within five minutes (bodyDeadline above).
server.requestTimeout = 30 * 60000
server.headersTimeout = 60000
// The port is read back off the listener rather than echoed from PORT, so the line states the
// port that was actually bound: with PORT=0 the OS picks one, and a caller that did not choose it
// (the tests spawn the server that way, and so does anyone running two instances on one box) has
// no other way to learn it.
server.listen(config.PORT, () => {
  const at = server.address()
  console.log(`gym-api on :${at && typeof at === 'object' ? at.port : String(at)} (origin=${ORIGIN})`)
  console.log(`gym-api: ${features(config)}`)
})
// Stopped (docker stop, Ctrl-C): the save in flight and the write-throughs in line finish first.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    server.close()
    void (async () => {
      try {
        await saving
        await stopRecords()
      } catch {
        /* exiting anyway */
      }
      process.exit(0)
    })()
  })
}
// The owner's document from before records goes in once and is kept aside (records.ts).
const ownerAtStart = ownerId()
const recordsStarted = startRecords({ file: ownerAtStart ? stateFile(ownerAtStart) : null })
// Nutrition's tables and handlers, on the same database. In the background: the gym's routes do not
// wait for them, and theirs answer 503 until they are ready.
void (async () => {
  for (;;) {
    try {
      const r = recordStore()
      if (!r) throw new Error('the records are not open')
      await openNutrition({
        config,
        body: {
          weights: (_db: unknown, _uid: string, from: string, to: string) => r.mod.weightsKg(r.db, from, to),
          fat: (_db: unknown, _uid: string, from: string, to: string) => r.mod.bodyFatDays(r.db, from, to),
          note: (_db: unknown, _uid: string, date: string) => r.mod.dayNoteText(r.db, date),
          profile: () => r.mod.gymBody(r.db)
        },
        training: {
          state: (_db: unknown, _uid: string, from: string, to: string, opts?: { entries?: boolean }) =>
            r.mod.gymTraining(r.db, from, to, opts)
        }
      })
      // What nutrition kept of its own weigh-ins, measurements and day notes moves into the records
      // once (src/packages/db body.ts).
      await recordsStarted // the owner's document goes in first: the import needs an empty profile
      try {
        const folded = await r.mod.foldNutritionBody(r.db)
        if (folded) {
          console.log(`gym-api: moved ${folded} of nutrition's weigh-ins, measurements and day notes into the records`)
          await refreshProfile()
        }
      } catch (e) {
        console.error(
          "gym-api: nutrition's body data did not move into the records (next start tries again):",
          errMessage(e)
        )
      }
      return
    } catch (e) {
      console.error('gym-api: the nutrition API did not start, trying again in 10 s:', errMessage(e))
    }
    await new Promise(r => setTimeout(r, 10000).unref())
  }
})()

// The server's own command for a locked-out owner (recover.js): asked over a local socket only
// this process's user can open (admin-socket.ts explains why not by editing db.json). One
// command: a new password for the owner.
const CLI_REQ: ReqInfo = { headers: {}, socket: {} }
void warmUp()
startAdminSocket({
  config,
  handle: async (input: unknown) => {
    const msg = objectOf(input)
    if (msg?.cmd !== 'password') return { error: 'unknown command' }
    const u = theOwner() ?? db.users[0]
    if (!u) return { error: 'this server has no profile yet: create it in the app' }
    if (u.disabled) return { error: 'the profile is disabled: remove "disabled" from it in db.json first' }
    const r = await resetPassword(CLI_REQ, u, typeof msg.password === 'string' ? msg.password : '')
    return 'ok' in r ? { ok: true, name: u.name } : r
  }
})
