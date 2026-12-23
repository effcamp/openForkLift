/* What an import of a backup, a reset and the question at a sign-in are supposed to do. The one place for it, taken from
   what the app tells the person who taps (components/backup-restore.ts, views/Settings.tsx, sheets/AddDeviceData.ts), and
   not from what its code does.

   **Import, "Import" or "Replace anyway"**: "This replaces your workouts, routines, body data and settings with those in
   the backup file."
   - All is as in the backup. What the profile has and the backup has not is deleted: on this device, and on the server as
     far as the app could ask it. It says how many workouts that is.
   - What the app could not ask the server for, it did not name. Nobody deleted that, so it stays.
   - What was made elsewhere while the question was open was not named either: it stays. What was edited or deleted elsewhere
     in that time may end either way.
   **Import, "Merge them in"**: "Merging adds what is missing here and leaves everything else as it is."
   - All that is in the backup is there, and of what both have the version that is here stays. Of a day with a weigh-in on both
     sides, either may stay, or both.
   - What the app could not ask the server for may be there in another version. Either may stand then, and the one of the backup
     has to be set aside where it does not (play.js aside).
   **Either way**
   - A weight stays the weight it is, whichever unit the backup is in and the profile goes on in: the app says nothing of the
     unit, so it may be that of the backup or of the profile, but nobody asked for another label on the same number.
   - A workout that runs here goes on. Where none does, the one in the backup may come back, or not. One that is finished
     here stays finished: running again as well, it would be in the history twice.
   - Where the backup has just what is here already, nobody sees whether that was chosen anew. An edit made elsewhere before,
     and not sent yet, may win over it or not.
   - It is an edit of now: later than what was edited before on any device, and earlier than what is edited after it.

   **Reset everything**: "Deletes your plan, workouts, body weight, photos and videos from your profile on this server and on
   every signed-in device."
   - All that is on this device and on the server at that moment is deleted, whether or not this device had heard of it and has
     a connection, and the settings are as in a new app. What another device had not sent yet by then may stay or go.
   - It is an edit of then: what is made or edited after it, anywhere, stays.

   **The question at a sign-in**: "... were logged on this device while signed out. Add them to your profile, or keep the
   profile exactly as it is on the server."
   - "Add them": what only this device has is in the profile. What both have stays as it is there. Of a day with a weigh-in on
     both sides, either may stay, or both.
   - "Keep profile as is": the profile is as it was, and the copy that was here can be found in the settings.
   **A copy kept at a sign-out**: "The changes your server has not seen are kept on this device, and added back when it
   connects as this account again." Nothing to work out: its edits are edits like any other. The same for "Your changes are kept here,
   and merged into your account once you are signed in again", when the sign-in is over. Another account that signs in meanwhile
   gets nothing of it. */
import { converted, shown } from './app.js'
import { near } from './history.js'

const RUNNING = 'running workout'
/** What is shown of a copy, its weights in `unit`. */
export function shownIn(S, unit, who) {
  const is = shown(S, who)
  const from = S.unit ?? 'kg'
  return new Map([...is].map(([key, r]) => [key, r.n === undefined ? r : { ...r, n: converted(r.n, from, unit) }]))
}
const same = (a, b) => a?.t === b?.t
const times = r => r?.t.split('+') ?? []
const keysOf = (...maps) => new Set(maps.flatMap(m => [...m.keys()]).filter(key => key !== 'unit'))
const saidOf = r => (r ? `"${r.t}"${r.n === undefined ? '' : ` (${r.n})`}` : 'not there')

/** What is wrong with a screen that shows `is`, where one of `may` has to be. `days`: or readings of several of them. */
function wrongOn(key, is, may, days) {
  const fits = r => same(r, is) && (is?.n === undefined || r.n === undefined || near(r.n, is.n, 0.03))
  if (may.some(fits)) return []
  if (days && is && times(is).every(t => may.some(r => times(r).includes(t)))) return []
  const kind = may.some(r => same(r, is)) ? 'weight' : !is ? 'gone' : may.every(r => !r) ? 'came back' : 'edit lost'
  return [{ kind, text: `left ${key} ${saidOf(is)} on the screen, and should leave ${may.map(saidOf).join(' or ')}` }]
}

/** An import, answered with `answer`. All of them as shownIn: `backup`; `here`, this device before it, and `is`, after it, and `asAsked` as the question came; what the
    server had when the app began to ask (`first`), as the question came (`asked`) and has `now`. `read`: whether the app had asked
    the server for that: 'yes', 'no', or 'maybe'. `own`: whether what is shown of a record was left by this device, and `gone`:
    whether somebody deleted it.
    Answers what is wrong with the screen, and the edits it makes: { key, was, is, firm }. */
export function imported(answer, all) {
  const { backup, here, asAsked, is, first, asked, now, own } = all
  const [edits, wrong] = [[], []]
  for (const key of keysOf(backup, here, is, asked, now)) {
    const [k, c, r, d, n] = [backup, here, is, asked, now].map(m => m.get(key))
    const one = { key, k, c, r, d, n, elsewhere: !own(key, n) && (!same(d, n) || !same(first.get(key), d)), came: here.has(key) && !asAsked.has(key) && !own(key, c) }
    const rule = key.startsWith(RUNNING) ? running : answer === 'merge' ? merged : replaced
    const { left = [], edit } = rule(one, all)
    wrong.push(...left)
    if (edit) edits.push({ key, was: c, firm: true, ...edit })
  }
  return { edits, wrong }
}

// The rules above for one record: `k` in the backup, `c` here before, `r` here after, `d` on the server as the question came and
// `n` now; `elsewhere`: whether another changed it meanwhile, and `came`: whether it came in from there. `left`: what is wrong with the screen.
function running({ key, k, c, r }, { is }) {
  if (!c && !k) return {}
  const left = wrongOn(key, r, c ? [c] : [k, undefined])
  if (!c && r && is.has('workout ' + r.id)) left.push({ kind: 'runs again', text: `made ${key} run again, "${r.t}", which is finished and in the history` })
  return { left, edit: !same(c, r) && { is: r } }
}

function merged({ key, k, c, r, d, n, elsewhere }, { gone, read }) {
  // What is here already stays as it is, and is no edit. A day of weigh-ins can get those of the backup.
  if (c && !key.startsWith('weigh-in')) return { left: wrongOn(key, r, [c]) }
  const some = [k, c, d, n].filter(Boolean)
  const stays = k || (c && d && !gone(key))
  const left = wrongOn(key, r, stays ? some : [...some, undefined], key.startsWith('weigh-in'))
  // Only what the backup brought is an edit. That it chose what was here already does not show.
  if (!k || !r || (!same(r, k) && [c, d, n].some(x => same(r, x)))) return { left }
  // Where the server could not be asked, a version that this device had not heard of may stand, whatever it is.
  return { left, edit: { is: r, firm: read === 'yes' && !same(r, c) && !elsewhere } }
}

function replaced({ key, k, c, r, d, n, elsewhere, came }, { read, own }) {
  // Made there meanwhile. What was here as the question came is replaced all the same.
  if (!k && (came || (elsewhere && !d))) return { left: wrongOn(key, r, [c, n, undefined]), edit: c && !r && !came && { is: undefined, firm: false } }
  const left = wrongOn(key, r, elsewhere ? [k, c, n] : [k])
  // Another reading of a day, that this device did not know of, is not the one that was replaced here.
  const unseen = key.startsWith('weigh-in') && read !== 'yes' && !same(c, d)
  if (!same(k, c)) return { left, edit: { is: k, firm: !elsewhere && !unseen } }
  const there = !same(k, d) || !same(k, n)
  if (there && read === 'yes') return { left, edit: { is: k, firm: !elsewhere } } // nothing changes here, and on the server it does
  // `own`: deleted here before, and now once more.
  return { left, edit: (k || (there && (read === 'maybe' || own(key, undefined)))) && { is: k, firm: false } }
}

/** Whether what the question says is true: how many workouts "Replace" deletes that are not in the backup, or none. `twice`: how
    many are in the history a second time, under the same id, which counts as another one and is shown as one here. */
export function untrue(says, { backup, here, asked, twice = 0 }) {
  const count = list => list.filter(key => key.startsWith('workout ') && !backup.has(key)).length
  const [least, most] = [count([...asked.keys()]), count([...keysOf(asked, here)]) + twice]
  const told = Number(/^The server has (\d+) /.exec(says)?.[1] ?? 0)
  return told >= least && told <= most ? [] : [{ kind: 'untrue', text: `says that ${told} workouts will be deleted, and it is ${least === most ? least : `${least} to ${most}`}` }]
}

/** A reset. `here` and `is` as above, `server` what that has at that moment, `others` what is known of elsewhere, `fresh` a new app.
    `owed`: whether what is here of a record is an edit that is later than what the server has, and only waits to be sent: made
    here, or anywhere where the server was put back and has lost it. */
export function wiped({ here, is, server, others, fresh, owed }) {
  const [edits, wrong] = [[], []]
  for (const key of keysOf(here, is, server, others)) {
    if (key.startsWith(RUNNING) && !here.has(key)) continue
    const next = fresh.get(key)
    wrong.push(...wrongOn(key, is.get(key), [next]))
    const known = here.has(key) || server.has(key)
    // An edit elsewhere that was not sent yet may win over what is as in a new app here, or not.
    // Nor does it change what an earlier reset here left, and the server has not got yet.
    const changes = !same(here.get(key), next) || (!same(server.get(key), next) && !owed(key))
    edits.push({ key, was: here.get(key), is: next, firm: known && changes, unnamed: !here.has(key) })
  }
  return { edits, wrong }
}

/** "Add them": `here` this device's copy, and `server` the profile as it is then, in the unit of the profile. */
export function added({ here, server }) {
  const edits = []
  for (const key of keysOf(here)) {
    if (key.startsWith(RUNNING) || same(here.get(key), server.get(key))) continue
    if (!server.has(key)) edits.push({ key, was: undefined, is: here.get(key), firm: true })
    else if (key.startsWith('weigh-in'))
      edits.push({ key, was: server.get(key), is: here.get(key), firm: false }, { key, was: server.get(key), is: { t: server.get(key).t + '+' + here.get(key).t }, firm: false })
  }
  return edits
}
