/* Faults put in on purpose, to see that the simulator finds them: a net that never fails says nothing. They sit
   between the app and the server, or under the app, so they hold for any inside of the sync. */

const recordOf = (server, c) => server.recs.get(c.kind + ':' + c.id)

/** By name: what is broken. `kind`: what the simulator has to say of it; `run`: where, if not in the first runs. */
export const FAULTS = {
  'an edit is answered with "ok" and dropped': {
    kind: 'edit lost',
    push(server, _d, changes) {
      return changes.flatMap((c, i) => {
        if (i || c.deleted) return server.applyChanges([c])
        const was = server.snapshot()
        const results = server.applyChanges([c])
        server.restore(was)
        return results
      })
    },
  },
  'an older edit wins': {
    kind: 'edit lost',
    push: (server, _d, changes) => changes.flatMap(c => server.applyChanges([{ ...c, baseVersion: recordOf(server, c)?.version ?? 0 }])),
  },
  'a record that is missing from what was sent is taken for a deletion': {
    kind: 'gone',
    push(server, _d, changes) {
      const missing = [...server.recs.values()].find(r => r.kind === 'workout' && !r.deleted && !changes.some(c => c.id === r.id))
      if (missing) server.write({ kind: missing.kind, id: missing.id, at: missing.at ?? 0, deleted: true }, missing)
      return server.applyChanges(changes)
    },
  },
  'an edit takes something else with it': {
    kind: 'gone',
    edit(S) { S.workouts = S.workouts.slice(1) },
  },
  'a deletion comes back': {
    kind: 'came back',
    push: (server, _d, changes) => changes.flatMap(c => (c.deleted ? [{ opId: c.opId, status: 'ok', version: c.baseVersion, seq: server.cursor() }] : server.applyChanges([c]))),
  },
  'a weight comes with the wrong unit': {
    kind: 'weight',
    pull: (_server, _d, got) => ({ ...got, records: got.records.map(r => ({ ...r, unit: 'kg' })) }),
  },
  'the order of a list is not told': {
    kind: 'never in step',
    pull: (_server, _d, got) => ({ ...got, records: got.records.map(r => ({ ...r, ord: null })) }),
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
}
