/* What the simulator finds in the sync as it is, by cause. Each has the shortest run that shows it, which has to
   go on failing: once a change of the app puts it right, sync-simulator.test.jsx asks to take the entry out, and
   from then on that failure counts as a new one.

   Whether a failed run is one of these is found out by playing it without what the cause needs (`without`): if what
   was wrong is then gone, it is. The first that fits is taken, so the ones that need the most come first. That is coarse: a
   new fault that needs the same trouble hides behind it. So the long run also counts them (`often`: how many of the
   runs 1 to 3000 it was), and a record that is gone though nobody deleted it is never excused. */

const change = (run, f) => ({ ...run, steps: run.steps.map(f).filter(Boolean) })
const drop = (...what) => run => change(run, s => !what.includes(s.do) && s)
const HOUR = 3_600_000

const runOf = (steps, more = {}) => ({ seed: 0, other: 'phone', page: 1000, skew: [0, 0], ...more, steps: steps.map((s, i) => ({ n: i + 1, wait: 20_000, ...s })) })
const edit = (by, what, x = 0, more = {}) => ({ by, do: 'edit', what, x, y: 0, kg: 100, ...more })
const link = (by, to) => ({ by, do: 'link', to })
const unit = (by, convert, more = {}) => ({ by, do: 'unit', convert, ...more })

/** The runs `often` is counted over: 1 to this. */
export const OFTEN_OF = 3000

export const KNOWN = [
  {
    cause: 'the clock of a device was set back: it does not ask the server again until the clock is where it was, or the app is started again (CHECK_MIN_MS in checks.ts)',
    issue: '#502',
    often: 88,
    kinds: ['late'],
    without: drop('clock'),
    run: runOf([{ by: 'phone', do: 'clock', skew: -24 * HOUR, wait: 60_000 }]),
  },
  {
    cause: 'two devices weighed in on the same day: from then on each edit gives one of the two a new time, in the copy that is there',
    issue: '#502',
    often: 14,
    kinds: ['crash'],
    without: run => change(run, s => s.what !== 'weigh in' && s),
    run: runOf([link('phone', 'down'), edit('phone', 'weigh in', 1), edit('other', 'weigh in', 1), link('phone', 'up'), edit('phone', 'write note', 0, { wait: 60_000 }), edit('other', 'write note', 1, { wait: 60_000 })]),
  },
  {
    cause: 'the server was put back to an older copy, with two devices: a deletion comes back when the other device was the first to send the record back',
    issue: '#502',
    often: 15,
    kinds: ['came back'],
    without: drop('put back'),
    run: runOf([link('phone', 'slow'), edit('phone', 'delete routine'), { by: 'server', do: 'put back', old: false }]),
  },
  {
    cause: 'the server was put back to an older copy, with two devices: an edit not sent yet loses to the older copy the other device sends back',
    issue: '#502',
    often: 13,
    without: drop('put back'),
    run: runOf([link('phone', 'down'), edit('phone', 'set rest time'), { by: 'server', do: 'put back', old: false }]),
  },
  {
    cause: 'signed in without room in the storage: the app does not start again until there is room',
    issue: '#496',
    often: 1,
    kinds: ['crash', 'late'],
    without: drop('full'),
    run: runOf([{ by: 'phone', do: 'leave' }, { by: 'phone', do: 'full', room: 0, disk: null }, { by: 'phone', do: 'sign in' }, { by: 'phone', do: 'restart' }]),
  },
  {
    cause: 'without room in the storage, what the device knew of the server is given up for the edits: after a restart the server\'s copy goes over those not sent yet, or what others deleted comes back',
    issue: '#496',
    often: 20,
    without: drop('full'),
    run: runOf([link('phone', 'down'), { by: 'phone', do: 'full', room: 0, disk: null }, edit('phone', 'edit routine', 2), edit('phone', 'delete routine', 1), { by: 'phone', do: 'stop', at: 13 }, edit('phone', 'move routine')]),
  },
  {
    cause: 'signed out with something not sent, and the app was stopped before that was done: what was kept aside is only looked at when the app starts with a connection, or at a sign-in',
    issue: '#502',
    often: 1,
    kinds: ['late'],
    without: drop('leave', 'sign in'),
    run: runOf([link('phone', 'down'), edit('phone', 'add workout'), { by: 'phone', do: 'stop', at: 24, wait: 1000 }, { by: 'phone', do: 'leave', wait: 1000 }]),
  },
  {
    cause: 'the app is stopped in the middle of a sign-out or a sign-in: what is left there, an old copy or an emptied one, goes over what was changed since, on this device or another',
    issue: '#502',
    often: 5,
    without: drop('leave', 'sign in'),
    run: runOf([{ by: 'phone', do: 'stop', at: 17, wait: 1000 }, { by: 'phone', do: 'leave', wait: 1000 }, edit('assistant', 'edit workout', 2)]),
  },
  {
    cause: 'the time of a unit switch is the device\'s clock as it is: with a wrong clock the earlier switch can win',
    issue: '#470',
    often: 1,
    kinds: ['unit', 'weight'],
    without: run => ({ ...drop('clock')(run), skew: [0, 0] }),
    run: runOf([link('other', 'down'), unit('other', false), unit('other', true), unit('phone', true)], { skew: [-HOUR, HOUR] }),
  },
  {
    cause: 'unit switches of two devices cross, one of them "keep the numbers": a number is converted twice, or not at all',
    issue: '#470',
    often: 3,
    kinds: ['weight', 'unit'],
    without: run => change(run, s => (s.do === 'unit' ? { ...s, convert: true } : s)),
    run: runOf([link('other', 'down'), edit('phone', 'add workout', 0, { wait: 2000 }), unit('phone', true, { wait: 1000 }), unit('other', true, { wait: 5000 }), unit('phone', false)]),
  },
  {
    cause: 'an assistant\'s write finds two records in one place of a list and gives one another place, and with it a new time: an edit of that one that was not sent yet loses (writeDiff in packages/db/sync.ts)',
    issue: '#502',
    often: 1,
    kinds: ['edit lost', 'came back'],
    without: run => change(run, s => !(s.by === 'assistant' && ['add routine', 'move routine'].includes(s.what)) && s),
    run: runOf([
      link('phone', 'deaf'), edit('assistant', 'add routine'), edit('phone', 'add routine'),
      { ...link('phone', 'down'), wait: 5000 }, edit('phone', 'edit routine', 3, { wait: 5000 }), edit('assistant', 'edit workout', 0, { wait: 5000 }),
    ]),
  },
  {
    cause: 'an edit got through and its answer was lost: it is sent again as if made on what came later, and wins over it',
    issue: '#502',
    often: 1,
    without: run => change(run, s => (s.do === 'link' && s.to === 'deaf' ? { ...s, to: 'down' } : s.lost ? { ...s, lost: false } : s)),
    run: runOf([
      { by: 'phone', do: 'link', to: 'slow', wait: 2000 }, { by: 'other', do: 'link', to: 'deaf', wait: 200 }, unit('phone', true, { wait: 1000 }), edit('other', 'move routine', 1, { y: 0, wait: 1000 }),
      { by: 'phone', do: 'restart', wait: 5000 }, edit('assistant', 'move routine', 2, { wait: 200, y: 0 }),
    ]),
  },
  {
    cause: 'the app is stopped between saving its copy and saving what of it is an edit: after the restart all of it counts as edited then, and goes over what others changed or deleted',
    issue: '#496',
    often: 2,
    without: drop('stop', 'restart'),
    run: runOf([link('phone', 'slow'), { by: 'phone', do: 'stop', at: 5, wait: 1000 }, edit('other', 'delete weigh-in'), unit('phone', true)]),
  },
  {
    cause: 'a note was made and deleted again before it was sent: that is sent as no edit at all, and what another device wrote there stays',
    issue: '#496',
    often: 1,
    kinds: ['came back'],
    without: run => change(run, s => s.what !== 'delete note' && s),
    run: runOf([edit('other', 'delete note'), { ...link('phone', 'down'), wait: 60_000 }, edit('phone', 'set rest time'), edit('other', 'write note'), edit('phone', 'write note'), edit('phone', 'delete note')]),
  },
]

const STOPS = 40
/** Plays a known run; where the app is stopped in it, at each of its next writes, since another version writes more
    or less before it. Answers the problems of the first that fails. */
export async function playKnown({ run }, play) {
  const at = run.steps.some(s => s.do === 'stop') ? Array.from({ length: STOPS }, (_, i) => i) : [0]
  const first = run.steps.find(s => s.do === 'stop')?.at ?? 0
  for (const i of at) {
    const one = change(run, s => (s.do === 'stop' ? { ...s, at: (first + i) % STOPS } : s))
    const { problems } = await play(one)
    if (problems.length) return { run: one, problems }
  }
  return null
}

/** Which known cause a failed run has, or null: a new failure. */
export async function causeOf(run, problems, play) {
  if (problems.some(p => p.kind === 'gone' || p.kind === 'never in step')) return null
  // Two sides that are not the same, and something said to be wrong as well: that is the one to explain.
  const worse = problems.filter(p => p.kind !== 'not the same')
  const kinds = new Set((worse.length ? worse : problems).map(p => p.kind))
  const fit = KNOWN.filter(k => !k.kinds || [...kinds].some(kind => k.kinds.includes(kind)))
  const well = async without => JSON.stringify(without) !== JSON.stringify(run) && !(await play(without)).problems.some(p => kinds.has(p.kind))
  for (const known of fit) if (await well(known.without(run))) return known
  // Two of them in one run: what each needs is taken out.
  for (const known of fit) for (const other of fit) if (known !== other && (await well(other.without(known.without(run))))) return known
  return null
}
