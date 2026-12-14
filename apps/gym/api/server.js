/* gym-api — the owner's password, sessions and device tokens, and per-user state storage
   No framework, JSON-file storage, signed session cookies.               */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import webpush from 'web-push';
import { dayReminderPush, nudgePush, restTimerPush, testPush } from './push-messages.js';
import { reminderOf as checkinReminderOf, dueKeys as checkinDueKeys, dueKind as checkinDueKind, checkinPush } from './checkin-reminder.js';
import { originHint } from './verify-error.js';
import {
  hashPassword, verifyPassword, needsRehash, passwordProblem, passwordLength, BusyError,
  MIN_LENGTH, MAX_LENGTH, warmUp
} from './password.js';
import { createBackoff, createWindow } from './rate-limit.js';
import { createSession, findSession, touchSession, listSessions, revokeSession, revokeAllSessions, sweepSessions } from './sessions.js';
import { startAdminSocket } from './admin-socket.js';
import { createMediaStore, mediaLimits, mediaConfig, MediaError, HASH_RE } from './media.js';
import { effectiveRoutineId } from './queue.js';
import { stampPut, highestStamp } from './sync-stamps.js';
import { atomicWrite as durableWrite } from './durable.js';
import { ipv6Groups, guardedLookup, pushEndpointError, MAX_PUSH_ENDPOINT, outboundLookup } from './net-guard.js';
import { excusedOn, nudgeFor, nudgeWindowOpen, toneOf } from './nudge.js';
import { createShareLog } from './share-log.js';
import { createToken, findToken, touchToken, listTokens, revokeTokens, scopedState, mergeScoped, readCategories, ScopeError, TOKEN_CATEGORIES, TOKEN_DAYS, DEFAULT_DAYS, TOKEN_PREFIX } from './tokens.js';
import * as oauth from './oauth.js';
import { PREFIX as NUTRITION, openNutrition, serveNutrition } from './nutrition.js';
import { recordsOn, databaseUrl, openDatabase, startRecords, stopRecords, records as recordStore, writeThrough, mirror, profileOf } from './records.js';

const PORT = +(process.env.PORT || 3000);
const DATA = process.env.DATA_DIR || '/data';
const ORIGIN = process.env.ORIGIN || 'http://localhost:8080';
// One person uses this server (openForkLift). ADMIN_UIDS still marks a profile from an older
// instance as its admin; on a new one the first and only profile is the owner.
const ADMIN_UIDS = (process.env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
// Sign-up is open only while the server has no profile: the first profile is the owner, and once
// it exists every sign-up route answers 403 'closed'. Checked synchronously right before
// db.users.push, with no await in between, so two sign-ups racing each other cannot both win.
// The name tried is not logged: it is the caller's text, and may be an e-mail address.
function signupClosed(req, res) {
  if (db.users.length === 0) return false;
  audit(req, 'auth.register.denied', { ok: false, msg: 'closed' });
  json(res, 403, { error: 'this server already has its profile', code: 'closed' });
  return true;
}
function claimOwner(req, user) {
  user.admin = true;
  user.owner = true;
  audit(req, 'admin.first-user', { user });
}
// The language the sign-in screen, and every profile that never picked one, starts in (#303) —
// for an instance whose people share a language. Only a tag's shape is checked here; the app
// matches it against the languages it has and ignores one it does not know. Unset, it is left
// out of /api/config and the app behaves as before.
const DEFAULT_LANG = (() => {
  const v = String(process.env.DEFAULT_LANG || '').trim();
  if (!v) return '';
  if (/^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(v)) return v;
  console.warn(`DEFAULT_LANG "${v.slice(0, 40)}" is not a language tag such as pt-BR or de — ignored`);
  return '';
})();
// Whether the address a request came from may be read from the headers a proxy sets. Only the
// sign-in throttle asks (limitAddress below); the bundled compose file sets it, because the API
// is reachable there only through the web container, which overwrites those headers.
const TRUST_PROXY = /^(1|true|yes|on)$/i.test(process.env.TRUST_PROXY || '');
// 90 days keeps someone who trains a few times a week permanently signed in without a stolen
// cookie staying good for a year. Overridable because a family instance and one on the open
// internet don't want the same number. Only affects cookies minted from now on — the expiry is
// baked into each cookie when it's issued, so lowering this never cuts an existing session short.
const SESSION_DAYS = Math.max(1, +(process.env.SESSION_DAYS || 90) || 90);
const MAX_BODY = 5 * 1024 * 1024;
// Secure cookies require HTTPS; over plain http://localhost the flag would drop the cookie
const SECURE = /^https:/i.test(ORIGIN) ? ' Secure;' : '';

fs.mkdirSync(DATA, { recursive: true });
// The image runs as the unprivileged `node` user (uid 1000). A data folder that Docker created as
// root, or that an older root-run image filled, can't be written: say how to fix it and stop,
// instead of failing later on the first write with a bare EACCES.
{
  const probe = path.join(DATA, '.write-test-' + process.pid);
  try { fs.writeFileSync(probe, ''); fs.unlinkSync(probe); }
  catch (e) {
    const uid = typeof process.getuid === 'function' ? process.getuid() : '?';
    const gid = typeof process.getgid === 'function' ? process.getgid() : '?';
    console.error(`gym-api: cannot write to ${DATA} (${e.code || e.message}). This process runs as uid ${uid}.`);
    console.error(`Give it the data folder on the host, e.g.: sudo chown -R ${uid}:${gid} ./data`);
    process.exit(1);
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
const lock = f => { try { fs.chmodSync(path.join(DATA, f), 0o600); } catch { /* not present yet, or host says no */ } };
['secret', 'db.json'].forEach(lock);

/* ---------- secret + db ---------- */
const secretFile = path.join(DATA, 'secret');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(secretFile, 'utf8').trim();

const dbFile = path.join(DATA, 'db.json');
// The server's own state (the owner, the sessions, push subscriptions, API tokens, ...) lives in the
// one Postgres, in `core` (root docs/WAVE3.md, packages/db server-store.ts). A server that kept it in
// db.json moves it there on its first start with the database (importDbJson); db.json is then kept
// aside as db.json.imported and never read again.
const DATABASE = await openDatabase();
// db.json as the server last wrote it before the database: what the import reads. Only a missing
// file starts empty. An unreadable one (a write cut short, a damaged restore) is kept aside and
// db.json.bak, the copy of its last save, is imported instead; with neither readable the server
// refuses to start, saying why, rather than start as a new instance anyone could sign up to.
function loadDb() {
  let raw;
  try { raw = fs.readFileSync(dbFile, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return { users: [], creds: [], subs: [] }; throw e; }
  const parse = text => { const v = JSON.parse(text); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object'); return v; };
  try { return parse(raw); } catch (err) {
    const aside = `${dbFile}.unreadable-${Date.now()}`;
    try { fs.copyFileSync(dbFile, aside); } catch { /* the original stays where it is anyway */ }
    console.error(`db.json cannot be read (${err.message}); kept a copy as ${path.basename(aside)}`);
    try {
      const bak = parse(fs.readFileSync(dbFile + '.bak', 'utf8'));
      console.error('db.json: using db.json.bak, the copy of the last save');
      return bak;
    } catch {
      console.error('db.json: no readable db.json.bak either. Refusing to start: restore db.json from a backup.');
      process.exit(1);
    }
  }
}
let db = await DATABASE.mod.loadServerDb(DATABASE.db);
// What core holds now, to write only what each save changes.
let savedCore = db ? DATABASE.mod.snapshotOf(db) : null;
let importedDbJson = false;
if (!db) { db = loadDb(); importedDbJson = fs.existsSync(dbFile); }
db.users = db.users || [];
db.subs = db.subs || [];
db.sessions = Array.isArray(db.sessions) ? db.sessions : [];   // browsers and devices signed in (sessions.js)
// Left by the passkeys, device links and e-mail sign-in this server no longer has: gone at the
// next save. Their sessions were signed cookies, which no longer verify, so everyone signs in
// once with the password.
delete db.creds; delete db.deviceLinks;
for (const u of db.users) { delete u.email; delete u.pwReset; }
const isAdmin = user => !!user && (user.admin === true || ADMIN_UIDS.includes(user.id));
// The owner is the profile the server belongs to: the one that carries `owner: true` (the first and
// only profile since openForkLift). An instance from before the role has none, so it falls to the
// first ADMIN_UIDS entry that has a profile, then to the oldest admin record.
function ownerId() {
  const flagged = db.users.find(u => u.owner === true && isAdmin(u));
  if (flagged) return flagged.id;
  const fromEnv = ADMIN_UIDS.find(id => db.users.some(u => u.id === id));
  if (fromEnv) return fromEnv;
  return db.users.find(isAdmin)?.id || null;
}
const isOwner = user => !!user && isAdmin(user) && user.id === ownerId();
// Each profile's sharing log (share/<uid>.json): what scoped tokens read and wrote.
const shareLog = createShareLog({ dir: path.join(DATA, 'share'), keepDays: Math.max(0, +(process.env.SHARE_LOG_DAYS || 365) || 0) });
// Saving to core is asynchronous: one save at a time, the next one covering every change made
// meanwhile. json() holds a response until the save in flight is done, so a client is never told
// of a change the database does not have yet. A save that fails stays owed: the next one writes
// everything that differs from what core last took.
let saving = null, saveAgain = false;
function saveDb() {
  if (saving) { saveAgain = true; return saving; }
  saving = (async () => {
    do {
      saveAgain = false;
      try { savedCore = await DATABASE.mod.saveServerDb(DATABASE.db, savedCore, db); }
      catch (e) { console.error('gym-api: saving to the database failed:', e.message); return; }
    } while (saveAgain);
  })().finally(() => { saving = null; });
  return saving;
}
// The first start with the database: what db.json held goes into core, and db.json is kept aside.
if (importedDbJson) {
  await saveDb();
  if (savedCore) {
    for (const f of [dbFile, dbFile + '.bak']) { try { fs.renameSync(f, f.replace(/db\.json/, 'db.json.imported')); } catch { /* not there */ } }
    console.log('gym-api: moved db.json into the database (kept as db.json.imported)');
  }
}
// Flushed before and after the rename (durable.js): a host reset must not bring back the file
// the client was told had been replaced.
function atomicWrite(file, content, mode) { durableWrite(file, content, mode); }
// How many earlier write ids a document keeps (`_wids`, see PUT /api/data): a device that last
// synced more writes ago than this merges on its next pull instead of taking the server's copy.
const WID_KEEP = 50;
const stateFile = uid => path.join(DATA, 'state-' + uid.replace(/[^a-zA-Z0-9_-]/g, '') + '.json');
// The mailbox file of the removed Zepp watch relay: only deleted, with the account.
const watchFile = uid => path.join(DATA, 'watch-' + uid.replace(/[^a-zA-Z0-9_-]/g, '') + '.json');
// When a profile last fetched its document (GET /api/data). The document's own `_ts` moves only
// on a push, so a device that only ever read — a second phone, a profile that trains elsewhere
// and just looks — showed "last sync never" (QA 1.3.9). Kept on the user
// record and written at most every ten minutes per profile, since every foreground return pulls.
const PULL_NOTE_MS = 10 * 60 * 1000;
function notePull(user, now = Date.now()) {
  if (user.lastPull && now - user.lastPull < PULL_NOTE_MS) return;
  user.lastPull = now;
  try { saveDb(); } catch (e) { console.error('db save failed', e.message); }
}
// The later of the last push and the last pull.
const lastSyncOf = (u, S) => Math.max(S?._ts || 0, u?.lastPull || 0) || null;
function readState(uid) {
  try { return JSON.parse(fs.readFileSync(stateFile(uid), 'utf8')); } catch { return null; }
}
// GET and PUT /api/data tell a profile with no state yet from one whose file cannot be read: the
// second answers 503 instead of an empty profile, which a device would adopt, or a write would
// replace, losing what a restore could still bring back.
const UNREADABLE = Symbol('unreadable');
function readStateStrict(uid) {
  let raw;
  try { raw = fs.readFileSync(stateFile(uid), 'utf8'); }
  catch (e) { return e.code === 'ENOENT' ? null : UNREADABLE; }
  try { return JSON.parse(raw); } catch { return UNREADABLE; }
}
// A stored document as a client gets it: without the server's own notes `_unstamped` and `_prior`.
function forClient(S) {
  if (!S || typeof S !== 'object' || !('_unstamped' in S || '_prior' in S)) return S;
  const { _unstamped, _prior, ...rest } = S;
  return rest;
}
// An entry is an object a reader can dereference, and `records` is every entry of a stored
// list. PUT /api/data drops the rest on the way in — a null workout, a routine that is a
// number — and refuses a list that is not an array at all, but a file written before it did
// answers to nobody, and the readers below walk those lists (`r.id`, `w.d`, `.slice()`). One
// throw inside a route that reads them is a 500 for that whole profile. Answering with the
// entries that are there is the honest reading of such a file — what was dropped carried
// nothing to show.
const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const records = v => (Array.isArray(v) ? v.filter(record) : []);

/* ---------- push notifications (Web Push / VAPID) ---------- */
const vapidFile = path.join(DATA, 'vapid.json');
let vapid;
try { vapid = JSON.parse(fs.readFileSync(vapidFile, 'utf8')); }
catch { vapid = webpush.generateVAPIDKeys(); fs.writeFileSync(vapidFile, JSON.stringify(vapid), { mode: 0o600 }); }
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || (SECURE ? ORIGIN : 'mailto:admin@localhost');
webpush.setVapidDetails(VAPID_SUBJECT, vapid.publicKey, vapid.privateKey);

/* A push subscription's `endpoint` is a URL this server connects out to, chosen by whoever is
   signed in — so without a check /api/push/* is a request-forgery lever, and the api container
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
const PUSH_TIMEOUT_MS = 10000;
const PUSH_CONCURRENCY = 6;
const MAX_SUBS_PER_USER = 20;

// Same shape as dns.lookup (net-guard.js guardedLookup), so https.Agent can use it directly.
const PUSH_AGENT = new https.Agent({ lookup: guardedLookup, keepAlive: false });

// Real push services hand out endpoints of a few hundred characters (FCM, Mozilla, Apple are all
// well under 1 KB) and keys of 87 (p256dh, a 65-byte point) and 22 (auth, 16 bytes) base64url
// characters. Everything here lands in db.json, which every save rewrites whole, so nothing bigger
// is ever stored (GHSA-g65f-rj2m-6wj9).
// MAX_PUSH_ENDPOINT comes from net-guard.js, next to the endpoint check itself.
const MAX_PUSH_KEY = 256;
const PUSH_KEY_RE = /^[A-Za-z0-9_\-+/]+={0,2}$/;
function pushKeyError(v) {
  if (typeof v !== 'string' || !v || v.length > MAX_PUSH_KEY || !PUSH_KEY_RE.test(v)) return 'invalid subscription keys';
  return null;
}

// A db.json from before these limits may already carry an oversized row: drop it once at boot,
// before the next save has to write it again.
if (Array.isArray(db.subs)) {
  const n = db.subs.length;
  const tooBig = v => typeof v === 'string' && v.length > MAX_PUSH_KEY;
  // Only size decides here: a row is never dropped for its format, just for being too big to keep.
  db.subs = db.subs.filter(s => !(String(s?.endpoint ?? '').length > MAX_PUSH_ENDPOINT
    || tooBig(s?.keys?.p256dh) || tooBig(s?.keys?.auth)));
  if (db.subs.length !== n) { console.error(`push: dropped ${n - db.subs.length} oversized subscription(s)`); saveDb(); }
}

// `deviceId` narrows the send to the subscriptions one browser registered (the rest-timer alert
// belongs to the device that started the rest, #348); a subscription stored without one (an
// older client) still gets everything, as before. A resting device with no subscription of its
// own gets nothing: the phone in the bag must not ring for a rest timed on the desktop. The
// client re-sends its subscription with its id on every boot, so an id that changed heals there.
async function sendPush(userId, payload, deviceId) {
  let subs = db.subs.filter(s => s.userId === userId);
  if (deviceId) subs = subs.filter(s => !s.deviceId || s.deviceId === deviceId);
  if (!subs.length) return;
  const body = JSON.stringify(payload);
  let dirty = false;
  let next = 0;
  const worker = async () => {
    while (next < subs.length) {
      const sub = subs[next++];
      // Re-judged before every send: PUSH_AGENT never sees a literal address, so an endpoint
      // that is private (however it got into db.json) is dropped here rather than connected to.
      const bad = pushEndpointError(sub.endpoint);
      if (bad) {
        console.error('push endpoint refused', userId, bad);
        db.subs = db.subs.filter(s => s.endpoint !== sub.endpoint); dirty = true;
        continue;
      }
      // urgency 'high' is the one lever we have over delivery speed — iOS/Android throttle
      // low-urgency background push more aggressively under battery-saving modes. TTL is left
      // at the library default (long) so a briefly-offline device still gets it once reconnected,
      // rather than risking it being dropped for the sake of shaving off latency that TTL doesn't
      // actually control anyway.
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body,
          { urgency: 'high', timeout: PUSH_TIMEOUT_MS, agent: PUSH_AGENT });
      } catch (e) {
        console.error('push send failed', userId, e.statusCode, e.body || e.message);
        // 404/410: the push service says the subscription is gone. 403: it refuses our VAPID
        // signature — a subscription made against a key this instance no longer has (data/vapid.json
        // regenerated). Neither will ever deliver again; keeping them only hides the fact from the
        // Settings toggle, which reads the browser's side. The client re-subscribes on its next boot.
        if (e.statusCode === 404 || e.statusCode === 410 || e.statusCode === 403) {
          db.subs = db.subs.filter(s => s.endpoint !== sub.endpoint); dirty = true;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, subs.length) }, worker));
  // Pruning dead subscriptions is bookkeeping, not the send. Most callers do not await this
  // function at all (the rest-timer setTimeout, the Coach proposal hook), so a ./data that cannot
  // be written right now — disk full, read-only mount, EIO — would turn the throw into an
  // unhandled rejection and take the process down. saveDb() never rejects: the row is already gone
  // from db.subs in memory, and a save that fails stays owed to the next one.
  if (dirty) saveDb();
}

// Rest-timer alerts: client schedules on start/extend, cancels on skip or on-screen completion —
// this only fires when the tab was backgrounded/suspended and never got to cancel it itself.
// One timer per device, not per account: a phone resting in the gym and a desktop tab at home
// each carry their own, so the tab's on-screen completion (which cancels) cannot silence the
// phone's alert. A client that sends no device id gets the old account-wide behaviour.
// In memory only — an API restart drops whatever is pending.
const restTimers = new Map(); // `${userId}:${deviceId}` -> Timeout
const restKey = (userId, deviceId) => `${userId}:${deviceId || ''}`;
// A browser holds one device id, so a person has a timer or two pending, never more than the
// devices they train with. Each request with a new id used to leave another hour-long timer (and
// its push to every id-less subscription) behind, without limit; past this many, the oldest goes.
const MAX_REST_TIMERS_PER_USER = 5;
function scheduleRestTimer(userId, deviceId, sec, lang, next = null) {
  const k = restKey(userId, deviceId);
  const t = restTimers.get(k);
  if (t) clearTimeout(t);
  restTimers.delete(k);                     // re-inserted below, so the map stays oldest first
  const mine = [...restTimers.keys()].filter(x => x.startsWith(userId + ':'));
  for (const old of mine.slice(0, Math.max(0, mine.length - MAX_REST_TIMERS_PER_USER + 1))) {
    clearTimeout(restTimers.get(old)); restTimers.delete(old);
  }
  restTimers.set(k, setTimeout(() => {
    restTimers.delete(k);
    sendPush(userId, restTimerPush(lang, next), deviceId);
  }, sec * 1000));
}
function cancelRestTimer(userId, deviceId) {
  // no device id: an older client — clear everything the account has pending, as it always did
  for (const [k, t] of restTimers) {
    if (deviceId ? k === restKey(userId, deviceId) : k.startsWith(userId + ':')) { clearTimeout(t); restTimers.delete(k); }
  }
}
// A device id is what the browser made up for itself (lib/push.js): one short token per browser
// profile, nothing identifying. Anything else is treated as absent.
const deviceIdOf = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : undefined);

// "Workout planned today" reminder — one per user per day, at their chosen time.
// effectiveRoutineId (queue-aware) lives in ./queue.js — see there for the DONE RULE.
// Computes "now" in an arbitrary IANA zone (e.g. "Europe/Lisbon") instead of the server's own —
// each user's reminder fires by their own clock, wherever they and their phone actually are.
function userNow(tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).formatToParts(new Date());
    const g = t => parts.find(p => p.type === t)?.value;
    const date = `${g('year')}-${g('month')}-${g('day')}`;
    // Weekday is derived from the zone's own date, not the server's — a Sunday-evening review
    // has to be Sunday where the user is, which is what the reminder already assumes for time.
    return { date, hhmm: `${g('hour')}:${g('minute')}`, weekday: new Date(date + 'T12:00:00Z').getUTCDay() };
  } catch { return null; } // unknown/invalid tz string — skip this user rather than guess
}
// The tick used to want the exact minute: `reminder.time === now.hhmm`, checked every 10 s. Any
// restart, redeploy or stalled event loop across that one minute lost the whole day's reminder —
// "sometimes it just doesn't come". A reminder that is due is now sent for up to this many
// minutes after its time, once per local date (`user.lastReminder`); later than that it is
// skipped rather than delivered at a time nobody asked for.
const REMINDER_WINDOW_MIN = 15;
// How often the tick looks. 10 s keeps a reminder within ~9 s of its minute; the tests shorten it.
const REMINDER_TICK_MS = Math.max(50, +(process.env.REMINDER_TICK_MS || 10000));
const hhmmToMin = v => {
  const m = /^(\d{2}):(\d{2})$/.exec(v || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
// Minutes since the reminder's time on the user's clock; negative before it, NaN when either
// side does not parse. Same-day only — a 23:55 reminder is not owed at 00:05 the next day.
const minutesLate = (time, now) => hhmmToMin(now.hhmm) - hhmmToMin(time);
// The tick reads every subscribed user's state file every 10 s. Most of those files do not
// change between ticks; a stat is far cheaper than a read and a parse of a state that can be
// megabytes, and it keeps the tick short — a slow tick was one more way to miss the minute.
//
// What it holds is a whole parsed state per user, and a state can be megabytes, so the two
// bounds below are what keep it a cache rather than a leak on an instance with more than one
// person on it: an entry nobody has touched for ten minutes is dropped, and the map never holds
// more than STATE_CACHE_MAX users. Map iteration order is insertion order, so re-inserting on
// every hit makes the first key the least recently hit one — which is the one to evict.
const STATE_CACHE_MAX = 64;
// Ten minutes: far longer than the gap between a client's polls (30 s) or the reminder tick's
// (10 s), so nobody who is actually using the instance is ever evicted by age; the tests shorten
// it, as they do REMINDER_TICK_MS.
const STATE_CACHE_TTL_MS = Math.max(50, +(process.env.STATE_CACHE_TTL_MS || 600000) || 600000);
const stateCache = new Map(); // uid -> { mtimeMs, size, hitAt, S }
function readStateCached(uid) {
  let st;
  try { st = fs.statSync(stateFile(uid)); } catch { stateCache.delete(uid); return null; }
  const now = Date.now();
  for (const [k, v] of stateCache) if (now - v.hitAt > STATE_CACHE_TTL_MS) stateCache.delete(k);
  const hit = stateCache.get(uid);
  stateCache.delete(uid);                       // re-inserted below, so the map stays in hit order
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    hit.hitAt = now;
    stateCache.set(uid, hit);
    return hit.S;
  }
  const S = readState(uid);
  stateCache.set(uid, { mtimeMs: st.mtimeMs, size: st.size, hitAt: now, S });
  while (stateCache.size > STATE_CACHE_MAX) stateCache.delete(stateCache.keys().next().value);
  return S;
}

// The write every route that replaces a profile's document ends in: PUT /api/data, and a scoped
// token's PUT /api/token/data (tokens.js). `cur` is the stored document, `state` the one to store
// (mutated), `overRead` whether the writer sent the revision it read and it is the current one.
// → { status, body } for the answer.
function commitState(uid, cur, state, { overRead = false, stamped = false } = {}) {
  const curRev = cur?._rev || 0;
  delete state.active;              // in-progress workouts stay device-local
  // "Reset everything" stamps the profile (`resetAt`, with `resetIds`: what it wiped). The stamp
  // only moves forward: a write without it, or with an older one — a client from before it, a
  // backup restored over the profile — keeps the stored stamp. Otherwise every device that saw
  // the reset would take that copy for one older than the reset, and wipe it again on its next
  // merge (frontend/src/lib/sync-merge.js).
  const storedReset = Number(cur?.resetAt) || 0;
  if (storedReset > (Number(state.resetAt) || 0)) {
    state.resetAt = cur.resetAt;
    if (cur.resetIds && typeof cur.resetIds === 'object') state.resetIds = cur.resetIds;
    else delete state.resetIds;
  }
  // The records of removals and edits only grow, and what a writer that does not stamp its own
  // changes (an older app, an API script) changed is stamped here, so it is neither wiped nor
  // undone by the next device that merges (sync-stamps.js).
  // A document nested too deep to compare is the bad request the stringify below refuses too.
  const report = {};
  try { stampPut(cur, state, { overRead, stamped, report }); }
  catch (e) { if (e instanceof RangeError) return { status: 400, body: { error: 'invalid state' } }; throw e; }
  state._rev = curRev + 1;          // server-owned; whatever the client sent is ignored
  // A writer that does not stamp (an older app) takes the revision it is told for the document it
  // sent, and only reads the profile again once the revision moves. When the server put back
  // something it left out or set back (sync-stamps.js), the document stored is not that one: it
  // goes in one revision further, so the writer's next check of the revision (every half minute)
  // finds it moved and reads it, and its next push over the one it was told is a conflict to merge.
  if (report.changed) state._rev = curRev + 2;
  state._wids = [...(Array.isArray(cur?._wids) ? cur._wids : []), ...(cur?._wid ? [cur._wid] : [])]
    .filter(x => typeof x === 'string').slice(-WID_KEEP);
  state._wid = crypto.randomBytes(8).toString('hex');
  // JSON.parse takes any nesting, JSON.stringify recurses and runs out of stack on a document
  // nested some thousands deep. No client builds one; it is a bad request, not a server error.
  let text;
  try { text = JSON.stringify(state); }
  catch (e) { if (e instanceof RangeError) return { status: 400, body: { error: 'invalid state' } }; throw e; }
  atomicWrite(stateFile(uid), text);
  // The stat cache cannot see this write on its own: mtime granularity is 4 ms here (ext4 on
  // this kernel — 3901 of 3999 back-to-back same-size writes shared one timestamp), and a
  // `_rev` going from 7 to 8 does not change the file's size, so two writes inside one 4 ms
  // tick are the same (mtimeMs, size) key. A reader that sampled between them would then serve
  // the old revision until some later write happened to land on a different tick. This is the
  // only writer of a state file in the tree, so evicting here is the whole fix.
  stateCache.delete(uid);
  // Starts (or stops) the grace clock of every stored file this write stopped (or started)
  // referencing. Bookkeeping only: the state is already saved, so nothing here may turn a
  // successful write into an error.
  if (MEDIA_ON) {
    try { MEDIA.noteState(uid, state); } catch (e) { console.error('media noteState', e); }
  }
  // The owner's document is also kept as records in Postgres while it is on (records.js).
  if (recordsOn() && uid === ownerId()) writeThrough(cur || {}, state);
  return { status: 200, body: { ok: true, ts: state._ts || null, rev: curRev + 1, wid: state._wid } };
}
// Missed-workout nudge (nudge.js): opt-in on top of the reminder, so it needs everything the
// reminder does (a push subscription, the reminder on, a zone). Owed from 20:00 — or 2 h after the
// reminder — until 21:30 on the user's clock, the same catch-up idea as the reminder's window: a
// restart inside the evening still sends it. Once per local date (`user.lastNudge`), never while
// a workout is on screen, and nudgeFor() decides the day and the back-off.
function nudgeTick(user, S, now) {
  if (!S.reminder.nudge || user.lastNudge === now.date) return;
  if (!nudgeWindowOpen(S.reminder.time, now.hhmm)) return;
  if (livePresence(user.id)) return; // a session is under way — today's workout in the making
  const rid = nudgeFor(S, now.date);
  if (!rid) return;
  const routine = (S.routines || []).find(r => r?.id === rid);
  console.log('nudge firing', user.id, rid);
  user.lastNudge = now.date;
  saveDb();
  sendPush(user.id, nudgePush(S.lang, toneOf(S.reminder), routine, now.date));
}
// What the tick needs to know before it reads a whole state: the reminder settings, kept per user against the state file's mtime and size. The state cache
// above holds at most STATE_CACHE_MAX documents, and the tick walks every subscribed user in the
// same order, so past that many it missed on every lookup and parsed every state every 10 s: a
// handful of accounts with multi-megabyte states stalled the instance for everyone. A summary is
// a few bytes, so there is one for every user, and a full read happens only while one of that
// user's windows is open and something could still be sent.
const stateSummaries = new Map(); // uid -> { mtimeMs, size, rem, settled, ... }
function stateSummary(uid) {
  let st;
  try { st = fs.statSync(stateFile(uid)); } catch { stateSummaries.delete(uid); return null; }
  const had = stateSummaries.get(uid);
  if (had && had.mtimeMs === st.mtimeMs && had.size === st.size) return had;
  const S = readStateCached(uid);
  const r = S?.reminder;
  const sum = {
    mtimeMs: st.mtimeMs, size: st.size,
    rem: r && typeof r === 'object' ? { on: !!r.on, tz: r.tz, time: r.time, nudge: !!r.nudge } : { on: false },
    settled: '',   // a local date the reminder was found to owe nothing on, for this file
    chk: (() => { const c = checkinReminderOf(S); return { on: c.on && Object.keys(c.items).length > 0, tz: c.tz || r?.tz, time: c.time }; })(),
    chkSettled: '',   // a local date the check-in reminder was found to owe nothing on
  };
  stateSummaries.set(uid, sum);
  return sum;
}
// The check-in reminder (checkin-reminder.js, frontend/src/lib/checkin-reminder.js): one push on a
// day where a measurement, a weigh-in or a progress photo is due, at its own time on the user's
// clock, with the same catch-up window and once-per-date rule as the workout reminder
// (`user.lastCheckin`). Its own switch: it goes out with the workout reminder off too.
function checkinTick(user, sum) {
  const now = userNow(sum.chk.tz || 'UTC');
  if (!now || user.lastCheckin === now.date || sum.chkSettled === now.date) return;
  const late = minutesLate(sum.chk.time, now);
  if (!(late >= 0 && late <= REMINDER_WINDOW_MIN)) return;
  const S = readStateCached(user.id);
  const kind = checkinDueKind(checkinDueKeys(S, now.date));
  if (!kind) { sum.chkSettled = now.date; return; }
  console.log('checkin reminder firing', user.id, kind);
  user.lastCheckin = now.date;
  saveDb();
  sendPush(user.id, checkinPush(S?.lang, kind));
}
setInterval(() => {
  for (const user of db.users) {
    if (user.disabled) continue;            // locked out everywhere, reminders included
    if (!db.subs.some(s => s.userId === user.id)) continue;
    // One user's state file is one user's problem: a shape this tick cannot read is logged and
    // skipped, not allowed to take the process — and everyone else's reminders — down with it.
    // PUT /api/data refuses the obvious shapes, but a file already on disk answers to nobody.
    try {
      const sum = stateSummary(user.id);
      if (sum?.chk?.on) checkinTick(user, sum);
      if (!sum?.rem.on) continue;
      const now = userNow(sum.rem.tz || 'UTC');
      if (!now) continue;
      const late = minutesLate(sum.rem.time, now);
      const reminderOpen = late >= 0 && late <= REMINDER_WINDOW_MIN && user.lastReminder !== now.date && sum.settled !== now.date;
      const nudgeOpen = sum.rem.nudge && user.lastNudge !== now.date && nudgeWindowOpen(sum.rem.time, now.hhmm);
      if (!reminderOpen && !nudgeOpen) continue;
      const S = readStateCached(user.id);
      if (!S?.reminder?.on) continue;
      if (nudgeOpen) nudgeTick(user, S, now);
      if (!reminderOpen) continue;
      // Nothing below depends on anything but the file, so an answer of "nothing owed today"
      // holds until the file changes (which drops the summary) or the date does.
      if ((S.workouts || []).some(w => w?.d === now.date)) { sum.settled = now.date; continue; }
      if (excusedOn(S, now.date)) { sum.settled = now.date; continue; } // noted as sick, away, … (nudge.js excusedOn)
      const rid = effectiveRoutineId(S, now.date);
      if (!rid) { sum.settled = now.date; continue; } // rest day — nothing planned
      const routine = (S.routines || []).find(r => r?.id === rid);
      console.log('reminder firing', user.id, rid);
      user.lastReminder = now.date;
      saveDb();
      sendPush(user.id, dayReminderPush(S.lang, routine));
    } catch (e) {
      console.error('reminder tick', user.id, e);
    }
  }
// Checked every 10s (not 60s) — ticks aren't aligned to the top of the minute, so a 60s
// interval could sit on your target minute for up to 59s before noticing. 10s caps that at ~9s.
}, REMINDER_TICK_MS).unref();

/* ---------- sessions (sessions.js) ---------- */
// With the __Host- prefix the *browser* guarantees the cookie is host-only (no Domain attribute
// is even allowed), which is what stops a sibling subdomain from planting a second session cookie
// for the shared parent domain and having it shadow the real one. The prefix also requires
// Secure, so it only works on an https ORIGIN; over plain http://localhost the plain name is used.
const COOKIE = SECURE ? '__Host-gymsid' : 'gymsid';
const LEGACY_COOKIE = 'gymsid';
// Every value for a given name, in the order the browser sent them.
function cookieValues(req, name) {
  const out = [];
  for (const c of (req.headers.cookie || '').split(';')) {
    const i = c.indexOf('=');
    if (i < 0) continue;
    if (c.slice(0, i).trim() === name) out.push(c.slice(i + 1).trim());
  }
  return out;
}
// Both names are read on the way in: a proxy that ends TLS in front of a plain-http ORIGIN, and
// the tests, send the plain one.
function cookieToken(req) {
  for (const name of (COOKIE === LEGACY_COOKIE ? [COOKIE] : [COOKIE, LEGACY_COOKIE])) {
    const vals = cookieValues(req, name);
    if (!vals.length) continue;
    // Two different values under one name is not something a browser does on its own: somebody
    // else got to set one. There is no safe way to guess which is the real session, so both are
    // refused.
    if (vals.some(v => v !== vals[0])) return null;
    return vals[0];
  }
  return null;
}
// The session behind a request: { user, row, bearer }, `bearer` when it came in an
// Authorization header (the phone app) rather than the cookie, or null for none at all.
function sessionOf(req) {
  const auth = req.headers.authorization || '';
  const cookie = cookieToken(req);
  const s = sessionUser(cookie || (auth.startsWith('Bearer ') ? auth.slice(7).trim() : null));
  return s && { ...s, bearer: !cookie };
}
// The session a token stands for, { user, row }, or null.
function sessionUser(tok) {
  if (!tok) return null;
  const row = findSession(db, tok);
  if (!row) return null;
  const user = db.users.find(u => u.id === row.userId) || null;
  if (!user || user.disabled) return null;
  if (touchSession(row, { days: SESSION_DAYS })) {
    try { saveDb(); } catch (e) { console.error('db save failed', e.message); }
  }
  return { user, row };
}
function readSession(req) {
  return sessionOf(req)?.user || null;
}
setInterval(() => { if (sweepSessions(db)) { try { saveDb(); } catch (e) { console.error('db save failed', e.message); } } }, 3600000).unref();
// SESSION_SAMESITE=strict keeps the session cookie off every request another site starts.
const SAME_SITE = /^strict$/i.test(process.env.SESSION_SAMESITE || '') ? 'Strict' : 'Lax';
const expireCookie = name => `${name}=; Path=/; Max-Age=0; HttpOnly;${SECURE} SameSite=${SAME_SITE}`;
function sessionCookie(token) {
  const fresh = `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly;${SECURE} SameSite=${SAME_SITE}`;
  return COOKIE === LEGACY_COOKIE ? [fresh] : [fresh, expireCookie(LEGACY_COOKIE)];
}
const clearCookie = COOKIE === LEGACY_COOKIE
  ? [expireCookie(LEGACY_COOKIE)]
  : [expireCookie(COOKIE), expireCookie(LEGACY_COOKIE)];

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
// The phone app's two ways in (POST /api/login/device, /api/register/device) are exempt, and have
// to be: the app calls them from its own WebView origin, which is never ORIGIN. They are not a
// hole: they set no cookie, and the token comes back in the body, which a cross-site form or a
// no-cors fetch cannot read.
//
// The browser's password routes are deliberately NOT exempt: a cross-site POST that set a cookie
// would let any site sign a visitor's browser in or out behind their back (login CSRF).
// A scoped token's write (tokens.js) is the same kind: the token in the
// Authorization header is the only credential the route reads, and no browser attaches one.
// The connector's OAuth registration and token exchange (oauth.js) are called by the assistant's
// own server: the code and verifier in the body are the credential, and no cookie is read.
const CSRF_EXEMPT = new Set(['POST /api/oauth/register', 'POST /api/oauth/token', 'POST /api/oauth/revoke', 'PUT /api/token/data', 'POST /api/login/device', 'POST /api/register/device']);
// The ways in: the password in the body is the credential, never a Bearer, so a Bearer buys no
// shortcut on them (csrfOk below).
const SIGN_IN_ROUTES = new Set(['POST /api/login/password', 'POST /api/register/password', 'POST /api/login/device', 'POST /api/register/device']);

const originsMatch = (a, b) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
// Whether a Bearer is the credential that would act on this request: it verifies, and no session
// cookie sits beside it (readSession takes the cookie first, so a cookie is what would act then).
function bearerAuthenticates(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ') || cookieToken(req)) return false;
  return !!sessionUser(auth.slice(7).trim());
}
function csrfOk(req, key) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (CSRF_EXEMPT.has(key)) return true;
  // The paired mobile app authenticates with a Bearer token. A browser never attaches one on its
  // own, so there is no ambient authority for a hostile page to borrow and no origin to check.
  // That holds only when the Bearer is the credential that acts, so it has to authenticate by
  // itself: a header that merely starts with "Bearer " used to switch the check off, and then
  // readSession acted on the session cookie next to it — safe only because the CORS preflight
  // never allows credentials. And it buys nothing on the sign-in routes, where the body carries
  // the credential and a Bearer never is.
  if (!SIGN_IN_ROUTES.has(key) && bearerAuthenticates(req)) return true;
  // Sec-Fetch-Site is set by the browser itself and no page can forge it, and it states exactly
  // the property wanted here — more precisely than comparing origins can. 'same-origin' is the
  // app talking to its own backend; a hostile page reports 'cross-site'; a sibling subdomain,
  // the case SameSite=Lax misses entirely, reports 'same-site'. It is also what keeps the Vite
  // dev server working, where the page is on another port and its Origin is legitimately not
  // ORIGIN. Absent on older Safari and on proxies that strip it, hence the fallback below.
  const site = req.headers['sec-fetch-site'];
  if (site) return site === 'same-origin' || site === 'none';
  const origin = req.headers.origin;
  // No Origin header at all means no browser sent this — curl, a script, a monitoring check.
  // Browsers put an Origin on every state-changing request and a page cannot suppress it, so the
  // forgery this exists to stop always carries one.
  if (!origin) return true;
  return originsMatch(origin, ORIGIN);
}

/* ---------- helpers ---------- */
function json(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  const send = () => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(extraHeaders || {}) });
    res.end(body);
  };
  // A change this request made is in the database before the client hears of it (saveDb).
  if (saving) saving.then(send, send); else send();
}
// A request the caller got wrong. The catch-all at the bottom answers it with this status and
// message and does not log it: three of the routes below are reachable without a session, and a
// stack trace per malformed body would let anyone fill the container log with noise that looks
// like a crash. Anything else that escapes a handler is still a real 500 and still logged.
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
// `gzip`: the route takes a body sent with Content-Encoding: gzip (PUT /api/data, the sync push,
// #1489). The wire cap above still holds, and so does the same cap on what the body unzips to:
// a few KB that would grow past MAX_BODY stop unzipping right there (maxOutputLength) and are a
// 413 like any other big body, so a gzip bomb costs the server 5 MiB at most. Only a route that
// asks, after its session check: a stranger's 5 KB never buys 5 MiB of unzipping. Everywhere
// else, and on any route for a body without the header, nothing changed.
const gunzipBody = raw => {
  try { return zlib.gunzipSync(raw, { maxOutputLength: MAX_BODY }); }
  catch (e) {
    if (e && e.code === 'ERR_BUFFER_TOO_LARGE') throw new HttpError(413, 'body too large');
    throw new HttpError(400, 'invalid gzip');
  }
};
// The owner's session in front of the sync routes, and the database behind them.
async function nutritionRoute(req, res) {
  const user = readSession(req);
  if (!user) return json(res, 401, { error: 'not signed in' });
  if (!isOwner(user)) return json(res, 403, { error: 'only the owner has nutrition data' });
  if (!(await serveNutrition(req, res, new URL(req.url, 'http://x'), true))) json(res, 404, { error: 'not found' });
}
async function syncGate(req, res) {
  const user = readSession(req);
  if (!user) { json(res, 401, { error: 'not signed in' }); return null; }
  if (!isOwner(user)) { json(res, 403, { error: 'only the owner has records' }); return null; }
  const r = recordStore();
  if (!r) { json(res, 503, { error: recordsOn() ? 'records not ready' : 'records off', code: recordsOn() ? 'records-not-ready' : 'records-off' }); return null; }
  return { ...r, user };
}
// The owner's document after a device wrote records (records.js mirror): the profile as the
// records hold it, with the document's own bookkeeping, one revision further, so an app that
// still syncs the document reads it. Not written through: it came from the records.
function mirrorToDocument(uid) {
  mirror({
    rev: () => { const S = readStateStrict(uid); return S === UNREADABLE ? -1 : (S?._rev || 0); },
    write: profile => {
      const cur = readStateStrict(uid);
      if (cur === UNREADABLE) return;
      const next = Object.fromEntries(Object.entries(cur || {}).filter(([k]) => !(k in profile) && !isProfileField(k)));
      Object.assign(next, profile);
      next._rev = (cur?._rev || 0) + 1;
      next._wids = [...(Array.isArray(cur?._wids) ? cur._wids : []), ...(cur?._wid ? [cur._wid] : [])].filter(x => typeof x === 'string').slice(-WID_KEEP);
      next._wid = crypto.randomBytes(8).toString('hex');
      next._ts = Date.now();
      atomicWrite(stateFile(uid), JSON.stringify(next));
      stateCache.delete(uid);
      if (MEDIA_ON) { try { MEDIA.noteState(uid, next); } catch (e) { console.error('media noteState', e); } }
    },
  });
}
// A top-level key of the document that the records hold (the rest is bookkeeping, records.js).
const isProfileField = k => !k.startsWith('_') && !['active', 'deleted', 'edited', 'undone', 'resetAt', 'resetIds'].includes(k);

function readBody(req, { gzip = false } = {}) {
  return new Promise((resolve, reject) => {
    let size = 0, over = false; const chunks = [];
    req.on('data', d => {
      size += d.length;
      if (over) {
        // The 413 is already on its way. The rest of the upload is read and thrown away rather
        // than the socket destroyed under it: closing with unread bytes on the wire makes the
        // kernel send a reset, and a client (node's own http client included) that hits the
        // reset before it has parsed the answer reports a dropped connection instead of the
        // 413. A client that keeps streaming past twice the cap is not a mistaken one, and is
        // cut off.
        if (size > 2 * MAX_BODY) req.destroy();
        return;
      }
      if (size > MAX_BODY) {
        over = true; chunks.length = 0;
        reject(new HttpError(413, 'body too large'));
        return;
      }
      chunks.push(d);
    });
    req.on('end', () => {
      if (over) return;
      if (!chunks.length) return resolve({});
      // A body has to say it is JSON. The three types a form can send, and the ones a no-cors
      // fetch can send, are exactly the ones that need no CORS preflight; parsing them anyway
      // let another site's form reach any route that reads a body, and on the passkey sign-in
      // that meant setting the victim's session to an account the attacker holds. Every client
      // in the tree already sends application/json (lib/api.js, sw.js).
      if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '')) {
        return reject(new HttpError(415, 'content-type must be application/json'));
      }
      let raw = Buffer.concat(chunks);
      if (gzip) {
        const enc = String(req.headers['content-encoding'] || '').trim().toLowerCase();
        if (enc === 'gzip') {
          try { raw = gunzipBody(raw); } catch (e) { return reject(e); }
        } else if (enc && enc !== 'identity') {
          return reject(new HttpError(415, 'content-encoding must be gzip or none'));
        }
      }
      let body;
      try { body = JSON.parse(raw.toString('utf8')); }
      catch { return reject(new HttpError(400, 'invalid json')); }
      // Every handler reads fields off the result, so a JSON `null`, string, number or array is
      // as much a client mistake as unparseable text — refused once here rather than dereferenced
      // (and turned into a TypeError) in each route.
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(new HttpError(400, 'invalid json'));
      resolve(body);
    });
    // A browser hanging up mid-body — which is what pagehide does to an in-flight sync — is not
    // the caller getting a request wrong, it is nobody being left to answer. Marked so the
    // catch-all at the bottom says one line instead of a stack trace and a 500 into a dead socket.
    req.on('error', e => reject(Object.assign(e, { clientGone: true })));
  });
}
// A caller-supplied field that is meant to be text. String() alone is not safe on a parsed body:
// `{"code":{"toString":1}}` is valid JSON and String() throws on it.
const text = v => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const b64uToBuf = s => Buffer.from(s, 'base64url');

/* ---------- live presence (in-memory) ---------- */
// Clients heartbeat /api/activity while a workout is on screen; the reminders read it, so nobody
// is nudged to train mid-workout. Purely ephemeral — never persisted. Expires shortly after the last ping.
const presence = new Map();               // uid -> { name, exIdx, exTotal, setsDone, setsTotal, startedAt, updatedAt, hiddenAt? }
const PRESENCE_TTL = 70000;               // ~3.5× the 20s client heartbeat
// A "left" signal with reason `hidden` (the workout page went to the background) marks the row
// away at that moment instead of dropping it. A phone locked between sets keeps the page running
// and heartbeating, and the next heartbeat clears the mark, so the athlete never blinks off the
// list; an iOS home-screen app swiped away sends `hidden` and nothing after it, so it is gone
// this long after instead of the full TTL. Two heartbeat intervals and 5 s: browsers throttle a
// hidden page's timers, so its first heartbeat after the hide can run late, and one late
// heartbeat must not take a locked phone off the list.
const PRESENCE_HIDDEN_GRACE = 45000;
// Whether a row counts as "training now". The one place that decides it: the reminders and the
// sweep below both ask here.
const presenceListed = (p, now) =>
  now - p.updatedAt < PRESENCE_TTL && (p.hiddenAt === undefined || now - p.hiddenAt < PRESENCE_HIDDEN_GRACE);
function livePresence(uid) {
  const p = presence.get(uid);
  if (!p) return null;
  if (!presenceListed(p, Date.now())) { presence.delete(uid); return null; }
  const { hiddenAt: _away, ...live } = p;   // the mark is bookkeeping; callers get the row it always was
  return live;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of presence) if (!presenceListed(v, now)) presence.delete(k); }, 30000).unref();

/* ---------- audit log ---------- */
// Who signed in, who tried and failed, and what an admin changed. One JSON object per line in
// ./data/audit.log, appended and never rewritten in place. It deliberately does not live in
// db.json: that file is rewritten whole on every save, and the login/register handshakes are
// unauthenticated and unthrottled by design (see SECURITY.md; only the optional password routes
// are throttled, below), so an audit trail in there would turn one bogus request into a full
// db.json rewrite. A line torn by a crash costs one event and is dropped on read.
//
// On by default. It records strictly less than the instance already holds — every account is in
// db.json and every workout is in state-<uid>.json, both readable by any admin — and a security
// feature that ships switched off protects nobody. IP addresses are the exception: off unless you
// ask for them, because they are the one field here that says where somebody physically is.
const AUDIT_ON = !/^(0|false|no|off)$/i.test(process.env.AUDIT_LOG || '');
const AUDIT_MAX = Math.max(0, +(process.env.AUDIT_MAX || 5000) || 0);     // 0 = no count cap
const AUDIT_DAYS = Math.max(0, +(process.env.AUDIT_DAYS || 90) || 0);     // 0 = no age cap
const AUDIT_IP = /^full$/i.test(process.env.AUDIT_IP || '') ? 'full'
  : /^(1|true|yes|on|net)$/i.test(process.env.AUDIT_IP || '') ? 'net' : 'off';
const auditFile = path.join(DATA, 'audit.log');
let auditSeq = 0;      // never reset, not even by a clear — a wiped log leaves a visible id gap
let auditCount = 0;

// Which header holds the caller depends on what is in front of the API. CF-Connecting-IP comes
// first because a Cloudflare tunnel does NOT forward the client in X-Forwarded-For — that header
// then only carries the tunnel's own container, which looks like a valid answer and isn't. After
// that, the first entry of X-Forwarded-For is the client and everything behind it is our own hops.
// All three are only as trustworthy as the proxy in front: it has to overwrite them rather than
// pass a client-supplied one through. In 'net' mode only the network survives — enough to tell
// one source from another, not enough to point at a person.
function clientIp(req) {
  if (AUDIT_IP === 'off') return null;
  const raw = String(req.headers['cf-connecting-ip'] || '').trim()
    || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || String(req.headers['x-real-ip'] || '').trim()
    // Nothing in front at all: the socket peer is the client, and it cannot be forged. Behind
    // the bundled web container a header always wins before this is reached.
    || String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim();
  const ip = raw.replace(/^\[|\]$/g, '').slice(0, 45);
  if (!/^[0-9a-fA-F:.]{3,45}$/.test(ip)) return null;    // never store a header verbatim
  if (AUDIT_IP === 'full') return ip;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.replace(/\.\d{1,3}$/, '.0/24');
  const g = ip.split(':').filter(Boolean).slice(0, 3).join(':');
  return g ? g + '::/48' : null;
}

function auditLines() {
  let text;
  try { text = fs.readFileSync(auditFile, 'utf8'); } catch { return []; }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    try { const r = JSON.parse(line); if (r && r.id && r.ev) rows.push(r); } catch { /* torn line */ }
  }
  return rows;
}
// Retention is a cap, not an archive: age first, then the newest AUDIT_MAX of what's left.
function auditKeep(rows) {
  let out = rows;
  if (AUDIT_DAYS) { const cut = Date.now() - AUDIT_DAYS * 86400000; out = out.filter(r => r.ts >= cut); }
  if (AUDIT_MAX && out.length > AUDIT_MAX) out = out.slice(out.length - AUDIT_MAX);
  return out;
}
function compactAudit() {
  const rows = auditLines();
  for (const r of rows) if (+r.id > auditSeq) auditSeq = +r.id;
  const keep = auditKeep(rows);
  auditCount = keep.length;
  if (keep.length === rows.length) return;
  try { atomicWrite(auditFile, keep.map(r => JSON.stringify(r)).join('\n') + (keep.length ? '\n' : '')); }
  catch (e) { console.error('audit compact failed', e.message); }
}

// Never throws: a log that can't be written must not break signing in.
function audit(req, ev, f = {}) {
  if (!AUDIT_ON) return;
  const rec = { id: ++auditSeq, ts: Date.now(), ev, ok: f.ok !== false };
  if (f.user) { rec.uid = f.user.id; rec.name = String(f.user.name || '').slice(0, 40); }
  else {
    if (f.uid) rec.uid = f.uid;
    if (f.name) rec.name = String(f.name).slice(0, 40);
  }
  if (f.target) { rec.tgt = f.target.id; rec.tname = String(f.target.name || '').slice(0, 40); }
  if (f.msg) rec.msg = String(f.msg).slice(0, 120);
  // What a failed proof of ownership was guarding (proveOwner): 'email', 'passkey-add', …
  if (f.act) rec.act = String(f.act).slice(0, 40);
  const ip = clientIp(req);
  if (ip) rec.ip = ip;
  try { fs.appendFileSync(auditFile, JSON.stringify(rec) + '\n'); }
  catch (e) { return console.error('audit write failed', e.message); }
  // Amortized: a 5000-event cap rewrites the file once per ~1250 events.
  if (AUDIT_MAX && ++auditCount > AUDIT_MAX * 1.25) compactAudit();
}
if (AUDIT_ON) {
  compactAudit();                                // prune on boot, seed auditSeq/auditCount
  setInterval(compactAudit, 3600000).unref();    // honour AUDIT_DAYS on an idle instance too
}

/* ---------- sign-in throttle ---------- */
// The password routes are counted (rate-limit.js). Their failures are written to the audit log,
// but only a few per address a minute (auditFail below), so a flood of junk cannot push
// everything else out of it. Three counts:
//
//   AUTH_BURST   every request to a counted route, 60 a minute per address. Enough for a
//                household behind one proxy; not enough to run scrypt as fast as one client
//                can ask.
//   ADDR_FAILS   wrong passwords per address: 20 free, then a pause of 30 s
//                that doubles up to 15 min.
//   ACCOUNT_FAILS  wrong passwords per *account*, whoever sends them: 5 free, then 1 min
//                doubling up to 1 h, forgotten after a day without one or on the next success.
//                This is the one that protects the password: an address is cheap to change, an
//                account is not.
//
// A password check is counted against the name and the address the moment it starts, not when
// its answer comes back (passwordAttempt below): scrypt takes a tenth of a second, and counting
// afterwards let a burst sent at once be checked in full under a single allowance.
//
// Behind a proxy every request can come from the same address (the bundled web container passes
// the real one on; a second proxy in front of it may not). Then the per-address counts act for
// the whole instance: one client can pause *password* sign-in for everybody for a while, and the
// per-name pause is what still protects each password.
const AUTH_BURST = createWindow({ max: 60, windowMs: 60000 });
const ADDR_FAILS = createBackoff({ free: 20, baseMs: 30000, maxMs: 15 * 60000, forgetMs: 3600000 });
const ACCOUNT_FAILS = createBackoff({
  free: 5, baseMs: 60000, maxMs: 3600000, forgetMs: 24 * 3600000,
  // At most one per profile with a password, so this cannot grow without bound.
  keep: k => k.startsWith('acct:') && hasPassword(db.users.find(u => u.id === k.slice(5)))
});
setInterval(() => { AUTH_BURST.sweep(); ADDR_FAILS.sweep(); ACCOUNT_FAILS.sweep(); }, 60000).unref();

const THROTTLED = {
  'POST /api/login/password': 'password', 'POST /api/login/device': 'password',
  'POST /api/register/password': 'signup', 'POST /api/register/device': 'signup',
  'POST /api/account/password': 'password'
};


// Which address the throttle counts against. Unlike clientIp() above, which only labels a log
// line, this decides who is refused, so a header is believed only when TRUST_PROXY says the API
// sits behind a proxy that sets it. X-Forwarded-For is read from the right: the last entry is
// the one the trusted proxy added, anything before it is whatever the client claimed. An IPv6
// client is counted by its /64, which is what one household or one VPS is handed — counting the
// full address would give an attacker 2^64 fresh starts.
function limitAddress(req) {
  const sock = String(req.socket?.remoteAddress || '');
  let raw = sock;
  if (TRUST_PROXY) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(v => v.trim()).filter(Boolean);
    raw = String(req.headers['cf-connecting-ip'] || '').trim() || xff[xff.length - 1]
      || String(req.headers['x-real-ip'] || '').trim() || sock;
  }
  raw = raw.replace(/^\[|\]$/g, '');
  const g = ipv6Groups(raw.toLowerCase());
  if (g) {
    if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
    return g.slice(0, 4).map(x => x.toString(16)).join(':') + '::/64';
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) ? raw : 'unknown';
}
function tooMany(res, secs) {
  json(res, 429, { error: 'too many attempts, try again later', code: 'locked', retryAfter: secs }, { 'Retry-After': String(secs) });
}
// Whether the caller's address is paused for `kind`, answering 429 when it is. A route asks this
// again right before the check it guards, with no await in between: the dispatcher asked before
// the body was read, and requests sent at once all pass that one together.
function addressPaused(req, res, kind) {
  const wait = ADDR_FAILS.retryAfter(kind + '|' + limitAddress(req));
  if (wait) tooMany(res, wait);
  return wait > 0;
}
// One wrong answer against the caller's address. The pause it starts, if any, is recorded once
// — not every refused request after it, which anyone could use to fill the log.
function strikeAddress(req, kind) {
  const lock = ADDR_FAILS.fail(kind + '|' + limitAddress(req));
  if (lock) audit(req, 'auth.throttled', { ok: false, msg: kind });
}

// A failure on a route anyone can call without a session (passkey sign-in and sign-up, pairing)
// is audited like any other, but only the first few per address and event a minute, and only so
// many from everybody together. The log keeps the newest AUDIT_MAX rows, so without this a few
// thousand junk requests (no Origin needed: these routes are CSRF-exempt) pushed every sign-in,
// admin action and deletion out of it in seconds. Nobody is refused anything here: what is
// dropped is a row that says the same thing as the ten before it.
const FAIL_AUDIT = createWindow({ max: 10, windowMs: 60000 });
const FAIL_AUDIT_ALL = createWindow({ max: 120, windowMs: 60000 });
setInterval(() => { FAIL_AUDIT.sweep(); FAIL_AUDIT_ALL.sweep(); }, 60000).unref();
function auditFail(req, ev, f) {
  if (FAIL_AUDIT.take(ev + '|' + limitAddress(req)) || FAIL_AUDIT_ALL.take(ev)) return;
  audit(req, ev, f);
}

/* ---------- scoped tokens (tokens.js) ---------- */
// API_TOKENS=off takes the routes away (404). MCP=on tells the app a /mcp endpoint is served next
// to it (the mcp container, docs/MCP_REMOTE.md), so Settings can show its address.
const API_TOKENS = !/^(0|false|no|off)$/i.test(process.env.API_TOKENS || '');
const MCP_ON = /^(1|true|yes|on)$/i.test(process.env.MCP || '');
// Per token: reads a minute and writes an hour. A client looping on a tool meets these long
// before the profile's devices notice it; a refused token is not counted against an address,
// since 256 random bits are nothing to guess, and the MCP container sends every client's request
// from one address (only the audit of failures is throttled, auditFail).
const TOKEN_READS = createWindow({ max: Math.max(1, +(process.env.TOKEN_READS_PER_MIN || 120) || 120), windowMs: 60000 });
const TOKEN_WRITES = createWindow({ max: Math.max(1, +(process.env.TOKEN_WRITES_PER_HOUR || 60) || 60), windowMs: 3600000 });
setInterval(() => { TOKEN_READS.sweep(); TOKEN_WRITES.sweep(); }, 60000).unref();
const tokenActor = row => ({ kind: 'token', id: row.id, name: row.name });
function logToken(uid, ev, row) {
  try { shareLog.append(uid, { ev, actor: { kind: 'self', id: uid, name: '' }, peer: tokenActor(row), msg: Object.entries(row.scopes || {}).filter(([, v]) => v !== 'off').map(([k, v]) => k + ':' + v).join(' ') }); }
  catch (e) { console.error('share log', e.message); }
}
// A look is noted once a day per token and category: the log folds them per day anyway, and a
// client reads before every tool call.
const tokenLooks = new Set();
function noteTokenRead(t) {
  const day = new Date().toISOString().slice(0, 10);
  for (const cat of readCategories(t.row.scopes)) {
    const k = `${t.row.id}|${cat}|${day}`;
    if (tokenLooks.has(k)) continue;
    if (tokenLooks.size > 20000) tokenLooks.clear();
    tokenLooks.add(k);
    try { shareLog.noteAccess(t.user.id, tokenActor(t.row), cat); } catch (e) { console.error('share log', e.message); }
  }
}
// The token a request carries, and its profile, or null after answering 401 (or 429). Only the
// token routes ask this: a token is never a session.
function tokenAuth(req, res) {
  const auth = req.headers.authorization || '';
  const tok = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const found = tok.startsWith(TOKEN_PREFIX) ? findToken(db, tok, uid => db.users.find(u => u.id === uid) || null) : null;
  // A row with a `kind` (a calendar feed address, a feature since removed) is never a token here.
  const row = found && !found.kind ? found : null;
  if (!row) {
    auditFail(req, 'auth.token.fail', { ok: false, msg: tok ? 'token-invalid' : 'no-token' });
    json(res, 401, { error: 'token not accepted', code: 'token-invalid' }, { 'WWW-Authenticate': 'Bearer error="invalid_token"' });
    return null;
  }
  const user = db.users.find(u => u.id === row.userId);
  // Every request spends the per-minute budget, a write too (its own hourly one comes on top,
  // once it would change something).
  const wait = TOKEN_READS.take(row.id);
  if (wait) { tooMany(res, wait); return null; }
  if (touchToken(row)) saveDb();
  return { row, user };
}

/* ---------- the owner's password (docs/WAVE2_DESIGN.md) ---------- */
// One profile per server, and its password is the one way in: a browser trades it for a session
// cookie, the phone app for a device token (sessions.js). Hashing and the policy live in
// password.js, the throttle above. The name is not asked at sign-in, since there is only one
// profile to sign in to; an older app that still sends one is not refused for it.
const hasPassword = u => !!(u && u.pw && typeof u.pw.h === 'string');
const acctKey = u => 'acct:' + u.id;
// The profile the server belongs to, whatever its flags say: the one with a password.
const theOwner = () => db.users.find(u => u.id === ownerId() && hasPassword(u)) || db.users.find(hasPassword) || null;
const publicUser = u => ({ id: u.id, name: u.name, admin: isAdmin(u), ...(isOwner(u) ? { owner: true } : {}) });
const POLICY_ERRORS = {
  'too-short': `the password needs at least ${MIN_LENGTH} characters`,
  'too-long': `the password can have at most ${MAX_LENGTH} characters`,
  'too-common': 'this password is too easy to guess'
};
const policyError = (res, problem) => json(res, 400, { error: POLICY_ERRORS[problem], code: problem });
const WRONG = { error: 'wrong password', code: 'bad-credentials' };

// Every session, device token, scoped token and assistant connection of the account ends: the
// rows go, and the version the scoped tokens and OAuth grants carry moves on.
function endEverySession(user, keepId = null) {
  revokeAllSessions(db, user.id, keepId);
  user.sv = (user.sv || 0) + 1;
  for (const r of revokeTokens(db, user.id)) logToken(user.id, 'token.end', r);
  // A lost device stops getting this account's reminders and rest alerts too.
  if (!keepId) db.subs = db.subs.filter(s => s.userId !== user.id);
  presence.delete(user.id);
}

// A new password ends every other session of the account. Always a new record, never an edit of
// the old one: a check still running against the old one tells the two apart by that.
function setPassword(user, h, keepId = null) {
  user.pw = { h, set: new Date().toISOString() };
  endEverySession(user, keepId);
}

// One password check against the account key `k`, counted as a failure for it and for the
// caller's address before it runs, so that checks sent side by side cannot all start under the
// same allowance (see the throttle above). Answers 429 itself and returns null when either is
// paused. The caller settles it once: failed() for a wrong password, ok() for a right one,
// void() when the answer says nothing against the password (the queue was full, or the password
// changed while it was being checked).
function passwordAttempt(req, res, k) {
  const addr = 'password|' + limitAddress(req);
  const wait = ACCOUNT_FAILS.retryAfter(k) || ADDR_FAILS.retryAfter(addr);
  if (wait) { tooMany(res, wait); return null; }
  const byName = ACCOUNT_FAILS.attempt(k);
  const byAddr = ADDR_FAILS.attempt(addr);
  const settle = () => { byName.undo(); byAddr.undo(); };
  return {
    async verify(pw, stored) {
      // Longer than any password that can be set: wrong, without hashing a megabyte to find out.
      try { return passwordLength(pw) <= MAX_LENGTH && await verifyPassword(pw, stored); }
      catch (e) { settle(); throw e; }
    },
    failed(user, msg, { ev = 'auth.password.fail', act } = {}) {
      audit(req, ev, user ? { ok: false, user, msg, act } : { ok: false, msg: 'no-owner', act });
      if (byName.lock) audit(req, 'auth.password.locked', user ? { ok: false, user } : { ok: false });
      if (byAddr.lock) audit(req, 'auth.throttled', { ok: false, msg: 'password' });
    },
    ok() { ACCOUNT_FAILS.clear(k); byAddr.undo(); },
    void: settle
  };
}

// What a sign-in or sign-up hands back: a cookie for a browser, or for the phone app (the
// /device routes) a device token in the body, named by the `label` it sends, and no cookie.
function signedIn(req, res, user, body, ev, wantsDevice) {
  const { token, row } = createSession(db, user, wantsDevice
    ? { kind: 'device', label: text(body.label) || 'Phone' }
    : { kind: 'browser', label: browserLabel(req), days: SESSION_DAYS });
  saveDb();
  audit(req, ev, { user, msg: row.kind });
  if (wantsDevice) return json(res, 200, { user: publicUser(user), token });
  json(res, 200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(token) });
}
// A first name for a browser session in the list, from its user agent. Product names only.
function browserLabel(req) {
  const s = String(req.headers['user-agent'] || '');
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iOS' : /CrOS/.test(s) ? 'ChromeOS'
    : /Macintosh|Mac OS X/.test(s) ? 'Mac' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : '';
  const browser = /Edg(e|A|iOS)?\//.test(s) ? 'Edge' : /Firefox\/|FxiOS/.test(s) ? 'Firefox'
    : /Chrome\/|CriOS/.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  return [browser, os].filter(Boolean).join(' · ');
}

async function login(req, res, device) {
  const body = await readBody(req);
  const pw = typeof body.password === 'string' ? body.password : '';
  if (!pw) return json(res, 400, { error: 'password required', code: 'missing' });
  const user = theOwner();
  const check = passwordAttempt(req, res, user ? acctKey(user) : 'acct:none');
  if (!check) return;
  const rec = user?.pw;
  // With no owner yet the check still runs (against nothing), so the answer takes as long.
  if (!(await check.verify(pw, rec?.h))) {
    check.failed(user, 'bad-password');
    return json(res, 401, WRONG);
  }
  // Right for the password read before the await, which a change may have replaced since: a
  // session made now would outlive the "signed out everywhere" that came with the new one.
  const still = () => theOwner() === user && user.pw === rec;
  if (!still()) { check.void(); return json(res, 401, WRONG); }
  if (user.disabled) {
    check.void();
    audit(req, 'auth.password.fail', { ok: false, user, msg: 'account-disabled' });
    return json(res, 403, { error: 'this account has been disabled', code: 'disabled' });
  }
  check.ok();
  // A hash made with older parameters is replaced now, while the password is at hand.
  if (needsRehash(rec.h)) {
    try {
      const h = await hashPassword(pw);
      if (still()) { rec.h = h; saveDb(); }
    } catch (e) { if (!(e instanceof BusyError)) throw e; }
    if (!still()) return json(res, 401, WRONG);
  }
  signedIn(req, res, user, body, 'auth.password.ok', device);
}

// The server's first start: the owner is made with a name and a password. Open only while the
// server has no profile (signupClosed), checked again after the hash.
async function register(req, res, device) {
  const body = await readBody(req);
  const name = text(body.name).trim().slice(0, 40);
  if (!name) return json(res, 400, { error: 'name required', code: 'missing' });
  if (signupClosed(req, res)) return;
  const problem = passwordProblem(body.password, name);
  if (problem) return policyError(res, problem);
  const h = await hashPassword(body.password);
  if (signupClosed(req, res)) return;
  const created = new Date().toISOString();
  const user = { id: crypto.randomBytes(12).toString('base64url'), name, created, pw: { h, set: created } };
  claimOwner(req, user);
  // No await from the check above to here: two sign-ups racing each other cannot both win.
  db.users.push(user);
  signedIn(req, res, user, body, 'auth.register.ok', device);
}

const passwordRoutes = {
  'POST /api/login/password': (req, res) => login(req, res, false),
  'POST /api/login/device': (req, res) => login(req, res, true),
  'POST /api/register/password': (req, res) => register(req, res, false),
  'POST /api/register/device': (req, res) => register(req, res, true),

  // What Settings shows about the password.
  'GET /api/account/password': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    json(res, 200, { set: hasPassword(user), setAt: user.pw?.set || null, name: user.name });
  },

  // A new password, with the current one as proof: a session alone may be a cookie someone walked
  // off with. Every other session and device token ends; this one carries on.
  'POST /api/account/password': async (req, res) => {
    const s = sessionOf(req);
    if (!s) return json(res, 401, { error: 'not signed in' });
    const { user } = s;
    const body = await readBody(req);
    const problem = passwordProblem(body.next, user.name);
    if (problem) return policyError(res, problem);
    const current = typeof body.current === 'string' ? body.current : '';
    if (!current) return json(res, 403, { error: 'enter your current password', code: 'current-required' });
    const check = passwordAttempt(req, res, acctKey(user));
    if (!check) return;
    const rec = user.pw;
    if (!(await check.verify(current, rec?.h))) {
      check.failed(user, 'bad-current', { ev: 'auth.proof.fail', act: 'password' });
      return json(res, 403, { error: 'your current password is not right', code: 'current-wrong' });
    }
    if (user.pw !== rec) { check.void(); return json(res, 403, { error: 'your current password is not right', code: 'current-wrong' }); }
    check.ok();
    const h = await hashPassword(body.next);
    // Everything above awaited: "sign out everywhere" may have ended this session meanwhile.
    if (sessionOf(req)?.row !== s.row) return json(res, 401, { error: 'not signed in' });
    setPassword(user, h, s.row.id);
    saveDb();
    audit(req, 'auth.password.change', { user });
    json(res, 200, { ok: true });
  }
};

/* ---------- lockout: a new password from the server itself (recover.js) ---------- */
// The owner who forgot the password runs recover.js where the server runs; it asks for a new
// password and hands it over the admin socket (admin-socket.js). Being able to run a command in
// the container is the proof. Every session ends, as with any new password.
async function resetPassword(req, user, pw) {
  const problem = passwordProblem(pw, user.name);
  if (problem) return { error: POLICY_ERRORS[problem], code: problem };
  const h = await hashPassword(pw);
  setPassword(user, h);
  ACCOUNT_FAILS.clear(acctKey(user));
  saveDb();
  audit(req, 'server.password.reset', { user, msg: 'recover.js' });
  return { ok: true };
}

/* ---------- photos & videos of custom exercises (api/media.js) ---------- */
// One photo, GIF or short video per custom exercise, stored per profile and named by its sha256.
// The state only ever carries a small ref; the bytes arrive and leave through the routes below.
// MEDIA_UPLOADS=0 takes the routes and the /api/config block away, but the store is created
// either way: an admin deleting a profile must still remove files uploaded while it was on.
const MEDIA_LIMITS = mediaLimits(process.env);
const MEDIA_ON = MEDIA_LIMITS.enabled;
const MEDIA = createMediaStore({ dir: path.join(DATA, 'uploads'), limits: MEDIA_LIMITS, readState });
// Leftovers of uploads the previous process was receiving when it stopped.
try { MEDIA.cleanTmp(); } catch (e) { console.error('media: boot cleanup failed', e.message); }
// Per profile, not per address: every upload is signed in, and behind a proxy one address can be
// a whole household. The hourly budget is generous (an import of a backup re-uploads everything
// at once); the two-in-flight cap in media.js is what keeps one phone from holding many sockets.
const MEDIA_BURST = createWindow({ max: MEDIA_LIMITS.uploadsPerHour, windowMs: 3600000 });
// Deleting everything unreferenced is what "Reset everything" does; ten an hour is plenty.
const MEDIA_SWEEPS = createWindow({ max: 10, windowMs: 3600000 });
// Uid -> until when its throttle has already been recorded, so a client hammering a closed
// window writes one audit line per window, not one per request.
const mediaThrottleNoted = new Map();
setInterval(() => {
  MEDIA_BURST.sweep(); MEDIA_SWEEPS.sweep();
  for (const [k, until] of mediaThrottleNoted) if (until < Date.now()) mediaThrottleNoted.delete(k);
}, 600000).unref();
// Every one of these makes the server send pushes, one per subscription of the account. A
// person taps "send test" a few times and starts a rest after each set; a loop does neither.
const PUSH_TESTS = createWindow({ max: 10, windowMs: 600000 });
const REST_TIMER_SETS = createWindow({ max: 60, windowMs: 60000 });
setInterval(() => { PUSH_TESTS.sweep(); REST_TIMER_SETS.sweep(); }, 600000).unref();
function pushThrottled(res, win, user) {
  const wait = win.take(user.id);
  if (!wait) return false;
  json(res, 429, { error: 'too many requests, try again later', code: 'locked', retryAfter: wait }, { 'Retry-After': String(wait) });
  return true;
}
function mediaThrottle(req, user, win) {
  const wait = win.take(user.id);
  if (!wait) return;
  if ((mediaThrottleNoted.get(user.id) || 0) < Date.now()) {
    mediaThrottleNoted.set(user.id, Date.now() + wait * 1000);
    audit(req, 'media.throttled', { ok: false, user, msg: win === MEDIA_SWEEPS ? 'sweep' : 'upload' });
  }
  throw new MediaError(429, 'locked', { retryAfter: wait }, { 'Retry-After': String(wait) });
}
// Removes files that no profile's readable state has referenced for MEDIA_GC_GRACE_DAYS. Only
// profiles in db.json are swept, and only when their state parses (see media.js for why a
// missing anything never means "delete"). First pass a few minutes after boot, so an instance
// that is redeployed more often than hourly still gets one.
function mediaSweepAll() {
  try {
    const r = MEDIA.sweepAll({ uids: db.users.map(u => u.id) });
    if (r.removed || r.tmp) console.log(`media: swept ${r.removed} unreferenced file(s), ${(r.freedBytes / 1048576).toFixed(1)} MB, ${r.tmp} stale upload(s)`);
  } catch (e) { console.error('media: sweep failed', e); }
}
if (MEDIA_ON) {
  setInterval(mediaSweepAll, 3600000).unref();
  setTimeout(mediaSweepAll, 5 * 60000).unref();
}

// A stored file, streamed. The headers are the point: the bytes were chosen by a user, so the
// answer must never be something a browser would run. The Content-Type comes from the sniffed
// extension (never text/* or SVG), nosniff stops a browser second-guessing it, the sandbox CSP
// neuters it even if opened as a page, CORP keeps other sites from embedding it, and no-store
// keeps a copy out of the HTTP cache — the app's own media store is the only client cache, and
// an HTTP-cache copy would outlive the sign-out purge. No Range and no ETag: nothing asks.
async function sendMediaFile(res, f, hash) {
  let fd;
  try { fd = fs.openSync(f.path, 'r'); }
  catch { throw new MediaError(404, 'media-missing'); }   // swept between the lookup and here
  const size = fs.fstatSync(fd).size;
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
  });
  try { await pipeline(fs.createReadStream(null, { fd }), res); }
  catch { res.destroy(); }   // the client went away mid-download; nothing left to answer
}

// GHSA-699c-6p5r-q574: a device sends the account it means a media request for. A sync started
// under A that is still sending after this browser signed in as B (another tab) must not land in
// B's folder. Without the header (an older app) the session alone decides, as before.
const ACCOUNT_HEADER = 'x-opengym-account';
const wrongAccount = (req, user) => {
  const want = req.headers[ACCOUNT_HEADER];
  return typeof want === 'string' && want !== '' && want !== String(user.id);
};
const ACCOUNT_MISMATCH = { error: 'signed in as another account now', code: 'account-mismatch' };

const mediaRoutes = {
  // The raw bytes of one file, named by the sha256 the client computed. media.js checks the
  // hash, the magic bytes, the caps, the quota and the free disk; this route only adds the
  // session and the hourly budget.
  'PUT /api/media/{hash}': async (req, res) => {
    const user = readSession(req);
    if (!user) { MEDIA.discard(req); return json(res, 401, { error: 'not signed in' }); }
    if (wrongAccount(req, user)) { MEDIA.discard(req); return json(res, 409, ACCOUNT_MISMATCH); }
    try { mediaThrottle(req, user, MEDIA_BURST); } catch (e) { MEDIA.discard(req); throw e; }
    req.allowSlowBody?.();   // a signed-in upload within its budget may take the half hour
    const r = await MEDIA.receive(user.id, req.mediaHash, req);
    json(res, r.status, r.body);
  },
  'GET /api/media/{hash}': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    // Only ever the caller's own folder: another profile's file is exactly as missing as one
    // that was never uploaded.
    const f = MEDIA.file(user.id, req.mediaHash);
    if (!f) throw new MediaError(404, 'media-missing');
    await sendMediaFile(res, f, req.mediaHash);
  },
  // Which of these the server does not have, so a device uploads only those. Answered from the
  // in-memory list of the caller's own folder.
  'POST /api/media/missing': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    if (wrongAccount(req, user)) return json(res, 409, ACCOUNT_MISMATCH);
    const hashes = body.hashes;
    if (!Array.isArray(hashes) || hashes.length > 1000 || !hashes.every(h => typeof h === 'string' && HASH_RE.test(h))) {
      throw new MediaError(400, 'bad-request', { error: 'hashes must be a list of at most 1000 lowercase sha256 hex strings' });
    }
    json(res, 200, MEDIA.missing(user.id, hashes));
  },
  // "Reset everything": every file the caller's current state does not reference goes now,
  // without the grace. A state that cannot be read removes nothing.
  'POST /api/media/sweep': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    await readBody(req);
    mediaThrottle(req, user, MEDIA_SWEEPS);
    const r = MEDIA.sweep(user.id, { graceMs: 0 });
    audit(req, 'media.sweep', { user, msg: `${r.removed} file(s), ${(r.freedBytes / 1048576).toFixed(1)} MB${r.skipped ? ', state unreadable' : ''}` });
    json(res, 200, { removed: r.removed, freedBytes: r.freedBytes, usage: MEDIA.usage(user.id) });
  }
};

/* ---------- routes ---------- */
// A health check that only proves the port answers is the one that lies on the day it matters:
// a full disk, or a bind mount that came back read-only, leaves every write path in here broken
// — no sync, no sign-in, no audit line — while the process sits there perfectly alive and the
// container stays "healthy". So the check writes: one empty file under DATA, removed again.
// Cheap next to what it proves, and it is the same directory every real write goes to.
// One probe per window, not one per request: this route is unauthenticated, so a create and an
// unlink on every call is a disk write anyone who can reach the port may ask for as fast as they
// like. The container polls every five minutes (api/Dockerfile), so a five-second window is free
// to the check that matters and caps a flood at one probe per five seconds. The cost is that a
// poll can be up to five seconds stale — a mount that went read-only a second ago still reads
// healthy, and the poll after that does not.
const DATA_PROBE_MS = 5000;
let dataProbe = { at: 0, ok: false };
function dataWritable() {
  const now = Date.now();
  if (dataProbe.at && now - dataProbe.at < DATA_PROBE_MS) return dataProbe.ok;
  const probe = path.join(DATA, '.health-' + process.pid);
  let ok;
  try {
    fs.writeFileSync(probe, '');
    ok = true;
  } catch (e) {
    console.error('health: cannot write to', DATA + ':', e.message);
    ok = false;
  } finally {
    try { fs.unlinkSync(probe); } catch { /* never got created */ }
  }
  dataProbe = { at: now, ok };
  return ok;
}

/* ---------- the MCP connector's OAuth (oauth.js) ---------- */
const APP_BASE = String(process.env.BASE_PATH || '').replace(/\/+$/, '');
const OAUTH_ORIGIN = ORIGIN.replace(/\/+$/, '') + APP_BASE;
// The address people paste into Claude or ChatGPT; a `resource` parameter has to name it.
const MCP_RESOURCE = OAUTH_ORIGIN + '/mcp';
const oauthPending = new Map();
const oauthCodes = new Map();
// A form body, the way RFC 6749 sends the token request (JSON taken too), at most 16 KB.
function readForm(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', d => { size += d.length; if (size > 16384) { reject(new HttpError(413, 'body too large')); req.destroy(); return; } chunks.push(d); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (/json/i.test(req.headers['content-type'] || '')) { try { const o = JSON.parse(raw || '{}'); return resolve(new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)]))); } catch { return resolve(new URLSearchParams()); } }
      resolve(new URLSearchParams(raw));
    });
    req.on('error', reject);
  });
}
const redirectTo = (res, location) => { res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' }); res.end(); };
const oauthJson = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache' }); res.end(JSON.stringify(body)); };
const userById = uid => db.users.find(u => u.id === uid) || null;
// A client metadata document (CIMD) comes from the public internet only (net-guard.js outboundLookup),
// so a client_id pointing into the server's own network is never fetched.
const CIMD_LOOKUP = outboundLookup();
// Registering a client and starting a sign-in need no session: a budget per address, so nobody
// can rewrite db.json in a loop, push a real person's waiting sign-in out of the 1000 kept, or
// have the server fetch one client metadata document after another.
const OAUTH_ANON = createWindow({ max: Math.max(1, +(process.env.OAUTH_ANON_PER_MIN || 30) || 30), windowMs: 60000 });
setInterval(() => OAUTH_ANON.sweep(), 60000).unref();
const oauthBudget = (req, res) => {
  const wait = OAUTH_ANON.take(limitAddress(req));
  if (wait) tooMany(res, wait);
  return !wait;
};
/* Discovery under BASE_PATH (RFC 8414 / 9728 path insertion): /.well-known/<doc>/gym and
   /.well-known/oauth-protected-resource/gym/mcp are the same documents as at the root. The web
   container strips the prefix from /gym/.well-known/... itself. */
function wellKnownPath(p) {
  if (!APP_BASE || !p.startsWith('/.well-known/')) return p;
  for (const doc of ['oauth-authorization-server', 'openid-configuration', 'oauth-protected-resource']) {
    const at = '/.well-known/' + doc + APP_BASE;
    if (p === at) return '/.well-known/' + doc;
    if (p === at + '/mcp') return '/.well-known/' + doc + '/mcp';
  }
  return p;
}
function oauthRoutes() {
  const meta = (req, res) => json(res, 200, oauth.authServerMetadata(OAUTH_ORIGIN));
  const resource = (req, res) => json(res, 200, oauth.protectedResourceMetadata(OAUTH_ORIGIN));
  return {
    'GET /.well-known/oauth-authorization-server': meta,
    // The OpenID name for the same document: the MCP spec's clients try it after RFC 8414, and
    // under BASE_PATH it is the one address they look for below the prefix.
    'GET /.well-known/openid-configuration': meta,
    'GET /.well-known/oauth-protected-resource': resource,
    'GET /.well-known/oauth-protected-resource/mcp': resource,
    'POST /api/oauth/register': async (req, res) => {
      if (!oauthBudget(req, res)) return;
      const body = await readBody(req).catch(() => ({}));
      const r = oauth.registerClient(db, body);
      if (r.status === 201) saveDb();
      json(res, r.status, r.body);
    },
    // The assistant sends the browser here; it goes on to the app's consent page (views/Connect.jsx).
    'GET /api/oauth/authorize': async (req, res) => {
      if (!oauthBudget(req, res)) return;
      const q = new URL(req.url, 'http://x').searchParams;
      const opts = { issuer: OAUTH_ORIGIN, resource: MCP_RESOURCE };
      if (oauth.isCimdId(q.get('client_id'))) {
        const c = await oauth.resolveCimd(q.get('client_id'), { lookup: CIMD_LOOKUP });
        if (!c.ok) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end('ForkLift could not start this sign-in: ' + c.error); }
        opts.client = c.client;
      }
      const r = oauth.startAuthorize(db, q, oauthPending, Date.now(), opts);
      if (r.ok) return redirectTo(res, `${OAUTH_ORIGIN}/#/connect/${r.request.id}`);
      if (r.redirect) return redirectTo(res, r.redirect);
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('ForkLift could not start this sign-in: ' + r.error);
    },
    'GET /api/oauth/request': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const d = oauth.describeRequest(oauthPending, new URL(req.url, 'http://x').searchParams.get('id') || '');
      if (!d) return json(res, 404, { error: 'this sign-in has expired; start it again from the assistant', code: 'expired' });
      json(res, 200, d);
    },
    'POST /api/oauth/approve': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const body = await readBody(req);
      let made = null;
      try {
        const r = oauth.approve(oauthPending, oauthCodes, text(body.id), { scopes: body.scopes, days: body.days }, (name, scopes, days) => {
          // At the token limit an earlier connection of an assistant makes room, the one used least
          // recently: reconnecting Claude ten times must not end at a screen that cannot say yes.
          made = createToken(db, user, { name, scopes, days, evict: row => !!row.connector });
          return { value: made.token, scopes: made.row.scopes, expiresIn: made.row.exp ? Math.round((made.row.exp - Date.now()) / 1000) : null, row: made.row };
        });
        if (!r.ok) return json(res, r.status, { error: r.error, code: 'expired' });
        saveDb();
        audit(req, 'auth.token.create', { user, msg: made.row.name });
        logToken(user.id, 'token.create', made.row);
        json(res, 200, { redirect: r.redirect });
      } catch (e) { if (e instanceof ScopeError) return json(res, e.status, { error: e.message, code: e.code }); throw e; }
    },
    'POST /api/oauth/deny': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const body = await readBody(req);
      const r = oauth.deny(oauthPending, text(body.id));
      if (!r.ok) return json(res, r.status, { error: r.error, code: 'expired' });
      json(res, 200, { redirect: r.redirect });
    },
    'POST /api/oauth/token': async (req, res) => {
      const form = await readForm(req);
      if (!form.get('client_id')) { const id = oauth.basicClientId(req.headers.authorization); if (id) form.set('client_id', id); }
      if (form.get('grant_type') === 'refresh_token') {
        const r = oauth.refresh(db, form, userById);
        if (r.changed) saveDb();
        return oauthJson(res, r.status, r.body);
      }
      const r = oauth.exchange(oauthCodes, form, db);
      if (r.status === 200) saveDb();
      oauthJson(res, r.status, r.body);
    },
    // RFC 7009. Always 200, known token or not, so it says nothing about which ones exist.
    'POST /api/oauth/revoke': async (req, res) => {
      const form = await readForm(req);
      const row = oauth.revocable(db, form.get('token') || '', v => findToken(db, v, userById));
      if (row) {
        for (const r of revokeTokens(db, row.userId, row.id)) logToken(row.userId, 'token.end', r);
        saveDb();
      }
      res.writeHead(200, { 'Cache-Control': 'no-store' }); res.end();
    }
  };
}

const routes = {
  // 503 rather than a flag in a 200: the container healthcheck is `wget --spider`, which reads
  // the status and nothing else, and an instance that cannot write its data directory is exactly
  // what "unhealthy" is for. The 200 keeps the shape it had, plus the flag it is now asserting.
  'GET /api/health': async (req, res) => {
    if (!dataWritable()) return json(res, 503, { ok: false, writable: false });
    json(res, 200, { ok: true, users: db.users.length, writable: true });
  },

  // Public config the login screen needs before anyone is signed in.
  'GET /api/config': async (req, res) => {
    json(res, 200, {
      // One profile per server: sign-up is open only until it exists.
      signup_open: db.users.length === 0,
      // Whether this request came with a session GET /api/me would accept (the same check). The
      // cookie is HttpOnly, so the app cannot look for itself: a signed-out start asked
      // /api/me only to be told 401, which browsers print in the console as an error. With a
      // `false` here the app does not ask. /api/me itself answers 401 as it always did: paired
      // phones, older apps and scripts read that status.
      signed_in: !!readSession(req),
      // Only when on, so an instance without passwords answers exactly as it did before (#118).
      // Scoped tokens (Settings → API tokens), and whether /mcp is served beside the app: for a
      // signed-in profile only, which is who can make one, so a stranger's answer stays as it was.
      // PUT /api/data takes a gzipped body (readBody, #1489). For a session only, which is who
      // pushes; an older server leaves it out and the app sends the body plain, as it always did.
      ...(readSession(req) ? { gzip_body: true } : {}),
      ...(API_TOKENS && readSession(req) ? { api_tokens: true, ...(MCP_ON ? { mcp: true } : {}) } : {}),
      // Per-record sync (GET/POST /api/gym/sync) is on: the app syncs records, not the document.
      ...(recordStore() && isOwner(readSession(req)) ? { records: true } : {}),
      // Public: the sign-in screen is the first thing that reads it.
      ...(DEFAULT_LANG ? { default_lang: DEFAULT_LANG } : {}),
      // Public like the two flags above: the caps are not a secret, and the absence of the
      // block is how the app knows this server does not take photos and videos at all.
      ...(MEDIA_ON ? { media: mediaConfig(MEDIA_LIMITS) } : {}),
    });
  },
  'GET /api/me': async (req, res) => {
    const s = sessionOf(req);
    if (!s) return json(res, 401, { error: 'not signed in' });
    json(res, 200, { user: publicUser(s.user) });
  },

  // Ends this session: its row goes, so the token stops working wherever a copy of it is.
  'POST /api/logout': async (req, res) => {
    const s = sessionOf(req);
    if (s) {
      revokeSession(db, s.user.id, s.row.id);
      saveDb();
      audit(req, 'auth.logout', { user: s.user, msg: s.row.kind });
    }
    json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
  },

  // "Sign out everywhere": every session and device token of the owner goes, this one included,
  // and so does every scoped token and assistant connection (their `sv` stops matching). The
  // password is untouched: signing back in works at once.
  'POST /api/logout/all': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    endEverySession(user);
    saveDb();
    audit(req, 'auth.logout.all', { user });
    json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
  },

  // Settings → Devices: every browser and phone signed in, and taking one away.
  'GET /api/sessions': async (req, res) => {
    const s = sessionOf(req);
    if (!s) return json(res, 401, { error: 'not signed in' });
    json(res, 200, { sessions: listSessions(db, s.user.id, s.row.id) });
  },
  'POST /api/sessions/revoke': async (req, res) => {
    const s = sessionOf(req);
    if (!s) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    const id = text(body.id);
    if (!id) return json(res, 400, { error: 'id required' });
    if (!revokeSession(db, s.user.id, id)) return json(res, 404, { error: 'no such session' });
    saveDb();
    audit(req, 'auth.session.revoke', { user: s.user, msg: id });
    json(res, 200, { ok: true });
  },

  /* ---------- scoped tokens (tokens.js, docs/API_TOKENS.md) ---------- */
  // Made and revoked by the profile itself, in Settings, with a session. The token is shown once.
  // A token never reaches these three: they are session routes, and readSession() does not know
  // a token.
  ...(API_TOKENS ? {
    'GET /api/tokens': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      json(res, 200, { tokens: listTokens(db, user), categories: TOKEN_CATEGORIES, days: TOKEN_DAYS, defaultDays: DEFAULT_DAYS, mcp: MCP_ON });
    },
    'POST /api/tokens': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const body = await readBody(req);
      let made;
      try { made = createToken(db, user, { name: text(body.name), scopes: body.scopes, days: body.days }); }
      catch (e) { if (e instanceof ScopeError) return json(res, e.status, { error: e.message, code: e.code }); throw e; }
      saveDb();
      audit(req, 'auth.token.create', { user, msg: made.row.name });
      logToken(user.id, 'token.create', made.row);
      json(res, 200, { token: made.token, tokens: listTokens(db, user), id: made.row.id });
    },
    'POST /api/tokens/revoke': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const body = await readBody(req);
      const gone = revokeTokens(db, user.id, text(body.id) || null);
      if (gone.length) {
        saveDb();
        audit(req, 'auth.token.revoke', { user, msg: gone.length === 1 ? gone[0].name : `${gone.length} tokens` });
        for (const r of gone) logToken(user.id, 'token.end', r);
      }
      json(res, 200, { ok: true, revoked: gone.length, tokens: listTokens(db, user) });
    },

    // MCP connector sign-in for Claude, ChatGPT and other assistants (oauth.js): only with the mcp
    // container on. What it hands out is an ordinary scoped token, made on the consent screen.
    ...(MCP_ON ? oauthRoutes() : {}),

    // The token's side. Whose profile, and what it may do.
    'GET /api/token/me': async (req, res) => {
      const t = tokenAuth(req, res); if (!t) return;
      json(res, 200, { user: { id: t.user.id, name: t.user.name || '' }, token: { id: t.row.id, name: t.row.name, scopes: { ...t.row.scopes }, exp: t.row.exp || null } });
    },
    // The part of the document the token may read (tokens.js scopedState), with the revision to
    // write back over.
    'GET /api/token/data': async (req, res) => {
      const t = tokenAuth(req, res); if (!t) return;
      const state = readStateStrict(t.user.id);
      if (state === UNREADABLE) { console.error('state file unreadable for', t.user.id); return json(res, 503, { error: 'state unreadable' }); }
      noteTokenRead(t);
      json(res, 200, { state: state ? scopedState(state, t.row.scopes) : null, rev: state?._rev || 0, ...(state?._wid ? { wid: state._wid } : {}) });
    },
    'GET /api/token/data/rev': async (req, res) => {
      const t = tokenAuth(req, res); if (!t) return;
      const doc = readStateCached(t.user.id);
      json(res, 200, { rev: doc?._rev || 0, ...(doc?._wid ? { wid: doc._wid } : {}) });
    },
    // A write: the keys the token may change, over the exact revision it read (no blind writes,
    // a 409 carries the current scoped document). Everything else in the profile stays as stored,
    // and the write is stamped like any other writer's that does not stamp (sync-stamps.js).
    'PUT /api/token/data': async (req, res) => {
      const t = tokenAuth(req, res); if (!t) return;
      const body = await readBody(req);
      if (!body.state || typeof body.state !== 'object' || Array.isArray(body.state)) return json(res, 400, { error: 'state required' });
      if (!Number.isInteger(body.baseRev)) return json(res, 400, { error: 'baseRev required: write over the revision you read', code: 'base-rev' });
      const cur = readStateStrict(t.user.id);
      if (cur === UNREADABLE) { console.error('state file unreadable for', t.user.id); return json(res, 503, { error: 'state unreadable' }); }
      if (!cur) return json(res, 409, { error: 'this profile has not synced from a device yet', code: 'not-synced' });
      const curRev = cur._rev || 0;
      if (body.baseRev !== curRev || (typeof body.baseWid === 'string' && cur._wid && body.baseWid !== cur._wid)) {
        return json(res, 409, { error: 'conflict', rev: curRev, state: scopedState(cur, t.row.scopes), ...(cur._wid ? { wid: cur._wid } : {}) });
      }
      let merged;
      try { merged = mergeScoped(cur, body.state, t.row.scopes); }
      catch (e) {
        if (e instanceof ScopeError) { auditFail(req, 'token.denied', { ok: false, user: t.user, msg: t.row.name }); return json(res, e.status, { error: e.message, code: e.code }); }
        throw e;
      }
      if (!merged.touched.length) return json(res, 200, { ok: true, unchanged: true, rev: curRev, ...(cur._wid ? { wid: cur._wid } : {}) });
      const next = merged.next;
      const list = v => v == null || Array.isArray(v);
      if (!list(next.workouts) || !list(next.routines)) return json(res, 400, { error: 'invalid state' });
      for (const k of ['workouts', 'routines']) if (Array.isArray(next[k])) next[k] = records(next[k]);
      const wait = TOKEN_WRITES.take(t.row.id);
      if (wait) return tooMany(res, wait);
      const done = commitState(t.user.id, cur, next, { overRead: true, stamped: false });
      if (done.status === 200) {
        audit(req, 'token.write', { user: t.user, msg: `${t.row.name}: ${merged.touched.join(', ')}` });
        for (const cat of merged.touched) {
          try { shareLog.append(t.user.id, { ev: 'token.write', actor: tokenActor(t.row), cat }); } catch (e) { console.error('share log', e.message); }
        }
      }
      json(res, done.status, done.body);
    },
  } : {}),

  // One owner, one password: sign-in, sign-up while the server has no owner, the password
  // change and the sessions list (docs/WAVE2_DESIGN.md).
  ...passwordRoutes,

  // `rev` is the server's own count of writes to this profile (also stored inside the document as
  // `_rev`, so every other reader of the file — reminder tick, admin, Coach, MCP — is unaffected).
  // A client pushes it back as `baseRev`, and a write over a document it never saw is refused.
  // `_unstamped` is the server's note of what it stamped for an older app's last push
  // (sync-stamps.js ownRecord), `_prior` what each field held before (notePrior): read back only
  // by the next PUT, never sent to a client.
  'GET /api/data': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const state = readStateStrict(user.id);
    if (state === UNREADABLE) { console.error('state file unreadable for', user.id); return json(res, 503, { error: 'state unreadable' }); }
    notePull(user);
    json(res, 200, { state: forClient(state), rev: state?._rev || 0 });
  },
  // Just the revision: the client asks this every half minute while it is open and on every
  // return to the foreground, and fetches the document only when the number moved — a signed-in
  // device is meant to show what the server has, and this is what keeps that cheap.
  // Cheap means the stat cache the reminder tick already uses: parsing a megabytes-long document
  // to read one number off it cost 31 ms per poll on a 2.4 MB state, all of it on the event loop.
  // Every write goes through atomicWrite's rename, so the cache can never hand out a stale rev.
  'GET /api/data/rev': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const doc = readStateCached(user.id);
    json(res, 200, { rev: doc?._rev || 0, ...(doc?._wid ? { wid: doc._wid } : {}) });
  },

  // The phone app's background check before a missed-day nudge or a workout-day reminder it
  // scheduled on itself (frontend lib/nudge-check.js, the native NudgeCheck plugin): whether the
  // day was trained or excused somewhere else since the phone last synced. A few bytes instead of
  // the whole document, which can be megabytes, because iOS gives a background refresh some
  // seconds and the phone pays for every byte of it: `done` (a workout dated that day, or a day
  // note), `nudge` (whether the server's copy of the nudge rule, api/nudge.js, would still nudge
  // that day; a plan changed on another device moves it too) and the revision. Nothing of the
  // workouts themselves.
  'GET /api/nudge-check': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const date = new URL(req.url, 'http://x').searchParams.get('date') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z'))) {
      return json(res, 400, { error: 'date must be YYYY-MM-DD', code: 'date-invalid' });
    }
    const doc = readStateCached(user.id) || {};
    const workouts = Array.isArray(doc.workouts) ? doc.workouts : [];
    const done = workouts.some(w => w && w.d === date) || excusedOn(doc, date);
    let nudge = false;
    try { nudge = !done && !!nudgeFor(doc, date); } catch { nudge = true; }   // unreadable: keep what the phone planned
    json(res, 200, { date, done, nudge, rev: doc._rev || 0 });
  },

  'PUT /api/data': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req, { gzip: true });
    // The upload awaited: the account may have been deleted meanwhile (removeAccount), and a write
    // now would put its whole history back on disk with no profile left to remove it.
    if (readSession(req) !== user) return json(res, 401, { error: 'not signed in' });
    if (!body.state || typeof body.state !== 'object') return json(res, 400, { error: 'state required' });
    // An object with nothing of the profile in it empties the document with the counter left
    // intact: what lands on disk is `{"_rev":n+1}`, every routine, workout and weigh-in gone, and
    // the next poll reports a revision the client accepts as its own. `_rev` and `_ts` do not
    // count towards "something of the profile" — both are bookkeeping this route writes or echoes
    // itself, so `{}` and `{"_rev":5}` are the same push and get the same refusal. Nothing
    // shipped sends either: the web and mobile clients push a state built on DEF
    // (frontend/src/store/useStore.js), which always carries its keys. An array is a document
    // loss of its own and is left to the `invalid state` check below, which already refuses it.
    if (!Array.isArray(body.state) && !Object.keys(body.state).some(k => k !== '_rev' && k !== '_ts')) {
      return json(res, 400, { error: 'state required' });
    }
    // The reminder tick and the admin routes iterate these two on the server's side, so a truthy
    // non-array would throw there on every pass for as long as it sat on disk. Absent or null is
    // fine — every client fills its own defaults. An array is `typeof 'object'` but no document:
    // `_rev` set on it is dropped by JSON.stringify, so the file would read back as rev 0 while
    // the response claimed the next revision.
    const list = v => v == null || Array.isArray(v);
    if (Array.isArray(body.state) || !list(body.state.workouts) || !list(body.state.routines)) return json(res, 400, { error: 'invalid state' });
    // The same readers walk every entry (`w.d`, `w.name`). They skip what is not an entry now
    // (`records` above), but nothing should be storing one. Dropped, not refused:
    // such an entry carries nothing worth keeping, whereas a 400 would strand a client whose own
    // copy is already malformed — it keeps re-sending the same document and never syncs again.
    for (const k of ['workouts', 'routines']) if (Array.isArray(body.state[k])) body.state[k] = records(body.state[k]);
    // Conditional write: a `baseRev` that is not the current revision means this client last
    // read an older document — another device has written since — and the copy it is about to
    // push would silently drop that write. The current document travels back with the 409, so
    // the client can merge and try again without a second request. No `baseRev` (a client from
    // before revisions, or a deliberate replace such as a backup import) overwrites, as before.
    // readState and atomicWrite are synchronous with nothing awaited between them, so the
    // compare-and-write is atomic for this process.
    const cur = readStateStrict(user.id);
    if (cur === UNREADABLE) { console.error('state file unreadable for', user.id); return json(res, 503, { error: 'state unreadable' }); }
    const curRev = cur?._rev || 0;
    // `_rev` is a counter, so after the data directory went back in time (a restored backup, a
    // write lost to a power cut) the same number names a different document. Every write also gets
    // a write id (`_wid`) and keeps its ancestors' (`_wids`): a client quoting the id it last saw
    // (`baseWid`) is refused when the stored document is not that one, whatever the numbers say,
    // and a client reading a document can tell whether it descends from its own (useStore pullState).
    if ((body.baseRev != null && body.baseRev !== curRev) ||
        (body.baseRev != null && typeof body.baseWid === 'string' && cur?._wid && body.baseWid !== cur._wid)) {
      return json(res, 409, { error: 'conflict', rev: curRev, state: forClient(cur) });
    }
    const done = commitState(user.id, cur, body.state, { overRead: body.baseRev != null && body.baseRev === curRev, stamped: body.stamped === true });
    json(res, done.status, done.body);
  },

  // Per-record sync (docs/WAVE3.md): the owner's records in Postgres, one at a time. `since` is
  // the cursor a device last got; the answer is every record written after it, oldest first, in
  // pages (`more`). A device writes with changes, each made on the version it last saw; a change
  // that lost to a later edit comes back `kept`, with the record as the server has it.
  'GET /api/gym/sync': async (req, res) => {
    const r = await syncGate(req, res);
    if (!r) return;
    const q = new URL(req.url, 'http://x').searchParams;
    const since = Number(q.get('since') || 0);
    const limit = Number(q.get('limit') || 1000);
    if (!Number.isSafeInteger(since) || since < 0) return json(res, 400, { error: 'since must be a whole number', code: 'since-invalid' });
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) return json(res, 400, { error: 'limit must be 1 to 5000', code: 'limit-invalid' });
    json(res, 200, await r.mod.changesSince(r.db, since, limit));
  },
  'POST /api/gym/sync': async (req, res) => {
    const r = await syncGate(req, res);
    if (!r) return;
    const body = await readBody(req, { gzip: true });
    const changes = body?.changes;
    if (!Array.isArray(changes) || changes.length > 500) return json(res, 400, { error: 'changes must be a list of at most 500', code: 'changes-invalid' });
    const results = await r.mod.applyChanges(r.db, changes);
    json(res, 200, { results, cursor: await r.mod.currentCursor(r.db) });
    if (results.some(x => x.status === 'ok')) mirrorToDocument(r.user.id);
  },

  // Nutrition's route handlers, for the owner (nutrition.js): one key per method, so the origin
  // check and the error handling below are the same as for every other route.
  'GET /api/nutrition/v1/{path}': nutritionRoute,
  'POST /api/nutrition/v1/{path}': nutritionRoute,
  'PUT /api/nutrition/v1/{path}': nutritionRoute,
  'PATCH /api/nutrition/v1/{path}': nutritionRoute,
  'DELETE /api/nutrition/v1/{path}': nutritionRoute,

  'GET /api/push/public-key': async (req, res) => json(res, 200, { key: vapid.publicKey }),

  'POST /api/push/subscribe': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    const sub = body.subscription;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return json(res, 400, { error: 'invalid subscription' });
    const bad = pushEndpointError(sub.endpoint) || pushKeyError(sub.keys.p256dh) || pushKeyError(sub.keys.auth);
    if (bad) return json(res, 400, { error: bad });
    // Only the two keys the push protocol needs are kept: `sub` is caller-supplied and would
    // otherwise put arbitrary fields into db.json, which every admin route reads back out.
    const keys = { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) };
    const deviceId = deviceIdOf(body.deviceId);
    // An upsert: the client re-sends its subscription on every boot (lib/push.js) so a row this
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
    const keyDigest = k => crypto.createHash('sha256').update(`${k?.p256dh}\n${k?.auth}`).digest();
    const sameKeys = k => crypto.timingSafeEqual(keyDigest(k), keyDigest(keys));
    if (db.subs.some(s => s.endpoint === sub.endpoint && s.userId !== user.id && !sameKeys(s.keys))) {
      return json(res, 409, { error: 'this subscription belongs to another account' });
    }
    const prev = db.subs.find(s => s.endpoint === sub.endpoint);
    // No usable id in the request (none, or not a short token) leaves the id the row already
    // has: the request is a re-send, not a request to forget which device the row is.
    const storedDevice = deviceId || prev?.deviceId;
    db.subs = db.subs.filter(s => s.endpoint !== sub.endpoint);
    // A browser holds one subscription per device, so this cap is far above real use. Without
    // it a single account could pile up endpoints without limit — every one of them a target
    // sendPush() would then contact, and a whole rewrite of db.json per addition.
    const mine = db.subs.filter(s => s.userId === user.id);
    if (mine.length >= MAX_SUBS_PER_USER) {
      const drop = new Set(mine.slice(0, mine.length - MAX_SUBS_PER_USER + 1).map(s => s.endpoint));
      db.subs = db.subs.filter(s => !drop.has(s.endpoint));
    }
    db.subs.push({ userId: user.id, endpoint: sub.endpoint, keys, ...(storedDevice ? { deviceId: storedDevice } : {}), created: prev?.created || new Date().toISOString() });
    saveDb();
    json(res, 200, { ok: true });
  },

  // Whether this instance still holds the caller's subscription for `endpoint`. The browser's
  // side (PushManager.getSubscription) says nothing about ours — a row pruned after a dead send
  // leaves the browser subscribed to nowhere — so Settings asks here before it shows "on".
  // A stored row also says which device it is filed under, `null` for none: a row from before
  // device ids, or one the worker re-sent without its id, sends that device's rest-timer alert
  // to every device of the account (sendPush), and the client re-sends its subscription with its
  // id when this is not its own.
  'GET /api/push/status': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const endpoint = new URL(req.url, 'http://x').searchParams.get('endpoint') || '';
    const row = db.subs.find(s => s.userId === user.id && s.endpoint === endpoint);
    json(res, 200, row ? { subscribed: true, deviceId: row.deviceId || null } : { subscribed: false });
  },

  'POST /api/push/unsubscribe': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    db.subs = db.subs.filter(s => !(s.userId === user.id && s.endpoint === body.endpoint));
    saveDb();
    json(res, 200, { ok: true });
  },

  'POST /api/push/test': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    if (pushThrottled(res, PUSH_TESTS, user)) return;
    await sendPush(user.id, testPush(readStateCached(user.id)?.lang));
    json(res, 200, { ok: true });
  },

  'POST /api/push/rest-timer': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    if (pushThrottled(res, REST_TIMER_SETS, user)) return;
    const body = await readBody(req);
    // Validated before it is clamped: the clamp used to run first, which turned a missing or
    // unusable value into a 1-second push and made the 400 below unreachable. `Number()` only
    // on a number or a string — on an object it can throw.
    const raw = body.seconds;
    const n = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : NaN;
    if (!(n >= 1)) return json(res, 400, { error: 'seconds required' });
    const sec = Math.min(3600, Math.round(n));
    scheduleRestTimer(user.id, deviceIdOf(body.deviceId), sec, readStateCached(user.id)?.lang, typeof body.next === 'string' ? body.next : null);
    json(res, 200, { ok: true });
  },

  'POST /api/push/rest-timer/cancel': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    cancelRestTimer(user.id, deviceIdOf(body.deviceId));
    json(res, 200, { ok: true });
  },

  // Live-workout heartbeat: client pings while a workout is on screen; { active:false } drops it,
  // except with reason `hidden`, which marks it away (see PRESENCE_HIDDEN_GRACE). `navigated`,
  // `closed`, and no reason at all (older clients), drop it at once.
  'POST /api/activity': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    if (body.active) {
      // a fresh row, which also clears any hidden mark
      presence.set(user.id, {
        name: text(body.name).slice(0, 60),
        exIdx: +body.exIdx || 0, exTotal: +body.exTotal || 0,
        setsDone: +body.setsDone || 0, setsTotal: +body.setsTotal || 0,
        startedAt: +body.startedAt || Date.now(),
        updatedAt: Date.now()
      });
    } else if (body.reason === 'hidden') {
      // The first mark stands: a repeat without a heartbeat between cannot stretch the grace.
      const p = presence.get(user.id);
      if (p && p.hiddenAt === undefined) p.hiddenAt = Date.now();
    } else presence.delete(user.id);
    json(res, 200, { ok: true });
  },

  /* ---------- photos & videos ---------- */
  // Absent, not refusing, when MEDIA_UPLOADS=0: a 404 is what a server from before the feature
  // answers, and the client already treats that as "this server does not store them".
  ...(MEDIA_ON ? mediaRoutes : {})
};

// node's requestTimeout is one number for every route, and it is half an hour (below) for the
// sake of one: a video uploaded over a slow uplink. Every other request keeps node's old five
// minutes to finish sending its body — readBody has no timer of its own, and a trickled body on
// any route, the unauthenticated CSRF-exempt POSTs included, would otherwise hold its socket six
// times as long. The upload route lifts it (req.allowSlowBody) only once the session and the
// hourly budget have let the upload in; from there media.js's own idle timer takes over. The
// tests shorten it, as they do REMINDER_TICK_MS.
const BODY_TIMEOUT_MS = Math.max(50, +(process.env.BODY_TIMEOUT_MS || 300000) || 300000);
function bodyDeadline(req) {
  if (req.complete) return;
  // The socket itself, not req: a route that answered without reading the body has finished its
  // response, and node has already closed req (a no-op to destroy again) while the body trickles
  // on. Only 'end' clears it — 'close' also fires at that early answer.
  const socket = req.socket;
  const timer = setTimeout(() => { if (!req.complete) socket.destroy(); }, BODY_TIMEOUT_MS);
  timer.unref();
  const clear = () => clearTimeout(timer);
  req.once('end', clear);
  req.allowSlowBody = clear;
}

// The Capacitor WebView origins of the Android and iOS app.
const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);

const server = http.createServer(async (req, res) => {
  bodyDeadline(req);
  // Same-origin (the deployed nginx-proxied web app) never triggers CORS, so this only matters
  // for the paired mobile app calling in from its own WebView origin. It carries no cookie
  // (auth is the Authorization header instead), so Allow-Credentials is deliberately never set —
  // reflecting the origin here can't expose the cookie session to anyone.
  const origin = req.headers.origin;
  if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
  if (req.method === 'OPTIONS') {
    // Chrome's Private Network Access asks before a page reaches a LAN address (a phone pairing
    // with 192.168.x.x); an answer without this header is refused like a CORS failure (#329).
    // Only the app's own WebView origins get it, so an arbitrary website still can't reach a
    // LAN-only instance through the visitor's browser.
    const pna = String(req.headers['access-control-request-private-network'] || '').toLowerCase() === 'true'
      && APP_ORIGINS.has(origin);
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      // The CF-Access-* pair: a phone's Cloudflare Access service token (frontend lib/cf-access.js),
      // for an Access application that passes OPTIONS through to the origin.
      // X-OpenGym-Account: the account a media upload is meant for (GHSA-699c-6p5r-q574).
      // Content-Encoding: a paired phone's gzipped sync push (readBody, #1489).
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret, X-OpenGym-Account, Content-Encoding',
      'Access-Control-Max-Age': '86400',
      ...(pna ? { 'Access-Control-Allow-Private-Network': 'true' } : {})
    });
    return res.end();
  }
  // A target that does not parse (`//`, `//api%2Fhealth`) is a bad request, not a server error —
  // and the try below only covers the route handler, so it is refused here.
  let url;
  try { url = new URL(req.url, 'http://x'); }
  catch { return json(res, 400, { error: 'bad request' }); }
  // The path routed on has to be the path that was sent. The URL parser turns a backslash into a
  // slash and resolves dot segments; nginx does neither, so `/api/media/..\data` matched nginx's
  // media block (its body size and buffering) and reached `/api/data` here. Any rule the proxy
  // keys on the path could be stepped around the same way. No client sends such a path.
  const sent = req.url.split('?')[0];
  if (sent.startsWith('/') && sent !== url.pathname) return json(res, 400, { error: 'bad request' });
  let key = req.method + ' ' + (MCP_ON ? wellKnownPath(url.pathname) : url.pathname);
  // The one route with a parameter in its path. Mapped onto its template key here so the table
  // above stays a plain lookup, and so csrfOk and the catch-all see one name for every file.
  const mm = /^\/api\/media\/([0-9a-f]{64})$/.exec(url.pathname);
  if (mm) { key = req.method + ' /api/media/{hash}'; req.mediaHash = mm[1]; }
  else if (url.pathname.startsWith(NUTRITION + '/')) key = req.method + ' ' + NUTRITION + '/{path}';
  const handler = routes[key];
  if (!handler) return json(res, 404, { error: 'not found' });
  if (!csrfOk(req, key)) {
    // A Bearer that does not verify and no cookie beside it: nothing ambient is in play, the caller
    // is simply not signed in. That is the paired app once its token is revoked or expired, and it
    // needs the 401 to know it (lib/api.js callers and the boot path act on the status), not a 403
    // and a log line that blames ORIGIN. Still refused before any handler runs.
    if ((req.headers.authorization || '').startsWith('Bearer ') && !cookieToken(req) && !bearerAuthenticates(req)) {
      return json(res, 401, { error: 'not signed in' });
    }
    // Logged, not audited: this is reachable without a session, and an audit entry per attempt
    // would let anyone fill the log. An operator who has genuinely mis-set ORIGIN needs to see
    // the mismatch, and the container log is where they will look.
    // The answer carries ORIGIN too (the app shows it, see passkeyError in lib/api.js): it is no
    // secret, and a hostile page cannot read a response CORS never allowed it.
    console.warn(originHint(key, req.headers.origin, ORIGIN, req.headers['sec-fetch-site']));
    return json(res, 403, { error: 'cross-origin request refused', code: 'origin-mismatch', expected: ORIGIN });
  }
  // After the origin check, so a forged request spends nobody's budget. The password routes only
  // (see the sign-in throttle above).
  if (key in THROTTLED) {
    const addr = limitAddress(req);
    const kind = THROTTLED[key];
    const wait = AUTH_BURST.take(addr) || (kind ? ADDR_FAILS.retryAfter(kind + '|' + addr) : 0);
    if (wait) return tooMany(res, wait);
  }
  try { await handler(req, res); }
  catch (e) {
    if (e?.clientGone) { console.warn(key, 'client went away mid-body:', e.message); return; }
    if (e instanceof HttpError) {
      if (!res.headersSent) json(res, e.status, { error: e.message });
      return;
    }
    // A refused upload or a missing file: the caller's to act on, never a logged 500.
    if (e instanceof MediaError) {
      if (!res.headersSent) json(res, e.status, { error: e.message, code: e.code, ...e.extra }, e.headers);
      return;
    }
    // Every scrypt slot and the short queue behind them are taken (password.js).
    if (e instanceof BusyError) {
      if (!res.headersSent) json(res, 503, { error: 'the server is busy, try again in a moment', code: 'busy' }, { 'Retry-After': '2' });
      return;
    }
    console.error(key, e);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
  }
});
// Node's default of 300 s for a whole request would answer 408 to a 40 MB video on a ~1 Mbit/s
// uplink. Half an hour covers that; a stalled upload is cut much sooner by its own 60 s idle
// timer in media.js, a client that never finishes its headers still meets headersTimeout, and
// every other route's body still has to arrive within five minutes (bodyDeadline above).
server.requestTimeout = 30 * 60000;
server.headersTimeout = 60000;
// The port is read back off the listener rather than echoed from PORT, so the line states the
// port that was actually bound: with PORT=0 the OS picks one, and a caller that did not choose it
// (the tests spawn the server that way, and so does anyone running two instances on one box) has
// no other way to learn it.
server.listen(PORT, () => console.log(`gym-api on :${server.address().port} (origin=${ORIGIN})`));
// Stopped (docker stop, Ctrl-C): the save in flight and the write-throughs in line finish first.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, async () => {
    server.close();
    try { await saving; await stopRecords(); } catch { /* exiting anyway */ }
    process.exit(0);
  });
}
const recordsStarted = startRecords({
  readOwnerState: () => {
    const uid = ownerId();
    const S = uid ? readStateStrict(uid) : null;
    if (S === UNREADABLE) throw new Error('the owner\'s state file is unreadable');
    return S ? profileOf(S) : null;
  },
});
// Nutrition's tables and handlers, on the same database. In the background: the gym's routes do not
// wait for them, and theirs answer 503 until they are ready.
(async () => {
  for (;;) {
    try {
      const r = recordStore();
      await openNutrition({
        url: databaseUrl(), origin: ORIGIN,
        body: {
          weights: (_db, _uid, from, to) => r.mod.weightsKg(r.db, from, to),
          note: (_db, _uid, date) => r.mod.dayNoteText(r.db, date),
          profile: () => r.mod.gymBody(r.db),
        },
        training: { state: (_db, _uid, from, to, opts) => r.mod.gymTraining(r.db, from, to, opts) },
      });
      // What nutrition kept of its own weigh-ins, measurements and day notes moves into the records
      // once (packages/db body.ts); an app that still syncs the document hears of it too.
      await recordsStarted;   // the owner's document goes in first: the import needs an empty profile
      try {
        const folded = await r.mod.foldNutritionBody(r.db);
        if (folded) { console.log(`gym-api: moved ${folded} of nutrition's weigh-ins, measurements and day notes into the records`); const uid = ownerId(); if (uid) mirrorToDocument(uid); }
      } catch (e) { console.error('gym-api: nutrition\'s body data did not move into the records (next start tries again):', e.message); }
      return;
    }
    catch (e) { console.error('gym-api: the nutrition API did not start, trying again in 10 s:', e.message); }
    await new Promise(r => setTimeout(r, 10000).unref());
  }
})();

// The server's own command for a locked-out owner (recover.js): asked over a local socket only
// this process's user can open (admin-socket.js explains why not by editing db.json). One
// command: a new password for the owner.
const CLI_REQ = { headers: {}, socket: {} };
warmUp();
startAdminSocket({
  handle: async msg => {
    if (!msg || msg.cmd !== 'password') return { error: 'unknown command' };
    const u = theOwner() || db.users[0];
    if (!u) return { error: 'this server has no profile yet: create it in the app' };
    if (u.disabled) return { error: 'the profile is disabled: remove "disabled" from it in db.json first' };
    const r = await resetPassword(CLI_REQ, u, typeof msg.password === 'string' ? msg.password : '');
    return r.ok ? { ok: true, name: u.name } : r;
  }
});
