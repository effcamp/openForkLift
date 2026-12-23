// #261: a note on a day you did not train. The helpers, and how two devices merge their notes.
import { describe, expect, it } from 'vitest'
import { DAY_NOTE_TAGS, DAY_NOTE_LABEL, DAY_NOTE_ICON, canNoteDay, canTagDay, dayNoteLine, dayNoteOf, excusedOn, readDayNote, withDayNote } from '@forklift/core/day-notes'
import { NOTE_MAX } from '@forklift/core/history'
import { buildReminderNotifications } from './mobile.ts'

const base = (over = {}) => ({
  unit: 'kg', week: {}, dayPlan: {}, workouts: [], routines: [], bodyweight: [], customEx: [], favEx: [],
  exWeights: {}, exNotes: {}, barWeights: {}, equipProfiles: [], gymCards: [], _ts: 0, ...over,
})

describe('day notes: reading and writing', () => {
  it('reads a quick pick, a text, or both; junk and cleared entries read as none', () => {
    expect(readDayNote({ tag: 'sick', _ts: 1 })).toEqual({ tag: 'sick', text: '' })
    expect(readDayNote({ text: '  Flight  ', _ts: 1 })).toEqual({ tag: null, text: 'Flight' })
    expect(readDayNote({ tag: 'travel', text: 'Lisbon' })).toEqual({ tag: 'travel', text: 'Lisbon' })
    expect(readDayNote({ tag: 'hungover', text: '   ' })).toBeNull()
    expect(readDayNote({ _ts: 5 })).toBeNull()
    for (const junk of [null, undefined, 'sick', 3, ['sick']]) expect(readDayNote(junk)).toBeNull()
    expect(readDayNote({ text: 'x'.repeat(NOTE_MAX + 50) }).text).toHaveLength(NOTE_MAX)
  })

  it('every quick pick has a label and an icon', () => {
    for (const k of DAY_NOTE_TAGS) { expect(DAY_NOTE_LABEL[k]).toBeTruthy(); expect(DAY_NOTE_ICON[k]).toBeTruthy() }
  })

  it('writes a stamped entry per day, and an empty note as a stamped clear', () => {
    const m = withDayNote({ '2026-10-01': { tag: 'rest', _ts: 3 } }, '2026-10-02', { tag: 'sick', text: ' flu ' }, 10)
    expect(m).toEqual({ '2026-10-01': { tag: 'rest', _ts: 3 }, '2026-10-02': { tag: 'sick', text: 'flu', _ts: 10 } })
    const cleared = withDayNote(m, '2026-10-02', { tag: null, text: '  ' }, 11)
    expect(cleared['2026-10-02']).toEqual({ _ts: 11 })
    expect(withDayNote(undefined, '2026-10-03', null, 12)).toEqual({ '2026-10-03': { _ts: 12 } })
    expect(dayNoteOf({ dayNotes: cleared }, '2026-10-02')).toBeNull()
    expect(excusedOn({ dayNotes: cleared }, '2026-10-01')).toBe(true)
    expect(excusedOn({}, '2026-10-01')).toBe(false)
  })

  it('any day takes a note; only today and earlier days take a quick pick', () => {
    expect(canNoteDay('2026-10-09')).toBe(true)
    expect(canNoteDay('2030-01-01')).toBe(true)
    expect(canNoteDay('nope')).toBe(false)
    expect(canTagDay('2026-10-09', '2026-10-09')).toBe(true)
    expect(canTagDay('2026-09-30', '2026-10-09')).toBe(true)
    expect(canTagDay('2026-10-10', '2026-10-09')).toBe(false)
    expect(canTagDay('nope', '2026-10-09')).toBe(false)
  })

  it('only a quick pick excuses a day; a line of text alone does not', () => {
    expect(excusedOn({ dayNotes: { '2026-10-01': { tag: 'sick', _ts: 1 } } }, '2026-10-01')).toBe(true)
    expect(excusedOn({ dayNotes: { '2026-10-01': { tag: 'travel', text: 'Lisbon', _ts: 1 } } }, '2026-10-01')).toBe(true)
    expect(excusedOn({ dayNotes: { '2026-10-01': { text: 'Dinner out', _ts: 1 } } }, '2026-10-01')).toBe(false)
  })

  it('reads as one line: the pick, the text, or both', () => {
    expect(dayNoteLine({ tag: 'sick', text: '' })).toBe('Sick')
    expect(dayNoteLine({ tag: null, text: 'Wedding' })).toBe('Wedding')
    expect(dayNoteLine({ tag: 'travel', text: 'Lisbon' }, s => s.toUpperCase())).toBe('TRAVELLING · Lisbon')
    expect(dayNoteLine(null)).toBe('')
  })
})


describe('the workout-day reminder on a noted day (mobile)', () => {
  it('skips today once it carries a note', () => {
    const S = base({ routines: [{ id: 'r', name: 'Push', ex: [] }], week: { 0: 'r', 1: 'r', 2: 'r', 3: 'r', 4: 'r', 5: 'r', 6: 'r' }, reminder: { on: true, time: '18:00' } })
    const now = new Date(2026, 9, 9, 9, 0)
    expect(buildReminderNotifications(S, now)[0].schedule.at.getDate()).toBe(9)
    const noted = { ...S, dayNotes: withDayNote({}, '2026-10-09', { tag: 'sick' }, 1) }
    expect(buildReminderNotifications(noted, now)[0].schedule.at.getDate()).toBe(10)
  })
})
