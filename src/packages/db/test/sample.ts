// A small gym profile document with one of every kind of record.
export const SAMPLE = {
  unit: 'kg',
  restSec: 90,
  targetW: null,
  theme: 'dark',
  reminder: { on: true, time: '18:00', tz: 'Europe/Zurich', nudge: true, tone: 'friendly' },
  week: { 1: ['r1'], 3: ['r2'] },
  workouts: [
    {
      id: 'w1',
      d: '2026-12-01',
      start: 1,
      end: 2,
      entries: [
        { id: 'bench', sets: [{ w: 80, r: 5 }] },
        { id: 'row', sets: [] },
        { id: 'bench', sets: [] }
      ]
    },
    { id: 'w2', d: '2026-12-03', entries: [] }
  ],
  routines: [
    { id: 'r2', name: 'Pull' },
    { id: 'r1', name: 'Push' }
  ],
  customEx: [{ id: 'c1', name: 'Landmine press' }],
  bodyweight: [
    {
      d: '2026-12-01',
      w: 81.4,
      t: 20,
      ins: [
        { id: 'a', d: '2026-12-01', at: '07:00', w: 81.4, t: 10 },
        { id: 'b', d: '2026-12-01', at: '21:00', w: 82, t: 20 }
      ]
    },
    { d: '2026-12-02', w: 81, t: 30, ins: [{ id: 'c', d: '2026-12-02', at: null, w: 81, t: 30 }] }
  ],
  measurements: [{ id: 'm1', d: '2026-12-01', waist: 84 }],
  gymCards: [{ id: 'g1', label: 'Gym', value: '123', fmt: 'qrcode' }],
  equipProfiles: [],
  programmes: { p1: { id: 'p1', name: '5/3/1' } },
  dayForm: { '2026-12-01': { sleep: 3, _ts: 1 } },
  dayNotes: { '2026-12-02': { tag: 'sick', text: 'Flu', _ts: 2 } },
  exWeights: { bench: { w: 80 } },
  plates: { kg: { 20: 2, _ts: 3 } },
  exNotes: {},
  active: { id: 'running' },
  _rev: 41
}
