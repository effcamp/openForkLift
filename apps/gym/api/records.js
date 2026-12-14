/* The one Postgres (root docs/WAVE3.md, packages/db), which the server needs: DATABASE_URL.
 *
 * At start the database is brought up to date (roll-forward migrations); the server keeps its own
 * state there (core: the owner, the sessions, ..., see server.js loadDb), and the gym's records.
 * While the records have no profile yet, the owner's state-<uid>.json goes in once (the one-time
 * import). Every save of the document after that is written through as records, and devices read
 * and write the records one at a time over /api/gym/sync.
 *
 * packages/db is TypeScript that Node runs as it is. Node will not strip types inside
 * node_modules, so the package is loaded from its folder: next to this one in the repo, and where
 * FORKLIFT_DB_MODULE says in the image (api/Dockerfile copies it there). */

const URL_ = process.env.DATABASE_URL || '';
const MODULE = process.env.FORKLIFT_DB_MODULE || new URL('../../../packages/db/src/index.ts', import.meta.url).href;
const RETRY_MS = 5_000;

let state = { db: null, mod: null };
// Write-throughs and mirrors, one at a time and in the order they were asked for.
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

/* Imports the owner's document into the records once, while they hold no profile. Never stops
 * the server: the next start tries again. */
export async function startRecords({ readOwnerState, log = console }) {
  const { db, mod } = state;
  try {
    const S = readOwnerState();
    if (S && !(await mod.hasProfile(db)) && (await mod.importProfile(db, S))) log.log("records: imported the owner's profile");
  } catch (e) { log.error('records: the import did not run:', e.message); }
}

/** The database and the sync functions, or null before openDatabase. */
export const records = () => state.db ? state : null;

/* Writes a save of the document through as records: what changed between `before` and `after`,
 * and only that, so a record a device wrote meanwhile stays. Never fails the save: the document
 * is already on disk. */
export function writeThrough(before, after) {
  const r = records();
  if (!r) return chain;
  const at = Date.now();
  chain = chain.then(() => r.mod.writeDiff(r.db, profileOf(before), profileOf(after), at)).catch(e => console.error('records: write-through', e.message));
  return chain;
}

/* After a device wrote records: the document gets them too, for everything that still reads it
 * (reminders, the nudge check, API tokens, an app that still syncs the document). In line behind
 * the write-throughs. `rev()` reads the document's revision and `write(S)` stores the profile
 * `S` in it; a save that lands while the records are read has its write-through in line, so the
 * records are read again after it. */
export function mirror({ rev, write }) {
  const r = records();
  if (!r) return chain;
  const job = async () => {
    const at = rev();
    const S = await r.mod.loadProfile(r.db);
    if (rev() !== at) { chain = chain.then(job).catch(e => console.error('records: mirror', e.message)); return; }
    write(S);
  };
  chain = chain.then(job).catch(e => console.error('records: mirror', e.message));
  return chain;
}

/** Waits for the write-throughs and mirrors in line (tests). */
export const settled = async () => { let c; do { c = chain; await c; } while (c !== chain); };

/** Waits for what is in line, then closes the database (shutdown). */
export async function stopRecords() {
  await chain;
  if (state.db) await state.db.$client.end({ timeout: 5 });
  state = { db: null, mod: null };
}

// What document sync keeps beside the profile (sync-stamps.js): its log of deletions and edits and
// the reset stamp. Records keep their own deletions, so none of it is anyone's data.
const DOC_SYNC = new Set(['deleted', 'edited', 'undone', 'resetAt', 'resetIds']);

/** The profile in a stored document: without the server's own bookkeeping (`_rev`, `_wid`,
    `_unstamped`, ...) and document sync's (packages/db's splitProfile leaves them out too). */
export function profileOf(S) {
  return Object.fromEntries(Object.entries(S || {}).filter(([k]) => !k.startsWith('_') && !DOC_SYNC.has(k)));
}
