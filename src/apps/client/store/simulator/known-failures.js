/* What the simulator finds in the sync as it is, by cause. There is none left since imports and resets go by the lists as
   well (#502, step 7b). One that is found and stays for now gets an entry in KNOWN: { cause, issue, step, kinds, needs, often,
   quick, run }, with its issue, the step that is to end it (`step`) and the shortest run that shows it, which has to go on
   failing. Once a change of the app puts it right, sync-simulator.test.jsx asks to take the entry out, and from then on that
   failure counts as a new one. Its run goes to put-right.js then.

   Whether a failed run is one of these is found out by playing it without what the cause needs: everything in `needs`
   (functions that answer the run without it) is left out in turn, and what was wrong has to be gone each time. `kinds` is all it may do. That is still
   coarse: a new fault that needs the same trouble hides behind it. So the long run also counts them (`often`: how many
   of the runs 1 to 3000 it was, `beside` a third device, and with `backups`), and the quick size takes them only in the runs that are
   named here (`quick`).
   A record that is gone though nobody deleted it may be one of these only where an import or a reset did it. */

const change = (run, f) => ({ ...run, steps: run.steps.map(f).filter(Boolean) })

/** The runs `often` is counted over: 1 to this. */
export const OFTEN_OF = 3000

// The narrower of two that could both be it comes first.
export const KNOWN = []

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
