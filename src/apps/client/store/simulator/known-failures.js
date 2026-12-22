/* What the simulator finds in the sync as it is, by cause. Each has the shortest run that shows it, which has to
   go on failing: once a change of the app puts it right, sync-simulator.test.jsx asks to take the entry out, and
   from then on that failure counts as a new one.

   Whether a failed run is one of these is found out by playing it without what the cause needs: everything in `needs`
   is left out in turn, and what was wrong has to be gone each time. `kinds` is all it may do. That is still
   coarse: a new fault that needs the same trouble hides behind it. So the long run also counts them (`often`: how
   many of the runs 1 to 3000 it was, and `beside` a newer device), and the quick size takes them only in the runs that are named here (`quick`).
   A record that is gone though nobody deleted it would need an entry that says `gone`, and there is none. */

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
    beside: 89,
    quick: [19],
    kinds: ['late'],
    needs: [drop('clock')],
    run: runOf([{ by: 'phone', do: 'clock', skew: -24 * HOUR, wait: 60_000 }]),
  },
  {
    cause: 'two devices weighed in on the same day: from then on each edit gives one of the two a new time, in the copy that is there',
    issue: '#502',
    often: 14,
    beside: 45,
    kinds: ['crash'],
    needs: [run => change(run, s => s.what !== 'weigh in' && s)],
    run: runOf([link('phone', 'down'), edit('phone', 'weigh in', 1), edit('other', 'weigh in', 1), link('phone', 'up'), edit('phone', 'write note', 0, { wait: 60_000 }), edit('other', 'write note', 1, { wait: 60_000 })]),
  },
  {
    cause: 'the server was put back to an older copy, with two devices: a deletion comes back when the other device was the first to send the record back',
    issue: '#502',
    often: 18,
    beside: 41,
    kinds: ['came back'],
    needs: [drop('put back')],
    run: runOf([link('phone', 'slow'), edit('phone', 'delete routine'), { by: 'server', do: 'put back', old: false }]),
  },
  {
    cause: 'the server was put back to an older copy, with two devices: an edit not sent yet loses to the older copy the other device sends back',
    issue: '#502',
    often: 12,
    beside: 33,
    kinds: ['edit lost', 'came back', 'unit', 'weight'],
    needs: [drop('put back')],
    run: runOf([link('phone', 'down'), edit('phone', 'set rest time'), { by: 'server', do: 'put back', old: false }]),
  },
  {
    cause: 'signed in without room in the storage: the app does not start again until there is room',
    issue: '#496',
    often: 1,
    beside: 0,
    kinds: ['crash', 'late'],
    needs: [drop('full'), drop('leave', 'sign in')],
    run: runOf([{ by: 'phone', do: 'leave' }, { by: 'phone', do: 'full', room: 0, disk: null }, { by: 'phone', do: 'sign in' }, { by: 'phone', do: 'restart' }]),
  },
  {
    cause: 'without room in the storage, what the device knew of the server is given up for the edits: after a restart the server\'s copy goes over those not sent yet, or what others deleted comes back',
    issue: '#496',
    often: 22,
    beside: 17,
    kinds: ['edit lost', 'came back', 'weight', 'unit', 'order'],
    needs: [drop('full')],
    run: runOf([link('phone', 'down'), { by: 'phone', do: 'full', room: 0, disk: null }, edit('phone', 'edit routine', 2), edit('phone', 'delete routine', 1), { by: 'phone', do: 'stop', at: 13 }, edit('phone', 'move routine')]),
  },
  {
    cause: 'signed out with something not sent, and the app was stopped before that was done: what was kept aside is only looked at when the app starts with a connection, or at a sign-in',
    issue: '#502',
    often: 1,
    beside: 1,
    kinds: ['late'],
    needs: [drop('stop'), drop('leave', 'sign in')],
    run: runOf([link('phone', 'down'), edit('phone', 'add workout'), { by: 'phone', do: 'stop', at: 24, wait: 1000 }, { by: 'phone', do: 'leave', wait: 1000 }]),
  },
  {
    cause: 'the app is stopped in the middle of a sign-out or a sign-in: what is left there, an old copy or an emptied one, goes over what was changed since, on this device or another',
    issue: '#502',
    often: 5,
    beside: 9,
    kinds: ['edit lost', 'came back', 'weight'],
    needs: [drop('stop'), drop('leave', 'sign in')],
    run: runOf([{ by: 'phone', do: 'stop', at: 17, wait: 1000 }, { by: 'phone', do: 'leave', wait: 1000 }, edit('assistant', 'edit workout', 2)]),
  },
  {
    cause: 'the time of a unit switch is the device\'s clock as it is: with a wrong clock the earlier switch can win',
    issue: '#470',
    often: 1,
    beside: 3,
    kinds: ['unit', 'weight'],
    needs: [run => ({ ...drop('clock')(run), skew: [0, 0] })],
    run: runOf([link('other', 'down'), unit('other', false), unit('other', true), unit('phone', true)], { skew: [-HOUR, HOUR] }),
  },
  {
    cause: 'unit switches of two devices cross, one of them "keep the numbers": a number is converted twice, or not at all',
    issue: '#470',
    often: 3,
    beside: 11,
    kinds: ['weight', 'unit'],
    needs: [run => change(run, s => (s.do === 'unit' || s.do === 'switch unit' ? { ...s, convert: true } : s))],
    run: runOf([link('other', 'down'), edit('phone', 'add workout', 0, { wait: 2000 }), unit('phone', true, { wait: 1000 }), unit('other', true, { wait: 5000 }), unit('phone', false)]),
  },
  {
    cause: 'a list was put in another order: the device sends the moved records whole, as edited then, and what another device changed in them or deleted since it last asked is lost',
    issue: '#502',
    often: 41,
    beside: 73,
    quick: [2],
    kinds: ['edit lost', 'came back', 'weight'],
    needs: [run => change(run, s => !(s.what === 'move routine' && s.by !== 'assistant') && s)],
    run: runOf([link('other', 'down'), edit('phone', 'edit routine', 1), edit('other', 'move routine', 2), link('other', 'up')]),
  },
  {
    cause: 'a weigh-in was put before others in the list: the device gives those another place and sends them whole, as edited then, and one that was deleted since it last asked comes back',
    issue: '#502',
    often: 0,
    beside: 1,
    kinds: ['came back', 'edit lost', 'weight'],
    needs: [run => change(run, s => !(s.what === 'weigh in' && s.by !== 'assistant') && s)],
    run: runOf([
      link('phone', 'down'), edit('other', 'weigh in', 2), edit('phone', 'weigh in', 3), link('phone', 'up'),
      { ...link('phone', 'down'), wait: 60_000 }, edit('assistant', 'delete weigh-in', 1), edit('phone', 'weigh in', 1), link('phone', 'up'),
    ]),
  },
  {
    cause: 'an edit got through and its answer was lost: it is sent again as if made on what came later, and wins over it',
    issue: '#502',
    often: 2,
    beside: 1,
    kinds: ['edit lost', 'came back', 'unit', 'order', 'weight'],
    needs: [run => change(run, s => (s.do === 'link' && s.to === 'deaf' ? { ...s, to: 'down' } : s.lost ? { ...s, lost: false } : s))],
    run: runOf([
      { by: 'phone', do: 'link', to: 'slow', wait: 2000 }, { by: 'other', do: 'link', to: 'deaf', wait: 200 }, unit('phone', true, { wait: 1000 }), edit('other', 'move routine', 1, { y: 0, wait: 1000 }),
      { by: 'phone', do: 'restart', wait: 5000 }, edit('assistant', 'move routine', 2, { wait: 200, y: 0 }),
    ]),
  },
  {
    cause: 'the app is stopped between saving its copy and saving what of it is an edit: after the restart all of it counts as edited then, and goes over what others changed or deleted',
    issue: '#496',
    often: 3,
    beside: 2,
    kinds: ['edit lost', 'came back', 'unit', 'weight'],
    needs: [drop('stop')],
    run: runOf([link('phone', 'slow'), { by: 'phone', do: 'stop', at: 5, wait: 1000 }, edit('other', 'delete weigh-in'), unit('phone', true)]),
  },
  {
    cause: 'a note was made and deleted again before it was sent: that is sent as no edit at all, and what another device wrote there stays',
    issue: '#496',
    often: 1,
    beside: 2,
    kinds: ['came back'],
    needs: [run => change(run, s => s.what !== 'delete note' && s)],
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
  // Two sides that are not the same, and something said to be wrong as well: that is the one to explain.
  const worse = problems.filter(p => p.kind !== 'not the same')
  const kinds = [...new Set((worse.length ? worse : problems).map(p => p.kind))]
  const played = new Map([[JSON.stringify(run), false]])
  async function well(without) {
    const text = JSON.stringify(without)
    if (!played.has(text)) played.set(text, !(await play(without)).problems.some(p => kinds.includes(p.kind)))
    return played.get(text)
  }
  async function all(runs) {
    for (const one of runs) if (!(await well(one))) return false
    return true
  }
  // What another start of the apps put right (`late`) may also have been any of the others until then.
  const until = problems.flatMap(p => p.was ?? []).filter(kind => kind !== 'not the same')
  const has = (known, kind) => known.some(k => k.kinds.includes(kind))
  const covers = (...known) => kinds.every(kind => has(known, kind) || (kind === 'late' && until.length > 0 && until.every(k => has(known, k))))
  for (const known of KNOWN) if (covers(known) && (await all(known.needs.map(leaveOut => leaveOut(run))))) return known
  // Two of them in one run: what each needs is taken out.
  const fit = KNOWN.filter(k => k.kinds.some(kind => kinds.includes(kind) || until.includes(kind)))
  for (const known of fit)
    for (const other of fit)
      if (known !== other && covers(known, other) && (await all(known.needs.flatMap(a => other.needs.map(b => b(a(run))))))) return known
  // Three of them only beside a newer device: those runs are longer, and switch the unit more often.
  if (!run.newer) return null
  for (const [i, one] of fit.entries())
    for (const [j, two] of fit.entries())
      for (const three of i < j ? fit.slice(j + 1) : [])
        if (covers(one, two, three) && (await all(one.needs.flatMap(a => two.needs.flatMap(b => three.needs.map(c => c(b(a(run))))))))) return one
  return null
}
