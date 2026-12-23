/* What the simulator itself did, and what every record has to be at the end because of it. The rule is one: the last
   edit of a record stands. Which one is the last is known here from the simulator's own clock, never from the app.

   It is left open only where nobody could tell:
   - an edit the app was stopped in the middle of may be there or not (`firm`);
   - two edits on two devices within SLACK of each other: a device knows the server's time only so well;
   - an edit made while the device's clock was changed and the server not heard since (`timed`), against one on
     another device that did not know of it. */
import { converted } from './app.js'

const SLACK = 10_000

export function createHistory(first) {
  const records = new Map()
  /** How much was looked at, and in how much of it more than one end was right. */
  const judged = { records: 0, open: 0 }
  /** The readings of a day that had been deleted when the server was put back. */
  const deletedBefore = new Set()
  for (const [key, was] of first) records.set(key, [{ i: 0, at: -Infinity, by: 'start', ...was, before: null, firm: true, timed: true, unit: 'kg', knows: [] }])

  const of = key => {
    if (!records.has(key)) records.set(key, [{ i: 0, at: -Infinity, by: 'start', t: undefined, before: null, firm: true, timed: true, unit: 'kg', knows: [] }])
    return records.get(key)
  }
  // The last edit that left what is shown; `until`: of those there were by then.
  const shownFrom = (key, was, until = Infinity) => {
    const same = key === 'unit' ? e => e.mark === was?.mark : e => e.t === was?.t
    return of(key).findLast(e => same(e) && e.at <= until)?.i ?? -1
  }
  // For each device, the last edit of every record that it has shown.
  const looks = new Map()
  // The same of a device. Where it shows nothing, that is by a deletion it knows of only if it had the record before, or
  // deleted it itself: one it has not heard of looks the same.
  const shownOn = (by, key, was) => {
    const i = was && key !== 'unit' ? sameText(key, was, looks.get(by)?.get(key)) : shownFrom(key, was)
    if (was || i < 1) return i
    // Nor does one that shows nothing itself (the assistant) say that it knew of the deletion, where there was nothing before.
    if (!looks.has(by)) return of(key)[0].t === undefined ? 0 : i
    const own = of(key).findLast(e => e.by === by && e.t === undefined)?.i ?? 0
    const had = Math.max(0, looks.get(by).get(key) ?? 0)
    if (had <= own && (own || of(key)[0].t === undefined)) return own
    // Of several deletions the one it knew before, or the first since then, as with a text (sameText).
    return of(key)[had].i > 0 && of(key)[had].t === undefined ? had : (of(key).find(e => e.i > had && e.t === undefined)?.i ?? i)
  }
  // A backup brings back what was there before, so more than one edit can have left this text. It is the one that was shown
  // before, or else the first since then that it can be: what is not known to be later has to stay open.
  function sameText(key, was, last = -1) {
    const all = of(key).filter(e => e.t === was.t).map(e => e.i)
    return all.length < 2 ? (all[0] ?? -1) : all.includes(last) ? last : (all.find(i => i > last) ?? all.at(-1))
  }
  /** Whether `f` is surely the later edit of the two: made on what `e` left, on the same device, or by the clock. */
  function after(key, f, e) {
    if (f.i <= e.i) return false
    // On the same device, unless the app was stopped before it had saved `e`, and went on without.
    if (f.saw === e.i || (f.by === e.by && (f.timed || f.saw >= e.i || e.firm)) || (f.timed && e.timed && f.at - e.at >= SLACK)) return true
    return f.saw > e.i && after(key, of(key)[f.saw], e)
  }

  function add(key, was, is, how) {
    const list = of(key)
    const e = { firm: true, ...how, i: list.length, t: is?.t, n: is?.n, mark: is?.mark, before: was?.t, apart: was?.apart, saw: shownOn(how.by, key, was) }
    list.push(e)
    // It shows this one from here on, also where another left the same text.
    if (is && looks.has(how.by)) looks.get(how.by).set(key, e.i)
    return e
  }

  // Which switches of the unit a copy has been through: the one it shows, and those that one was made after.
  function switchesIn(unit) {
    const i = shownFrom('unit', unit)
    return i < 1 ? [] : [i, ...of('unit')[i].knows]
  }

  return {
    judged,
    /** What the device `by` shows now. */
    look(by, is) {
      if (!looks.has(by)) looks.set(by, new Map())
      for (const [key, was] of is) looks.get(by).set(key, shownOn(by, key, was))
    },
    /** What a screen showed before and after an edit by `by`; `how`: whether the time of it can be told, and more. `again`: a
        switch of the unit in it is one there was before. */
    note(before, after, { again = false, ...how }) {
      const made = []
      const knows = switchesIn(before.get('unit'))
      for (const key of new Set([...before.keys(), ...after.keys()])) {
        const [was, is] = [before.get(key), after.get(key)]
        if (key === 'unit' ? again || (was.mark === is.mark && was.t === is.t) : was?.t === is?.t) continue
        made.push(add(key, was, is, { unit: before.get('unit').t, knows, ...how }))
      }
      return made
    },
    /** The edits of a copy put in place as a whole: { key, was, is, firm }, in the unit that this left, `unit`: { was, is } as
        shown. That is a switch as well, which converts all it meets. */
    put(edits, unit, how) {
      const knows = switchesIn(unit.was)
      const made = []
      if (unit.was.mark !== unit.is.mark || unit.was.t !== unit.is.t) {
        made.push(add('unit', unit.was, unit.is, { ...how, unit: unit.was.t, knows, convert: true }))
        knows.unshift(made[0].i)
      }
      for (const { key, was, is, ...more } of edits) made.push(add(key, was, is, { ...how, ...more, unit: unit.is.t, knows }))
      return made
    },
    /** Whether this unit was chosen before, at the same time. */
    hadSwitch: unit => shownFrom('unit', unit) > 0,
    /** `by` was started again without room for its last save, and shows `is`: of its own edits it knows no others, and what is
        not there may be from before it was. */
    forget(by, is) {
      for (const [key, edits] of records) {
        for (const e of edits) if (e.by === by) e.forgotten = is.get(key)?.t !== e.t
        if (!is.has(key)) looks.get(by)?.set(key, 0)
      }
    },
    /** Whether the edit that left this is one of `by`, which it still knew of when it was started last. */
    isOf(by, key, was) {
      const e = of(key)[shownFrom(key, was)]
      return e?.by === by && !e.forgotten
    },
    /** Whether `mine`, on the device `by`, was left by an edit of it that is later than the one that left `theirs`. `any`: or of
        another device. */
    isAhead(by, key, mine, theirs, any) {
      const i = shownOn(by, key, mine)
      return i > 0 && (any || of(key)[i].by === by) && i > shownFrom(key, theirs)
    },
    /** Whether somebody deleted this, and no edit is surely later. */
    mayBeGone: key => mayStand(key, of(key)).some(e => e.i > 0 && e.t === undefined),
    /** The records that others than `by` edited since then; `unsure`: by a clock that was changed. */
    editedSince: (at, by, { unsure }) => [...records].filter(([key, edits]) => key !== 'unit' && edits.some(e => e.at >= at && e.by !== by && (!unsure || e.timed === false))).map(([key]) => key),
    /** How often this was edited. */
    editsOf: key => of(key).length,
    /** The last edit that every record has, as it is shown; none for a deleted one. */
    lastOf: () => new Map([...records].filter(([key, edits]) => key !== 'unit' && edits.at(-1).t !== undefined).map(([key, edits]) => [key, edits.at(-1)])),
    /** The server showed `was`, and is put back to an older copy that shows `is`; `devices`: what the signed-in ones
        show, `saved`: of them those that saved it, by name. An edit that nobody has now, or had and changed since, may be gone for good. Not one that nobody had
        before that either: that one was lost already, or is kept somewhere to come back.
        `at`: when that copy was made: it shows no edit made since, also where it looks like one.
        `byTime`: among them is one that knows when each reading was deleted. What the older copy brought back is then
        deleted again, also when an edit since was made on it. */
    notePutBack(was, is, devices, { at, saved, byTime = false }) {
      for (const [key, edits] of records) {
        if (byTime && key.startsWith('weigh-in')) for (const e of edits) for (const t of times(e.before)) if (!times(e.t).includes(t)) deletedBefore.add(`${key} ${t}`)
        // A reset that is not through takes what the server has. What that has lost, and this device never knew of, it does not.
        for (const e of edits) if (e.unnamed && was.get(key)) e.firm = false
        const may = mayStand(key, edits)
        if (![was, ...devices].some(shows => may.some(e => stands(key, e, shows.get(key))))) continue
        const before = is.get(key) && key !== 'unit' ? sameText(key, is.get(key)) : shownFrom(key, is.get(key), at)
        const there = [before, ...saved.map(([by, shows]) => shownOn(by, key, shows.get(key)))]
        if (key === 'unit') for (const e of edits) if (e.i > before) e.lost = true
        for (const e of edits) if (e.i > 0 && !there.some(i => i === e.i || (i > e.i && after(key, edits[i], e)))) e.firm = false
      }
    },

    /** What is wrong with what a copy shows at the end. */
    wrong(is, { skip = () => false } = {}) {
      const out = []
      for (const [key, edits] of records) {
        if (skip(key)) continue
        const got = is.get(key)
        const may = mayStand(key, edits)
        judged.records++
        if (new Set(may.map(e => e.t)).size > 1) judged.open++
        const right = may.filter(e => stands(key, e, got))
        if (right.length) {
          const numbers = right.map(e => numbersOf(e, is.get('unit').t))
          // Two weigh-ins of one day show no one weight.
          const two = got?.n === undefined && !right.some(e => e.t === got?.t)
          if (got && !two && !right.some((e, i) => e.n === undefined || numbers[i].some(n => near(n, got.n, 0.03))))
            out.push({ kind: 'weight', key, text: `${key} says ${got.n} ${is.get('unit').t}, and should say ${numbers.flat().map(n => Math.round(n * 10) / 10).join(' or ')}` })
          continue
        }
        const [should, last] = [may.map(e => said(e.t)).join(' or '), may.at(-1)]
        const kind = got === undefined && !edits.some(e => e.i > 0 && e.t === undefined) ? 'gone' : last.t === undefined ? 'came back' : key === 'unit' ? 'unit' : 'edit lost'
        out.push({ kind, key, text: `${key} is ${said(got?.t)}, and should be ${should} (last edit: ${last.by})` })
      }
      for (const key of is.keys()) if (!records.has(key)) out.push({ kind: 'came back', key, text: `${key}: nobody made it` })
      return out
    },
  }

  // The edits of a record that no other is surely later than.
  function mayStand(key, edits) {
    return edits.filter(e => !edits.some(f => f.firm && after(key, f, e)))
  }

  // Whether what a copy shows is what this edit left. Two devices that each correct one day's weigh-in may leave
  // both: what the last edit left has to be there, and with it only what that device had not seen. That is also a reading it
  // knew, where an edit left it that it had not seen: a day that is corrected is another record from then on, which the
  // deletion of the one before does not reach.
  function stands(key, e, got) {
    if (!key.startsWith('weigh-in')) return e.t === got?.t
    const [there, left, seen] = [times(got?.t), times(e.t), readingsBefore(key, e)]
    // Of a day with a record for each reading, this edit was of one of them only. Another device may have deleted the other.
    const alone = t => e.apart && times(e.before).includes(t) && of(key).some(f => f.i > 0 && !times(f.t).includes(t) && !knew(key, e, f))
    return left.every(t => there.includes(t) || deletedBefore.has(`${key} ${t}`) || alone(t)) && there.every(t => left.includes(t) || !seen.has(t) || of(key).some(f => f.i > 0 && times(f.t).includes(t) && !knew(key, e, f)))
  }
  /** Whether `f` is among the edits that `e` was made on. */
  function knew(key, e, f) {
    for (let i = e.i; i >= 0; i = of(key)[i].saw ?? -1) if (i === f.i) return true
    return false
  }
  // The readings an edit was made on, those that they had taken the place of, and so on.
  function readingsBefore(key, e) {
    const seen = new Set(times(e.before))
    for (const t of seen) for (const f of of(key)) if (times(f.t).includes(t) && !times(f.before).includes(t)) for (const old of times(f.before)) seen.add(old)
    return seen
  }

  // The weight an edit left, in the unit of the end: the switches it did not know of are carried out on it, in the
  // order they were made. Where that order is not sure, or one of several only changed the label, any of them may
  // have been left out: which one the number was meant for is anybody's guess.
  function numbersOf(e, unit) {
    const all = of('unit')
    const later = all.filter(s => s.i > 0 && !e.knows.includes(s.i) && !e.knows.some(k => all[k].firm && after('unit', all[k], s)))
    const sure = later.every(s => s.firm && s.timed) && (later.length < 2 || later.every(s => s.convert))
    const go = (n, from, list) => {
      if (!list.length) return from === unit ? [n] : []
      const [s, ...rest] = list
      const on = go(s.convert ? converted(n, from, s.t) : n, s.t, rest)
      return sure ? on : [...on, ...go(n, from, rest)]
    }
    const out = go(e.n, e.unit, later)
    // A switch of only the label that a server put back had lost: around those before it, that are made again, one conversion
    // too many or too few.
    const back = all.some(s => s.lost && !s.convert) ? out.flatMap(n => [converted(n, 'kg', 'lb'), converted(n, 'lb', 'kg')]) : []
    // The unit at the end is not the one of the last switch: that is said of the unit.
    return out.length ? [...out, ...back] : [e.n, converted(e.n, 'kg', 'lb'), converted(e.n, 'lb', 'kg')]
  }
}
const times = t => t?.split('+') ?? []
/** Whether weight `b` is the one it should be, `a`, but for the rounding of unit switches. That grows with the weight: switched
    to lb three times, with only the label back in between, 50 kg is 534.5 lb, and 535.8 without rounding. `part`: how much
    of it that may be, more after many switches (65 lb was 66 after five, by way of 13.5 kg). One switch too many or too
    few makes 2.2 times of it. */
export const near = (a, b, part = 0.01) => Math.abs(a - b) < Math.max(0.8, Math.abs(a) * part)
const said = t => (t === undefined ? 'not there' : `"${t}"`)
