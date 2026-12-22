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
  for (const [key, was] of first) records.set(key, [{ i: 0, at: -Infinity, by: 'start', ...was, before: null, firm: true, timed: true, unit: 'kg', knows: [] }])

  const of = key => {
    if (!records.has(key)) records.set(key, [{ i: 0, at: -Infinity, by: 'start', t: undefined, before: null, firm: true, timed: true, unit: 'kg', knows: [] }])
    return records.get(key)
  }
  // The last edit that left what is shown. A record that was only moved in its list shows what the edit before left.
  const shownFrom = (key, was) => {
    const same = key === 'unit' ? e => e.mark === was?.mark : e => e.t === was?.t && !e.moved
    return of(key).findLast(same)?.i ?? -1
  }
  /** Whether `f` is surely the later edit of the two: made on what `e` left, on the same device, or by the clock. */
  function after(key, f, e) {
    if (f.i <= e.i) return false
    if (f.saw === e.i || f.by === e.by || (f.timed && e.timed && f.at - e.at >= SLACK)) return true
    return f.saw > e.i && after(key, of(key)[f.saw], e)
  }

  // Which switches of the unit a copy has been through: the one it shows, and those that one was made after.
  function switchesIn(unit) {
    const i = shownFrom('unit', unit)
    return i < 1 ? [] : [i, ...of('unit')[i].knows]
  }

  return {
    records, shownFrom,
    /** What a screen showed before and after an edit by `by`; `how`: whether the time of it can be told, and more. */
    note(before, after, how) {
      const made = []
      const knows = switchesIn(before.get('unit'))
      for (const key of new Set([...before.keys(), ...after.keys()])) {
        const [was, is] = [before.get(key), after.get(key)]
        if (key === 'unit' ? was.mark === is.mark && was.t === is.t : was?.t === is?.t) continue
        const list = of(key)
        const e = { firm: true, ...how, i: list.length, t: is?.t, n: is?.n, mark: is?.mark, before: was?.t, saw: shownFrom(key, was), unit: before.get('unit').t, knows }
        list.push(e)
        made.push(e)
      }
      return made
    },
    /** A list put in another order writes the whole record of what was moved: what it showed then may stand. */
    noteMoved(before, how) {
      for (const [key, was] of before)
        if (key.startsWith('routine ')) of(key).push({ ...how, i: of(key).length, t: was.t, n: was.n, before: was.t, saw: shownFrom(key, was), firm: false, moved: true, unit: before.get('unit').t, knows: switchesIn(before.get('unit')) })
    },

    /** The server is put back to an older copy, which shows `kept[0]`; the others are what the signed-in devices show.
        An edit that nobody of these has, or had and changed since, may be gone for good. */
    notePutBack(kept) {
      for (const [key, edits] of records) {
        const there = kept.map(shows => shownFrom(key, shows.get(key)))
        for (const e of edits) if (e.i > 0 && !there.some(i => i === e.i || (i > e.i && after(key, edits[i], e)))) e.firm = false
      }
    },

    /** What is wrong with what a copy shows at the end. */
    wrong(is, { skip = () => false } = {}) {
      const out = []
      for (const [key, edits] of records) {
        if (skip(key)) continue
        const got = is.get(key)
        const may = edits.filter(e => !edits.some(f => f.firm && after(key, f, e)))
        const right = may.filter(e => stands(key, e, got))
        if (right.length) {
          const numbers = right.map(e => numbersOf(e, is.get('unit').t))
          if (got?.n !== undefined && !right.some((e, i) => e.n === undefined || numbers[i].some(n => Math.abs(n - got.n) < 0.8)))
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

  // Whether what a copy shows is what this edit left. Two devices that each correct one day's weigh-in may leave
  // both: what the last edit left has to be there, and with it only what that device had not seen.
  function stands(key, e, got) {
    if (!key.startsWith('weigh-in')) return e.t === got?.t
    const times = t => t?.split('+') ?? []
    const [there, left, seen] = [times(got?.t), times(e.t), times(e.before)]
    return left.every(t => there.includes(t)) && there.every(t => left.includes(t) || !seen.includes(t))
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
    // The unit at the end is not the one of the last switch: that is said of the unit.
    return out.length ? out : [e.n, converted(e.n, 'kg', 'lb'), converted(e.n, 'lb', 'kg')]
  }
}
const said = t => (t === undefined ? 'not there' : `"${t}"`)
