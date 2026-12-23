/* What the simulator finds in the sync as it is, by cause. All that is left since the app syncs with the one call is about
   imports, resets and signing in (#502, step 7). One that is found gets an entry in KNOWN with its issue, the step that is to
   end it (`step`) and the shortest run that shows it, which has to go on
   failing: once a change of the app puts it right, sync-simulator.test.jsx asks to take the entry out, and from then on
   that failure counts as a new one.

   Whether a failed run is one of these is found out by playing it without what the cause needs: everything in `needs`
   is left out in turn, and what was wrong has to be gone each time. `kinds` is all it may do. That is still
   coarse: a new fault that needs the same trouble hides behind it. So the long run also counts them (`often`: how many
   of the runs 1 to 3000 it was, `beside` a third device, and with `backups`), and the quick size takes them only in the runs that are
   named here (`quick`).
   A record that is gone though nobody deleted it may be one of these only where an import or a reset did it. */

const change = (run, f) => ({ ...run, steps: run.steps.map(f).filter(Boolean) })

/** The runs `often` is counted over: 1 to this. */
export const OFTEN_OF = 3000

const without = f => run => change(run, s => (f(s) ? null : s))
const imports = without(s => s.do === 'import')
const badLinks = without(s => s.do === 'link' && s.to !== 'up')
/** What is sent arrives, and its answer too, however late. */
const nothingLost = run => change(run, s => (s.do === 'carry' ? { ...s, lost: false } : s.do === 'link' && s.to !== 'slow' ? { ...s, to: 'up' } : s))
const merges = s => s.do === 'import' && s.answer === 'merge'
/** Each reset gets through before anybody does anything else. */
const resetAtOnce = run => ({
  ...run,
  steps: run.steps.flatMap(s => (s.do === 'reset' ? [
    { ...s, do: 'link', to: 'up' }, ...Array.from({ length: 4 }, () => ({ ...s, wait: 200, do: 'carry', x: 0, lost: false })), { ...s, wait: 5000, do: 'open' }, { ...s, wait: 5000, do: 'sign in' }, { ...s, wait: 5000 }, { ...s, wait: 5000, do: 'open' }, { ...s, wait: 5000, do: 'open' },
  ] : [s])),
})

const closes = s => s.do === 'restart' || s.do === 'stop'

// The narrower of two that could both be it comes first.
export const KNOWN = [
  {
    cause: 'a reset or a replacing import that is closed before it got to the server does not know afterwards that it still has to be held against what the server has: what this device had not heard of comes back',
    issue: '#502',
    step: '7b',
    kinds: ['came back'],
    needs: [resetAtOnce, without(closes)],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: [{ n: 1, wait: 5000, by: 'phone', do: 'link', to: 'down' }, { n: 2, wait: 5000, by: 'other', do: 'edit', what: 'add workout', x: 0, y: 0, kg: 100 }, { n: 3, wait: 60000, by: 'phone', do: 'reset' }, { n: 4, wait: 5000, by: 'phone', do: 'restart' }, { n: 5, wait: 5000, by: 'phone', do: 'link', to: 'up' }] },
    quick: [], backups: 8,
  },
  {
    cause: 'an import without a connection, after a switch that only changed the label, passes that on as its own: the numbers another device converted meanwhile are left under the wrong unit',
    issue: '#470',
    step: '7b',
    kinds: ['weight'],
    needs: [imports, run => change(run, s => (s.do === 'unit' ? { ...s, convert: true } : s))],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: [{ n: 1, wait: 5000, by: 'phone', do: 'unit', convert: false, after: null }, { n: 2, wait: 60000, by: 'phone', do: 'link', to: 'down' }, { n: 3, wait: 5000, by: 'other', do: 'unit', convert: true, after: null }, { n: 4, wait: 5000, by: 'other', do: 'edit', what: 'add workout', x: 0, y: 0, kg: 100 }, { n: 5, wait: 100, by: 'phone', do: 'import', x: 1, answer: 'replace' }, { n: 6, wait: 20000, by: 'phone', do: 'link', to: 'up' }] },
    quick: [], backups: 0,
  },
  {
    cause: 'an import whose question got no answer from the server also deletes what came in from elsewhere while it was open',
    issue: '#502',
    step: '7b',
    kinds: ['gone'],
    needs: [imports, nothingLost],
    run: { seed: 285, other: 'phone', page: 2, skew: [-3600000, 0], backups: true, steps: [{ n: 4, wait: 200, by: 'phone', do: 'link', to: 'slow' }, { n: 13, wait: 20000, by: 'phone', do: 'carry', x: 24, lost: false }, { n: 14, wait: 20000, by: 'phone', do: 'import', x: 28, answer: 'replace', later: false }, { n: 20, wait: 200, by: 'phone', do: 'carry', x: 17, lost: true }, { n: 21, wait: 200, by: 'other', do: 'edit', what: 'add workout', x: 72, y: 10, kg: 110 }, { n: 22, wait: 2000, by: 'other', do: 'hide' }] },
    quick: [], backups: 3,
  },
  {
    cause: 'what this device sent before an import, and the server confirms only while that asks it, is not known to be replaced: a deletion takes away again what the backup brought back, and what was replaced comes back',
    issue: '#502',
    step: '7b',
    kinds: ['gone', 'came back', 'edit lost'],
    needs: [imports, badLinks],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: [{ n: 1, wait: 5000, by: 'phone', do: 'export' }, { n: 2, wait: 5000, by: 'phone', do: 'link', to: 'slow' }, { n: 3, wait: 5000, by: 'phone', do: 'edit', what: 'move routine', x: 1, y: 2, kg: 100 }, { n: 4, wait: 20000, by: 'phone', do: 'edit', what: 'delete workout', x: 0, y: 0, kg: 100 }, { n: 5, wait: 3000, by: 'phone', do: 'import', x: 2, answer: 'replace' }] },
    quick: [5], backups: 30,
  },
  {
    cause: 'a reset also deletes what was made or edited elsewhere after it, until this device next reads the server',
    issue: '#502',
    step: '7b',
    kinds: ['gone', 'edit lost', 'came back'],
    needs: [resetAtOnce],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: [{ n: 1, wait: 1000, by: 'other', do: 'reset' }, { n: 2, wait: 200, by: 'phone', do: 'edit', what: 'add workout', x: 0, y: 0, kg: 100 }] },
    quick: [], backups: 79,
  },
  {
    cause: '"Merge them in" also writes the routines that are not in the backup anew, over a later edit or deletion elsewhere that this device had not heard of',
    issue: '#502',
    step: '7b',
    kinds: ['edit lost', 'came back', 'weight'],
    needs: [without(merges)],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: [{ n: 1, wait: 1000, by: 'other', do: 'import', x: 0, answer: 'merge', later: true }, { n: 2, wait: 1000, by: 'assistant', do: 'edit', what: 'edit routine', x: 0, y: 0, kg: 100 }] },
    quick: [], backups: 18,
  },
  {
    cause: 'after a reset or an import, a device can go on with another note of the last switch of the unit than the server has',
    issue: '#502',
    step: '7b',
    kinds: ['last switch'],
    needs: [without(s => s.do === 'reset' || s.do === 'import')],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: [{ n: 1, wait: 1000, by: 'other', do: 'session ends' }, { n: 2, wait: 1000, by: 'other', do: 'reset' }, { n: 3, wait: 1000, by: 'phone', do: 'unit', convert: true, after: null }, { n: 4, wait: 1000, by: 'phone', do: 'unit', convert: true, after: null }] },
    quick: [], backups: 16,
  },
  {
    cause: 'while the question of an import is open, what this device sends back to a server put back to a backup counts as its own, and is deleted though the question did not name it',
    issue: '#502',
    step: '7b',
    kinds: ['gone', 'edit lost', 'came back'],
    needs: [without(s => s.do === 'put back'), imports],
    run: { seed: 172, other: 'browser', page: 5, skew: [0, 0], backups: true, steps: [{ wait: 2000, by: 'phone', do: 'import', x: 0, answer: 'replace', later: true, n: 1 }, { n: 9, wait: 20000, by: 'other', do: 'edit', what: 'add routine', x: 0, y: 77, kg: 97.5 }, { n: 10, wait: 60000, by: 'server', do: 'put back', old: false }, { n: 11, wait: 2000, by: 'other', do: 'edit', what: 'set rest time', x: 19, y: 70, kg: 152.5 }] },
    quick: [], backups: 4,
  },
  {
    cause: 'an import brings back the running workout of its backup though that is finished here: finished again it is in the history twice, and deleting one of the two deletes both',
    issue: '#502',
    step: '7b',
    kinds: ['runs again'],
    needs: [imports],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: [{ n: 1, wait: 1000, by: 'phone', do: 'edit', what: 'start workout', x: 0, y: 0, kg: 100 }, { n: 2, wait: 1000, by: 'phone', do: 'export' }, { n: 3, wait: 1000, by: 'phone', do: 'edit', what: 'finish workout', x: 0, y: 0, kg: 100 }, { n: 4, wait: 1000, by: 'phone', do: 'import', x: 2, answer: 'merge' }] },
    quick: [], backups: 3,
  },
  {
    cause: '"Keep profile as is" keeps nothing aside when only notes or a plan were made here before',
    issue: '#502',
    step: '7a',
    kinds: ['not kept'],
    needs: [run => ({ ...run, guest: undefined })],
    run: { seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, guest: { by: 'phone', answer: 'keep', edits: [{ what: 'write note', x: 1, y: 0, kg: 100 }] }, steps: [] },
    quick: [], backups: 17,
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
  const worse = problems.filter(p => p.kind !== 'not the same' && p.kind !== 'last switch')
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
  // Three of them only in the longer runs, where more goes on.
  if (!run.newer && !run.backups) return null
  for (const [i, one] of fit.entries())
    for (const [j, two] of fit.entries())
      for (const three of i < j ? fit.slice(j + 1) : [])
        if (covers(one, two, three) && (await all(one.needs.flatMap(a => two.needs.flatMap(b => three.needs.map(c => c(b(a(run))))))))) return one
  return null
}
