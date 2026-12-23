/* A device written from the rules of docs/design/SYNC.md ("The one call"), not from the app's code, for the runs beside
   one: it keeps its copy as records with the times of their edits and what of it is not confirmed yet, and syncs with
   the one call, `exchange`. It is all that a device has to do, without storage or screens. */
import { convertStateUnit } from '@forklift/core/units'
import { sameData } from '../../lib/edit-list.ts'
import { hasPlace, joinProfile, placeList, splitProfile } from '../../lib/profile-records.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const keyOf = r => r.kind + ':' + r.id
const isUnit = r => r.kind === 'setting' && (r.id === 'unit' || r.id === 'unitSet')
const onTop = (now, was) => Math.max(now, (was ?? 0) + 1)
const later = (a, b) => (a ?? 0) > (b ?? 0)

export function newerDevice(world) {
  /** The copy: every record it has, or deleted, with `at` and `movedAt`. */
  const recs = new Map()
  /** What was edited here and is not confirmed. */
  const pending = new Set()
  let [unit, cursor, heard, onWay] = ['kg', 0, null, null]
  /** The last switch it heard of, as an answer told it: the records of it may still be pages away. */
  let lastSwitch = { unit: 'kg', at: 0, convert: true }
  const live = () => [...recs.values()].filter(r => !r.deleted)
  const doc = () => ({ ...joinProfile(clone(live())), unit })

  /** The records of a document, each item of a list that has an order with its place. A weigh-in or a measurement has none:
      those go by their day. */
  function recordsOf(S) {
    const all = splitProfile(S).filter(r => !isUnit(r))
    const placed = Map.groupBy(all.filter(hasPlace), r => r.kind)
    const places = new Map([...placed].flatMap(([kind, list]) =>
      [...placeList(list.map(r => r.id), id => { const r = recs.get(kind + ':' + id); return r?.deleted ? undefined : r?.ord })].map(([id, ord]) => [kind + ':' + id, ord])))
    return all.map(r => ({ ...r, ord: hasPlace(r) ? places.get(keyOf(r)) ?? recs.get(keyOf(r)).ord : null }))
  }

  /** What arrived there is confirmed, unless it was edited again since. */
  function confirm(sent, refused) {
    const not = new Set(refused.map(keyOf))
    for (const e of sent) {
      const r = recs.get(keyOf(e))
      if (!not.has(keyOf(e)) && r.at === e.at && r.movedAt === e.movedAt) pending.delete(keyOf(e))
    }
  }
  /** The copy goes over to another unit. Converted is not edited: every time stays. */
  function convertTo(to) {
    const turned = new Map(splitProfile(convertStateUnit(doc(), to)).map(r => [keyOf(r), r.data]))
    for (const r of live()) if (!isUnit(r)) Object.assign(r, turned.has(keyOf(r)) ? { data: turned.get(keyOf(r)) } : { data: null, deleted: true })
  }
  /** A record of the server's: what is in it and its place, each unless an edit that waits here is later. */
  function takeRecord(r) {
    const mine = pending.has(keyOf(r)) ? recs.get(keyOf(r)) : null
    const [edited, moved] = [!!mine && later(mine.at, r.at), !!mine && later(mine.movedAt, r.movedAt)]
    recs.set(keyOf(r), {
      ...r,
      ...(edited ? { at: mine.at, data: mine.data, deleted: mine.deleted } : {}),
      ...(moved ? { ord: mine.ord, movedAt: mine.movedAt } : {}),
    })
    if (!edited && !moved) pending.delete(keyOf(r))
  }

  /** Takes an answer, and says whether there is more to ask or to send. */
  function take({ asked, sent }, a) {
    const weighed = !a.unit || a.unit.unit === asked.unit
    if (weighed) confirm(sent, a.refused)
    // Put back: all this device has goes there again as the edits they were, and the server takes what it lost.
    if (a.putBackTo !== null) for (const [key, r] of recs) if (!isUnit(r)) pending.add(key)
    if (a.unit && later(lastSwitch.at, a.unit.at)) {
      // The last switch of the unit was lost with it: made again before anything else, and then all from the start.
      cursor = 0
      heard = { start: a.start, read: 0 }
      const { at } = world.server.switchUnit(lastSwitch.unit, lastSwitch.convert, lastSwitch.at)
      if (later(lastSwitch.at, at)) lastSwitch = { ...lastSwitch, at }
      return true
    }
    if (a.unit) {
      if (a.unit.unit !== unit && a.unit.convert) convertTo(a.unit.unit)
      ;({ unit } = a.unit)
      lastSwitch = a.unit
    }
    for (const r of a.records) takeRecord(r)
    ;({ cursor } = a)
    heard = { start: a.start, read: a.read }
    return a.more || (!weighed && pending.size > 0) || [...pending].some(key => !sent.some(e => keyOf(e) === key))
  }

  return {
    /** 'up', 'down', 'deaf' (the answer is lost) or 'slow' (it comes with the next look at the server). */
    link: 'up',
    doc,
    records: () => [...recs.values()],
    inStep: () => !pending.size && !onWay,
    edit(change) {
      const S = doc()
      if (change(S) === false) return false
      const next = new Map(recordsOf(S).map(r => [keyOf(r), r]))
      const now = world.clock
      for (const [key, r] of next) {
        const was = recs.get(key)
        const edited = !was || was.deleted || !sameData(was.data, r.data)
        const moved = r.ord !== null && r.ord !== was?.ord
        if (!edited && !moved) continue
        recs.set(key, { kind: r.kind, id: r.id, data: clone(r.data), deleted: false, ord: r.ord,
          at: edited ? onTop(now, was?.at) : was.at, movedAt: moved ? onTop(now, was?.movedAt) : was?.movedAt ?? null })
        pending.add(key)
      }
      for (const [key, was] of recs) {
        if (was.deleted || next.has(key) || isUnit(was)) continue
        recs.set(key, { ...was, data: null, deleted: true, at: onTop(now, was.at) })
        pending.add(key)
      }
      return true
    },
    /** One look at the server after the other, until there is nothing left to say on either side. */
    sync() {
      if (onWay) take(...onWay)
      onWay = null
      for (let i = 0; i < 200 && this.link !== 'down'; i++) {
        const sent = clone([...pending].slice(0, 500).map(key => recs.get(key)))
        const asked = { unit, since: cursor, limit: world.page, edits: sent, heard: heard ?? undefined }
        const answer = world.server.exchange(clone(asked))
        world.trace?.(`newer sends ${sent.map(e => `${keyOf(e)} ${e.deleted ? 'deleted' : JSON.stringify(e.data).slice(0, 80)}`).join('; ') || 'nothing'}, gets ${answer.records.map(keyOf).join(' ') || 'nothing'}${answer.putBackTo !== null ? ', the server was put back' : ''}`)
        if (this.link === 'deaf') return
        if (this.link === 'slow') { onWay = [{ asked, sent }, answer]; return }
        if (!take({ asked, sent }, answer)) return
      }
    },
  }
}
