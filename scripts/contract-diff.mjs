// What changed between two snapshots of the API contract (scripts/contract.mjs), and which of it breaks
// an app that was built against the older one.
//
//   input    what the app sends. Breaks when the server no longer takes what the older app sends: a new
//            required field, a removed one, a narrower type or a tighter limit.
//   output   what the app reads. Breaks when it can get something the older app does not know: a field
//            that is gone or may now be missing, or a type that can be more than it was.
//   records  the profile as the app stores and syncs it. The server passes it on unread, so another
//            device's newer records reach an older app as they are: read like an output.
//
// A shape is a small JSON Schema: {type}, {const}, {enum}, {anyOf}, {type: 'array', items},
// {type: 'object', properties, required, additionalProperties}, {$ref: '#/$defs/…'}, or {} for anything.

const LIMITS = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties', 'maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties']
const EXACT = ['format', 'pattern', 'multipleOf', 'uniqueItems', 'propertyNames']
const isAny = s => s === true || !Object.keys(s).length
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const resolve = (s, defs) => {
  let at = s
  while (at?.$ref) at = defs[at.$ref.split('/').pop()]
  return at ?? {}
}

/** The alternatives of a shape, each enum value one of its own. */
function options(shape, defs) {
  const s = resolve(shape, defs)
  if (s.anyOf || s.oneOf) return (s.anyOf ?? s.oneOf).flatMap(o => options(o, defs))
  if (s.enum) return s.enum.map(v => ({ const: v }))
  if (Array.isArray(s.type)) return s.type.map(type => ({ ...s, type }))
  return [s]
}

const typeOf = s => ('const' in s ? (s.const === null ? 'null' : typeof s.const) : s.type)
const name = s => (isAny(s) ? 'anything' : 'const' in s ? JSON.stringify(s.const) : (s.type ?? 'something else'))

/** Why a value that fits `from` may not fit `to`: [path, reason] for each, none when all of them do. */
export function misfits(from, to, { fromDefs = {}, toDefs = {}, path = '', seen = new Set() } = {}) {
  const key = from?.$ref && to?.$ref ? `${from.$ref} ${to.$ref}` : null
  if (key && seen.has(key)) return []
  const ctx = { fromDefs, toDefs, seen: key ? new Set([...seen, key]) : seen }
  if (isAny(resolve(to, toDefs))) return []
  const targets = options(to, toDefs)
  const out = []
  for (const a of options(from, fromDefs)) {
    if (isAny(a)) {
      out.push([path, `can be anything, was ${targets.map(name).join(' | ')}`])
      continue
    }
    out.push(...(closest(a, targets, path, ctx) ?? [[path, `${name(a)} is not one of ${targets.map(name).join(' | ')}`]]))
  }
  return out
}

/** The closest alternative tells what is wrong: the one with the fewest reasons. */
function closest(a, targets, path, ctx) {
  let best = null
  for (const b of targets) {
    const why = misfit(a, b, path, ctx)
    if (why && (!best || why.length < best.length)) best = why
    if (best && !best.length) break
  }
  return best
}

/** Whether a value of type `ta` (alternative `a`) can be one of type `tb`. */
const sameType = (a, ta, tb) => ta === tb || (ta === 'integer' && tb === 'number') || (ta === 'number' && Number.isInteger(a.const) && tb === 'integer')

/** The same for one alternative against another; null when they are not even the same type. */
function misfit(a, b, path, ctx) {
  if (isAny(b)) return []
  if ('const' in b) return 'const' in a && a.const === b.const ? [] : null
  const [ta, tb] = [typeOf(a), typeOf(b)]
  if (!sameType(a, ta, tb)) return null
  if ('const' in a) return []
  const out = limitMisfits(a, b, path)
  if (tb === 'array') out.push(...arrayMisfits(a, b, path, ctx))
  if (tb === 'object') out.push(...objectMisfits(a, b, path, ctx))
  return out
}

/** Limits that got tighter and exact values that changed. */
function limitMisfits(a, b, path) {
  const out = []
  for (const k of LIMITS) {
    if (b[k] === undefined) continue
    const tighter = a[k] === undefined || (/min/i.test(k) ? b[k] > a[k] : b[k] < a[k])
    if (tighter) out.push([path, `${k} ${a[k] ?? 'none'} → ${b[k]}`])
  }
  for (const k of EXACT) if (b[k] !== undefined && !same(a[k], b[k])) out.push([path, `${k} ${JSON.stringify(a[k]) ?? 'none'} → ${JSON.stringify(b[k])}`])
  return out
}

function arrayMisfits(a, b, path, ctx) {
  if (!a.prefixItems && !b.prefixItems) return misfits(a.items ?? {}, b.items ?? {}, { ...ctx, path: `${path}[]` })
  if ((a.prefixItems?.length ?? -1) !== (b.prefixItems?.length ?? -1)) return [[path, 'another number of items']]
  return a.prefixItems.flatMap((s, i) => misfits(s, b.prefixItems[i], { ...ctx, path: `${path}[${i}]` }))
}

function objectMisfits(a, b, path, ctx) {
  const out = []
  const [pa, pb] = [a.properties ?? {}, b.properties ?? {}]
  for (const k of b.required ?? []) if (!(a.required ?? []).includes(k)) out.push([`${path}.${k}`, k in pa ? 'required, was optional' : 'required, was not there'])
  for (const k of Object.keys(pb)) if (k in pa) out.push(...misfits(pa[k], pb[k], { ...ctx, path: `${path}.${k}` }))
  // A map's values. `false` and nothing at all say nothing about them.
  if (b.additionalProperties && typeof b.additionalProperties === 'object')
    if (a.additionalProperties && typeof a.additionalProperties === 'object') out.push(...misfits(a.additionalProperties, b.additionalProperties, { ...ctx, path: `${path}[key]` }))
  return out
}

/** Fields of `before` that `after` no longer has, at any depth. An input check drops a field it does not
 *  know without a word, and an optional field of an answer can go without a type saying so. */
export function removed(before, after, { beforeDefs = {}, afterDefs = {}, path = '', seen = new Set() } = {}) {
  const key = before?.$ref ? `${before.$ref} ${path.split('.').pop()}` : null
  if (key && seen.has(before.$ref)) return []
  const ctx = { beforeDefs, afterDefs, seen: key ? new Set([...seen, before.$ref]) : seen }
  const news = options(after, afterDefs)
  if (news.some(isAny)) return []
  const out = new Map()
  for (const a of options(before, beforeDefs)) {
    const objects = news.filter(b => b.type === 'object')
    if (a.type === 'object' && objects.length) removedFields(a, objects, path, ctx, out)
    removedInside(a, news, objects, path, ctx, out)
  }
  return [...out]
}

/** What went from a map's values or a list's items. */
function removedInside(a, news, objects, path, ctx, out) {
  if (a.type === 'object' && typeof a.additionalProperties === 'object')
    for (const b of objects) if (typeof b.additionalProperties === 'object') for (const [p, why] of removed(a.additionalProperties, b.additionalProperties, { ...ctx, path: `${path}[key]` })) out.set(p, why)
  if (a.type === 'array' && a.items)
    for (const b of news.filter(n => n.type === 'array' && n.items)) for (const [p, why] of removed(a.items, b.items, { ...ctx, path: `${path}[]` })) out.set(p, why)
}

/** An object's fields that none of the new objects has, and what went from those they keep. */
function removedFields(a, objects, path, ctx, out) {
  for (const [k, s] of Object.entries(a.properties ?? {})) {
    const there = objects.filter(b => k in (b.properties ?? {})).map(b => b.properties[k])
    if (!there.length) out.set(`${path}.${k}`, 'removed')
    else for (const [p, why] of removed(s, there.length === 1 ? there[0] : { anyOf: there }, { ...ctx, path: `${path}.${k}` })) out.set(p, why)
  }
}

/** Every breaking change from one snapshot to the next, as lines of text. */
export function breakingChanges(before, after) {
  const lines = new Set()
  // What an older app would read wrong: gone, possibly missing, or more than it knows.
  const unread = (old, now) => {
    const gone = removed(old, now, { beforeDefs: before.$defs, afterDefs: after.$defs })
    const paths = new Set(gone.map(([p]) => p))
    const other = misfits(now, old, { fromDefs: after.$defs, toDefs: before.$defs }).filter(([p]) => !paths.has(p))
    return [...gone, ...other.map(([p, why]) => [p, why.startsWith('required, ') ? 'may be missing now' : why])]
  }
  const add = (where, list) => {
    for (const [path, why] of list) lines.add(`${where}${path}: ${why}`)
  }
  for (const [path, old] of Object.entries(before.procedures)) {
    const now = after.procedures[path]
    if (!now) {
      lines.add(`${path}: removed`)
      continue
    }
    if (now.type !== old.type) lines.add(`${path}: ${old.type} → ${now.type}`)
    const [oldIn, newIn] = [old.input ?? {}, now.input ?? {}]
    const ins = { fromDefs: oldIn.$defs, toDefs: newIn.$defs }
    // No input before, one now: breaks only when the server insists on it.
    if (old.input || now.input)
      add(`${path} input`, old.input ? misfits(oldIn, newIn, ins) : misfits({ type: 'object' }, newIn, ins))
    if (old.input) add(`${path} input`, now.input ? removed(oldIn, newIn, { beforeDefs: oldIn.$defs, afterDefs: newIn.$defs }) : [['', 'removed']])
    add(`${path} output`, unread(old.output, now.output))
  }
  add('records', unread(before.records, after.records))
  return [...lines]
}
