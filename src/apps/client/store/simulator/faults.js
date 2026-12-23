/* Faults put in on purpose, to see that the simulator finds them: a net that never fails says nothing. They sit
   between the app and the server, or under the app, so they hold for any inside of the sync. */

// One edit of the call, or none, dealt with apart from the rest, as `how` does; the answer of the rest is that of the call.
function but(server, asked, one, how) {
  const e = asked.edits.find(one)
  if (e) how(server, e)
  return server.exchange({ ...asked, edits: asked.edits.filter(x => x !== e) })
}

// With a good connection, unless a step says otherwise.
const backups = (steps, more) => ({ seed: 0, other: 'phone', page: 1000, skew: [0, 0], backups: true, steps: steps.map((s, i) => ({ n: i + 1, wait: 5000, by: 'phone', x: 0, y: 0, kg: 100, ...s })), ...more })
const change = f => text => { const S = JSON.parse(text); f(S); return JSON.stringify(S) }

/** By name: what is broken. `kind`: what the simulator has to say of it; `run`: where, if not in the first runs. */
export const FAULTS = {
  'an edit is taken for confirmed and dropped': {
    kind: 'edit lost',
    exchange: (server, asked) => but(server, asked, e => !e.deleted && e.at > 0, () => {}),
  },
  'an older edit wins': {
    kind: 'edit lost',
    exchange: (server, asked) => but(server, asked, e => e.at > 0 && server.recs.get(e.kind + ':' + e.id)?.at > e.at, (s, e) => s.write(e, s.recs.get(e.kind + ':' + e.id))),
  },
  'a record that is missing from what was sent is taken for a deletion': {
    kind: 'gone',
    exchange(server, asked) {
      const missing = asked.edits.length && [...server.recs.values()].find(r => r.kind === 'workout' && !r.deleted && !asked.edits.some(e => e.id === r.id))
      if (missing) server.write({ kind: missing.kind, id: missing.id, at: (missing.at ?? 0) + 1, deleted: true }, missing)
      return server.exchange(asked)
    },
  },
  'an edit takes something else with it': {
    kind: 'gone',
    edit(S) { S.workouts = S.workouts.slice(1) },
  },
  'a deletion comes back': {
    kind: 'came back',
    exchange: (server, asked) => but(server, asked, e => e.deleted, () => {}),
  },
  'a weight comes with the wrong unit': {
    kind: 'weight',
    exchange(server, asked) {
      const a = server.exchange(asked)
      return a.unit ? { ...a, unit: { ...a.unit, unit: 'kg' } } : a
    },
  },
  'the order of a list is not told': {
    kind: 'not the same',
    exchange(server, asked) {
      const a = server.exchange(asked)
      return { ...a, records: a.records.map(r => ({ ...r, ord: null, movedAt: null })) }
    },
  },
  'without a connection, a save says it is done and is not': {
    kind: 'edit lost',
    save: d => d.link === 'down',
    // It takes a stop before the edit is sent to see this one.
    run: {
      seed: 0, other: 'browser', page: 1000, skew: [0, 0],
      steps: [
        { n: 1, wait: 1000, by: 'other', do: 'link', to: 'down' },
        { n: 2, wait: 1000, by: 'other', do: 'edit', what: 'edit workout', x: 0, y: 0, kg: 100 },
        { n: 3, wait: 1000, by: 'other', do: 'restart' },
      ],
    },
  },
  '"Merge them in" replaces': {
    kind: 'gone',
    answer: a => (a === 'merge' ? 'replace' : a),
    run: backups([{ do: 'import', answer: 'merge' }]),
  },
  '"Replace anyway" merges': {
    kind: 'came back',
    answer: a => (a === 'replace' ? 'merge' : a),
    run: backups([{ do: 'import', answer: 'replace' }]),
  },
  'an import leaves out a workout of its backup': {
    kind: 'gone',
    file: change(S => { S.workouts.pop() }),
    run: backups([{ do: 'export' }, { do: 'edit', what: 'add workout' }, { do: 'import', x: 2, answer: 'replace' }]),
  },
  'an import takes the numbers of its backup for the other unit': {
    kind: 'weight',
    file: change(S => { S.unit = S.unit === 'lb' ? 'kg' : 'lb' }),
    run: backups([{ do: 'import', answer: 'merge' }]),
  },
  'an import does not say how many workouts it deletes': {
    kind: 'untrue',
    says: () => '',
    run: backups([{ do: 'import', answer: 'replace' }]),
  },
  'a reset leaves something': {
    kind: 'came back',
    reset: edit => edit(S => { S.exNotes = { bench: 'first note' } }),
    run: backups([{ do: 'reset' }]),
  },
  '"Add them" adds nothing': {
    kind: 'gone',
    answer: a => (a === 'add' ? 'keep' : a),
    run: backups([], { guest: { by: 'phone', answer: 'add', edits: [{ what: 'add workout', x: 0, y: 0, kg: 100 }] } }),
  },
}
