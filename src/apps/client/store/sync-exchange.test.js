// @vitest-environment happy-dom
/* The rules of the one sync call (sync.exchange, #502), without the app: random orders of edits on two devices and by an
   assistant, with answers lost and late, unit switches and a server put back. The devices are the simulator's own
   (simulator/newer.js), written from the rules, and every run has to end well.
   More of it: VITE_SIM_RUNS=5000 pnpm exec vitest run store/sync-exchange.test.js */
import { expect, it } from 'vitest'
import { EDITS, PROFILE, converted, routineOrder, shown } from './simulator/app.js'
import { createHistory } from './simulator/history.js'
import { newerDevice } from './simulator/newer.js'
import { createWorld, randomFrom } from './simulator/world.js'

const clone = v => JSON.parse(JSON.stringify(v))
const kinds = Object.keys(EDITS).filter(what => !['start workout', 'log a set', 'finish workout'].includes(what))
// What a copy tells of each record, for a server that was put back: one that is not there was deleted, as far as this
// copy knows, or it never had it, and then it knows of no deletion either. A weigh-in has another id after each edit, so
// of a day without one that cannot be told.
const NAMES = { workout: 'workout ', routine: 'routine ', map_entry: 'note ' }
const nameOf = r => NAMES[r.kind] + r.id.replace('exNotes:', '')
function knownBy(doc, records, keys) {
  const deleted = new Set([...records].filter(r => r.deleted && r.at >= (keys.get(nameOf(r)) ?? 0)).map(nameOf))
  const is = shown(doc)
  for (const key of keys.keys()) if (!is.has(key) && !deleted.has(key)) is.set(key, { t: 'never had it' })
  return is
}
const LINKS = ['up', 'up', 'down', 'deaf', 'slow']

function play(seed) {
  const log = []
  const random = randomFrom(seed)
  const rnd = n => Math.floor(random() * n)
  const pick = list => list[rnd(list.length)]
  const w = createWorld({ page: pick([1000, 5, 2]) })
  const { server } = w
  server.writeDiff({}, PROFILE, w.clock - 3_600_000)
  const devices = { one: newerDevice(w), other: newerDevice(w) }
  const all = Object.values(devices)
  for (const d of all) d.sync()
  const first = shown(server.profile())
  const history = createHistory(first)
  /** Every record there was, and when it was last deleted. */
  const keys = new Map([...first.keys()].map(key => [key, 0]))
  let [backup, backedUp] = [server.snapshot(), w.clock]
  let order = routineOrder(PROFILE)
  /** The places that made it, on the copy of whoever changed it last. */
  const placesOn = records => String([...records].filter(r => r.kind === 'routine' && !r.deleted).map(r => `${r.id} ${r.ord}`).sort())
  let places = placesOn(server.recs.values())
  // A run has either switches of the label only or a server put back. Both together have a limit that is known
  // (docs/design/SYNC.md): of two switches lost at once, the devices may make the older again when records were already
  // written after the later, and then what those weigh depends on who came first.
  const restores = rnd(3) > 0
  // And one of them a run: a weight that is rounded, called the other unit and converted again is off by more each time.
  let labelled = restores

  function edit(n) {
    const by = pick(['one', 'one', 'other', 'other', 'assistant'])
    const what = pick(kinds)
    const args = { name: `${by} ${n}`, n, kg: 40 + 2.5 * rnd(60), x: rnd(100), y: rnd(100), now: w.clock }
    const d = devices[by]
    const was = d ? d.doc() : server.profile()
    const records = () => (d ? d.records() : server.recs.values())
    const heard = placesOn(records()) === places
    let is = clone(was)
    if (EDITS[what](is, args) === false) return
    if (d) {
      d.edit(S => EDITS[what](S, args))
      expect(shown(d.doc()), `${what} on the screen`).toEqual(shown(is))
      is = d.doc()
    } else server.writeDiff(was, is, w.clock)
    history.note(shown(was), shown(is), { at: w.clock, by, timed: true })
    for (const key of new Set([...shown(was).keys(), ...shown(is).keys()])) keys.set(key, shown(is).has(key) ? keys.get(key) ?? 0 : w.clock)
    // An edit of a routine by a device that has not heard of the last order may bring one back: then nobody can say.
    if (what.endsWith('routine')) {
      order = order && heard ? routineOrder(is) : null
      places = placesOn(records())
    }
    log.push(`${n}. ${by}: ${what} ${args.x} ${args.y}`)
  }
  function switchUnit(n) {
    const was = server.profile()
    const [to, convert] = [was.unit === 'lb' ? 'kg' : 'lb', labelled || rnd(3) > 0]
    labelled ||= !convert
    server.switchUnit(to, convert)
    const should = new Map([...shown(was)].map(([key, r]) => [key, r.n !== undefined && convert ? { ...r, n: converted(r.n, was.unit, to) } : r]))
    should.set('unit', shown(server.profile()).get('unit'))
    history.note(shown(was), should, { at: w.clock, by: 'server', timed: true, convert })
    log.push(`${n}. server: ${to}${convert ? '' : ', the label only'}`)
  }
  for (let n = 1; n <= 30; n++) {
    w.clock += pick([200, 2000, 20_000, 60_000])
    const act = rnd(24)
    if (act < 14) edit(n)
    else if (act < 20) {
      const by = pick(['one', 'other'])
      devices[by].link = pick(LINKS)
      log.push(`${n}. ${by} is ${devices[by].link}`)
    } else if (act === 20) switchUnit(n)
    else if (act === 21) { [backup, backedUp] = [server.snapshot(), w.clock]; log.push(`${n}. a backup`) }
    else if (act === 22 && restores) {
      const was = shown(server.profile())
      server.putBack(backup)
      const saved = Object.entries(devices).map(([by, d]) => [by, knownBy(d.doc(), d.records(), keys)])
      history.notePutBack(was, knownBy(server.profile(), server.recs.values(), keys), saved.map(([, shows]) => shows), { at: backedUp, saved, byTime: true })
      order = null
      log.push(`${n}. put back`)
    } else server.noteStart()
    for (const d of all) d.sync()
  }
  for (const d of all) d.link = 'up'
  for (let i = 0; i < 4; i++) for (const d of all) d.sync()

  const problems = history.wrong(shown(server.profile())).map(p => p.text)
  if (order && String(routineOrder(server.profile())) !== String(order)) problems.push(`the order is ${routineOrder(server.profile())}, and should be ${order}`)
  for (const d of all) {
    expect(d.inStep(), log.join('\n')).toBe(true)
    expect(d.doc(), `run ${seed}\n${log.join('\n')}`).toEqual(server.profile())
  }
  return { problems, log }
}

it('devices that sync with the one call end up the same, with the last edit of everything, whatever the order', { timeout: 300_000 }, () => {
  const [runs, from] = [Number(import.meta.env.VITE_SIM_RUNS) || 150, Number(import.meta.env.VITE_SIM_FROM) || 1]
  for (let seed = from; seed < from + runs; seed++) {
    const { problems, log } = play(seed)
    expect(problems, `run ${seed}\n${log.join('\n')}`).toEqual([])
  }
})
