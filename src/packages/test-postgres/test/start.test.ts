import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { startPostgres } from '../index.ts'

void test('two databases start side by side on their own ports', async () => {
  const [a, b] = await Promise.all([startPostgres(), startPostgres()])
  try {
    assert.notEqual(a.port, b.port)
    for (const db of [a, b]) {
      const client = new pg.Client({ connectionString: db.url })
      await client.connect()
      const { rows } = await client.query('select 1 as one')
      assert.equal(rows[0]?.one, 1)
      await client.end()
    }
  } finally {
    await Promise.all([a.stop(), b.stop()])
  }
})
