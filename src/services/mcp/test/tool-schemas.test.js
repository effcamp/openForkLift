// The tools' definitions are their Zod schemas: the JSON Schema a client lists (tools/list) is made
// from them, descriptions included. So every argument, nested ones too, says what it is: an
// assistant reads nothing else about a field before it fills it in.
import { describe, test, expect } from 'vitest'
import { z } from 'zod'
import { ALL_TOOLS } from '../server.ts'
import { readableRecord } from '../health-tools.ts'

/** Every property of a JSON Schema without a description, as `tool.field[].field`. */
function undescribed(node, path, out = []) {
  if (!node || typeof node !== 'object') return out
  for (const [k, v] of Object.entries(node.properties ?? {})) {
    if (!v.description) out.push(`${path}.${k}`)
    undescribed(v, `${path}.${k}`, out)
  }
  if (node.items) undescribed(node.items, `${path}[]`, out)
  for (const k of ['anyOf', 'oneOf', 'allOf']) for (const n of node[k] ?? []) undescribed(n, path, out)
  return out
}

describe('tool definitions', () => {
  test('every argument of every tool has a description', () => {
    const missing = ALL_TOOLS.flatMap(t => undescribed(z.toJSONSchema(z.object(t.schema), { unrepresentable: 'any' }), t.name))
    expect(missing).toEqual([])
  })
  test('every tool says what it does', () => {
    for (const t of ALL_TOOLS) expect(t.description.length, t.name).toBeGreaterThan(40)
  })
})

test('a night over a clock change says by which clock its stages go', () => {
  const start = Date.UTC(2026, 10, 1, 2), HOUR = 3600000
  const night = { type: 'SleepSession', app: 'com.example.watch', data: { stages: [{ start, end: start + 9 * HOUR, stage: 4, name: 'light' }] } }
  const changed = readableRecord({ ...night, start: '2026-10-31T23:00:00-03:00', end: '2026-11-01T07:00:00-04:00' })
  expect(changed).toMatchObject({ clock_times_inside_are: 'UTC-03:00', stages: ['23:00-08:00 light'] })
  expect(readableRecord({ ...night, start: '2026-10-31T23:00:00-03:00', end: '2026-11-01T08:00:00-03:00' })).not.toHaveProperty('clock_times_inside_are')
})
