/* The profile the server's own readers use (records.ts cachedProfile), read whole while a device's
   change has its place in the sequence and is not committed yet (#426). Needs Docker. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startPostgres } from '@forklift/test-postgres';
import { exchange, openDb } from '@forklift/db';
import { cachedProfile, openDatabase, refreshProfile, startRecords, stopRecords } from '../records.ts';

let pg, gate;
before(async () => { pg = await startPostgres(); });
after(async () => { await stopRecords(); await gate?.$client.end(); await pg?.stop(); });

const locksWaited = async () => (await gate.$client`select 1 from pg_locks where not granted`).length;
async function until(done, what) {
  for (let i = 0; i < 300; i++) {
    if (await done()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error('never: ' + what);
}

test('a whole read while a device writes still finds that write in the next one', async () => {
  const { db } = await openDatabase({ url: pg.url, max: 5 });
  gate = openDb(pg.url, { max: 1 });
  await gate.$client.unsafe(`
    create function gym.test_gate() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock_shared(424242); return null; end $$;
    create trigger test_gate after insert on gym.workouts for each row execute function gym.test_gate()`);
  await gate.$client`select pg_advisory_lock(424242)`;
  const pushing = exchange(db, { unit: 'kg', since: 0, edits: [{ kind: 'workout', id: 'w1', at: 1000, data: { id: 'w1', d: '2026-12-10', entries: [] } }] });
  await until(async () => (await locksWaited()) === 1, 'the write is held before its commit');
  const reading = startRecords({ file: null });
  await until(async () => cachedProfile() ?? (await locksWaited()) > 1, 'the read ends or waits');
  await gate.$client`select pg_advisory_unlock(424242)`;
  await Promise.all([pushing, reading]);
  await refreshProfile(); // as the sync does before it is answered
  assert.deepEqual(cachedProfile()?.S.workouts?.map(w => w.id), ['w1']);
});
