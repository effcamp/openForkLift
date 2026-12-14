/* The one Postgres (root docs/WAVE3.md, packages/db), which the server needs: DATABASE_URL.
 *
 * At start the database is brought up to date (roll-forward migrations); the server keeps its own
 * state there (core: the owner, the sessions, ..., see server.js loadDb), and the gym's records.
 * While the records have no profile yet, the owner's state-<uid>.json from before records goes in
 * once (the one-time import). Devices read and write the records one at a time over /api/gym/sync,
 * and a scoped API token through /api/token/data; the server's own readers (reminders, the nudge
 * check, media) read the profile put back together from the records (cachedProfile).
 *
 * packages/db is TypeScript that Node runs as it is. Node will not strip types inside
 * node_modules, so the package is loaded from its folder: next to this one in the repo, and where
 * FORKLIFT_DB_MODULE says in the image (api/Dockerfile copies it there). */

import fs from 'node:fs';
import path from 'node:path';

const URL_ = process.env.DATABASE_URL || '';
const MODULE = process.env.FORKLIFT_DB_MODULE || new URL('../../../packages/db/src/index.ts', import.meta.url).href;
const RETRY_MS = 5_000;

let state = { db: null, mod: null };
// Reads of the profile, one at a time and in the order they were asked for.
let chain = Promise.resolve();

export const recordsOn = () => !!state.db;

/* Opens the database and migrates it, trying again every 5 s until it answers. Exits when
 * DATABASE_URL is not a postgres:// URL: the server has nowhere to keep anything. */
export const databaseUrl = () => URL_;

export async function openDatabase({ log = console } = {}) {
  if (!/^postgres(ql)?:\/\//.test(URL_)) {
    log.error('gym-api: DATABASE_URL must be a postgres:// URL (the one Postgres, docs/WAVE3.md).');
    process.exit(1);
  }
  const mod = await import(MODULE);
  for (;;) {
    const db = mod.openDb(URL_, { max: Math.max(1, +(process.env.DATABASE_POOL_MAX || 5) || 5) });
    try {
      await mod.migrate(db);
      state = { db, mod };
      return state;
    } catch (e) {
      await db.$client.end({ timeout: 1 }).catch(() => {});
      log.error('gym-api: database not ready, trying again in 5 s:', e.message);
      await new Promise(r => setTimeout(r, RETRY_MS));
    }
  }
}

/* The one-time import (docs/WAVE3.md): the owner's document from before records,
 * `state-<uid>.json`, goes into the records while they hold no profile, and the file is then kept
 * aside as `state-<uid>.json.imported`, like db.json. `file` is that path, or null when the server
 * has no owner yet. A file that cannot be read stays where it is and is tried again on the next
 * start; the server starts either way. Then the profile is read for the server's own readers. */
export async function startRecords({ file, log = console }) {
  const { db, mod } = state;
  try {
    let raw = null;
    try { raw = file ? fs.readFileSync(file, 'utf8') : null; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (raw != null) {
      const S = JSON.parse(raw);
      if (!S || typeof S !== 'object' || Array.isArray(S)) throw new Error('not a profile document');
      if (!(await mod.hasProfile(db)) && (await mod.importProfile(db, profileOf(S)))) log.log("records: imported the owner's profile");
      for (const f of [file, file + '.bak']) { try { fs.renameSync(f, f + '.imported'); } catch { /* not there */ } }
      log.log(`records: kept ${path.basename(file)} aside as ${path.basename(file)}.imported`);
    }
  } catch (e) { log.error("records: the owner's document was not imported (the next start tries again):", e.message); }
  await refreshProfile();
  started = true;
  setInterval(refreshProfile, FULL_EVERY_MS).unref();
}

/** The database and the sync functions, or null before openDatabase. */
export const records = () => state.db ? state : null;
/** Whether devices and tokens may use the records: once the import ran and the profile was read,
    so that nothing a device writes lands before the import, which needs an empty profile. */
let started = false;
export const recordsStarted = () => started && !!state.db;

/* The owner's profile as the records hold it (packages/db joinProfile), for the server's own
 * readers that cannot wait on the database: the reminder tick, the nudge check, the language of a
 * push, the media store. `cursor` is the place in the change sequence it was read up to. Null until
 * the first read. Brought up to date after every write of records (refreshProfile), and only this
 * server writes them: with the records written since the cursor, so a set logged does not read the
 * whole history again, and read whole every ten minutes all the same, in case a write took its
 * place in the sequence before one already read and committed after it. */
const FULL_EVERY_MS = 10 * 60_000;
let cached = null;      // { S, cursor }
let places = null;      // kind + '\u0000' + id -> ord, of every live record: the order of the lists
let fullAt = 0;
const listeners = [];
export const cachedProfile = () => cached;
/** `fn(cached)` after every read of the profile (the media store's bookkeeping). */
export const onProfile = fn => { listeners.push(fn); };

async function readWhole({ db, mod }) {
  // The cursor first: a write landing in between is read again next time.
  const cursor = await mod.currentCursor(db);
  const recs = await mod.loadRecords(db);
  places = new Map(recs.map(r => [r.kind + '\u0000' + r.id, r.ord]));
  fullAt = Date.now();
  return { S: mod.joinProfile(recs), cursor };
}
async function readSince({ db, mod }, from) {
  let { S, cursor } = from;
  for (;;) {
    const page = await mod.changesSince(db, cursor, 1000);
    if (page.records.length) {
      S = mod.patchProfile(S, page.records, (kind, id) => places.get(kind + '\u0000' + id));
      for (const r of page.records) {
        const k = r.kind + '\u0000' + r.id;
        if (r.deleted) places.delete(k); else places.set(k, r.ord);
      }
    }
    cursor = page.cursor;
    if (!page.more) return S === from.S ? from : { S, cursor };
  }
}

/** Brings the profile up to date, in line behind any read already asked for. Never rejects. */
export function refreshProfile() {
  const r = records();
  if (!r) return chain;
  chain = chain.then(async () => {
    const next = !cached || Date.now() - fullAt > FULL_EVERY_MS ? await readWhole(r) : await readSince(r, cached);
    if (next === cached) return;
    cached = next;
    for (const fn of listeners) { try { fn(cached); } catch (e) { console.error('records: profile listener', e.message); } }
  }).catch(e => { fullAt = 0; console.error('records: reading the profile', e.message); });
  return chain;
}

/** Waits for the reads in line (tests, shutdown). */
export const settled = async () => { let c; do { c = chain; await c; } while (c !== chain); };

/** Waits for what is in line, then closes the database (shutdown). */
export async function stopRecords() {
  await settled();
  if (state.db) await state.db.$client.end({ timeout: 5 });
  state = { db: null, mod: null };
  cached = null; places = null; started = false;
}

// What the old document sync kept beside the profile: its log of deletions and edits and the
// reset stamp. Records keep their own deletions, so none of it is anyone's data.
const DOC_SYNC = new Set(['deleted', 'edited', 'undone', 'resetAt', 'resetIds']);

/** The profile in a stored document: without the server's own bookkeeping (`_rev`, `_wid`,
    `_unstamped`, ...) and document sync's (packages/db's splitProfile leaves them out too). */
export function profileOf(S) {
  return Object.fromEntries(Object.entries(S || {}).filter(([k]) => !k.startsWith('_') && !DOC_SYNC.has(k)));
}
