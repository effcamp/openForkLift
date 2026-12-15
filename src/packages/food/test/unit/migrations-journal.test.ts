// Drizzle applies a pending migration only when its `when` is newer than the last applied one, so the
// journal must be ascending and must not sit in the future: a later migration with an earlier value
// would be skipped silently by the migrator.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { scriptSqlClass } from '@/modules/foods/scripts'

type Journal = { entries: { idx: number; when: number; tag: string }[] }
const journal = JSON.parse(readFileSync(new URL('../../migrations/meta/_journal.json', import.meta.url), 'utf8')) as Journal
const hanSql = readFileSync(new URL('../../migrations/0019_search_text_han.sql', import.meta.url), 'utf8')
const hanExtSql = readFileSync(new URL('../../migrations/0021_search_text_han_ext.sql', import.meta.url), 'utf8')

describe('migration journal', () => {
  it('is ascending and has no migration dated in the future', () => {
    const whens = journal.entries.map((e) => e.when)
    expect(whens).toEqual([...whens].sort((a, b) => a - b))
    expect(whens.at(-1)!).toBeLessThanOrEqual(Date.now())
  })
  it('keeps the Han range in 0019 equal to searchKey', () => {
    // U+F900 is the compatibility ideograph; U+8C48 is the same glyph but would also swallow Yi and Hangul.
    expect(hanSql).toContain(`々㐀-䶿一-鿿${String.fromCodePoint(0xf900)}-${String.fromCodePoint(0xfaff)}`)
    expect(hanSql).not.toContain(String.fromCodePoint(0x8c48))
  })
  it('gives old 0019 databases a new migration with the full Han range', () => {
    const old = journal.entries.find((e) => e.tag === '0019_search_text_han')!
    const repair = journal.entries.find((e) => e.tag === '0021_search_text_han_ext')!
    expect(repair.idx).toBe(21)
    expect(repair.when).toBeGreaterThan(old.when)
    expect(hanExtSql).toContain(scriptSqlClass(['han']))
    expect(hanExtSql).not.toContain(String.fromCodePoint(0x8c48))
    expect(hanExtSql).toContain(String.fromCodePoint(0x20000))
    expect(hanExtSql).toContain(String.fromCodePoint(0x323af))
  })
})
