// The rules against day arithmetic by hand and 24-hour times (lint-days.mjs), run by Oxlint itself on a file of examples.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** The lines of `code` the rule complains about, 1-based. */
function lines(code, rule = 'no-hand-made-days', file = 'x.ts') {
  const dir = mkdtempSync(join(tmpdir(), 'lint-days-'))
  try {
    writeFileSync(join(dir, file), code.join('\n') + '\n')
    writeFileSync(join(dir, 'rc.json'), JSON.stringify({ plugins: [], categories: { correctness: 'off' }, jsPlugins: [join(here, 'lint-days.mjs')], rules: { ['forklift/' + rule]: 'error' } }))
    const r = spawnSync(join(here, '../node_modules/.bin/oxlint'), ['-c', join(dir, 'rc.json'), '-f', 'json', join(dir, file)], { encoding: 'utf8' })
    assert.equal(r.stderr.trim(), '')
    return [...new Set(JSON.parse(r.stdout).diagnostics.map(d => d.labels[0].span.line))].sort((a, b) => a - b)
  } finally {
    rmSync(dir, { recursive: true })
  }
}

const all = code => code.map((_, i) => i + 1)

test('refuses a day worked out by hand', () => {
  const bad = [
    "new Date(iso + 'T12:00:00')",
    "new Date('2026-12-14')",
    'new Date(`${iso}T00:00:00Z`)',
    "Date.parse(iso + 'T12:00:00Z')",
    'new Date(y, m, d)',
    'Date.UTC(y, m, d)',
    'new Date().toISOString().slice(0, 10)',
    "at.toISOString().split('T')[0]",
    'd.setDate(1)',
    'd.setHours(12, 0, 0, 0)',
    'd.getDay()',
    'const DAY = 86400000',
    'const w = now - 7 * 86_400_000',
    'const m = 30 * 24 * 3600e3',
    'sql`select 1 where date > current_date - 120`',
    'sql`select now()::date`',
    'const from = now - (known ? 2 : 30) * 24 * 3600e3',
    'new Date(`${date}T${time}:00`)',
    "new Date(date + 'T' + time + ':00')"
  ]
  assert.deepEqual(lines(bad), all(bad))
})

test('leaves alone what is not a day', () => {
  assert.deepEqual(
    lines([
      'new Date()',
      'new Date(ms)',
      'new Date(row.at)',
      'Date.parse(st.setAt)',
      'at.toISOString()',
      "text.slice(0, 10)",
      'const HOUR = 3600e3',
      'const half = 12 * 3600e3',
      'setDate(addDays(date, 1))',
      "const since = now - 30 * DAY_MS",
      'sql`select ${today}::date - 120`'
    ]),
    []
  )
})

const RULE_24 = ['no-24-hour-times', 'x.tsx']

test('refuses a 24-hour time a person reads', () => {
  const bad = [
    "d.toLocaleTimeString('en-GB')",
    'new Date(ts).toLocaleString()',
    "new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })",
    "d.toLocaleString(dateLocale(), { day: 'numeric', hour: '2-digit' })",
    "t('due at {0}', d.time)",
    "t('Taken {0}', clockOf(ms))",
    "t('Between 20:00 and midnight')",
    'toast(`Rings at ${r.time}`)',
    'const a = <b>{g.time}</b>',
    "const b = <b>{[dose?.time ?? x, name].filter(Boolean).join(' · ')}</b>",
    "const c = <Row subtitle={on.map(m => `${m.name} ${s[m.id].time}`).join(' · ')} />",
    "const e = <button aria-label={'Remove ' + i.scheduledTime} />"
  ]
  assert.deepEqual(lines(bad, ...RULE_24), all(bad))
})

test('leaves alone a time that is AM/PM, stored or a length of time', () => {
  assert.deepEqual(
    lines(
      [
        "t('due at {0}', fmtClockTime(d.time))",
        'const a = <b>{fmtClock(w.end)}</b>',
        'const b = <input type="time" value={r.time} />',
        'const c = <DoseRow key={d.id + d.time} d={d} />',
        "const e = <b>{r.time === '20:00' ? 'late' : 'early'}</b>",
        'const key = `dose:${id}:${d.time}`',
        "t('Type 130 for 1:30')",
        "t('Type a time like 25:00 or 1:45:00.')",
        "d.toLocaleDateString(dateLocale(), { weekday: 'short' })",
        'n.toLocaleString(dateLocale())',
        'const row = { d, at: clockOf(ms) }'
      ],
      ...RULE_24
    ),
    []
  )
})
