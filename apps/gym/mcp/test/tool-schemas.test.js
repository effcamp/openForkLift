// The tools' definitions are their Zod schemas: the JSON Schema a client lists (tools/list) is made
// from them, descriptions included. So every argument, nested ones too, says what it is: an
// assistant reads nothing else about a field before it fills it in.
import { describe, test, expect } from 'vitest'
import { z } from 'zod'
import { ALL_TOOLS } from '../src/server.ts'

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
