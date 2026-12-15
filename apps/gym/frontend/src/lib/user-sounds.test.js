// The built-in sound each timer slot plays (Settings → Sound), and what a profile that still names
// a sound of one's own (cut) gets instead.
import { describe, expect, it } from 'vitest'
import { slotChoice, setSlot, toneFor, kindChoice, setKindSound } from './user-sounds.ts'

describe('the timer slots', () => {
  it('a slot plays the chosen one, the hold follows the rest until it has its own', () => {
    const s = { restSound: 'bell' }
    expect(slotChoice(s, 'hold')).toBe('bell')
    setSlot(s, 'rest', 'soft')
    expect(s.classicChime).toBe(false)
    expect(toneFor(s, 'rest')).toBe('soft')
    expect(toneFor(s, 'hold')).toBe('soft')
    setSlot(s, 'hold', 'whistle')
    expect(toneFor(s, 'hold')).toBe('whistle')
  })

  it('a sound of one\'s own, or anything unknown, plays the built-in one', () => {
    expect(toneFor({ restSound: 'u:gone' }, 'rest')).toBe('chime')
    expect(toneFor({ restSound: 'bell', holdSound: 'u:' + 'a'.repeat(64) }, 'hold')).toBe('bell')
    expect(toneFor({ restSound: 'bell', restSoundByKind: { work: 'u:s1' } }, 'rest', 'work')).toBe('bell')
  })
})

describe('a sound for each kind of rest (#165)', () => {
  it('a kind plays its own sound, else the rest’s', () => {
    const s = { restSound: 'bell' }
    expect(toneFor(s, 'rest', 'exercise')).toBe('bell')
    setKindSound(s, 'exercise', 'whistle')
    setKindSound(s, 'superset', 'soft')
    expect(kindChoice(s, 'exercise')).toBe('whistle')
    expect(toneFor(s, 'rest', 'exercise')).toBe('whistle')
    expect(toneFor(s, 'rest', 'work')).toBe('bell')
    expect(toneFor(s, 'hold', 'exercise')).toBe('bell')
    setKindSound(s, 'exercise', null)
    expect(s.restSoundByKind).toEqual({ superset: 'soft' })
    setKindSound(s, 'superset', null)
    expect('restSoundByKind' in s).toBe(false)
  })

  it('junk is ignored', () => {
    expect(kindChoice({ restSoundByKind: { work: 'kazoo' } }, 'work')).toBeNull()
    expect(kindChoice({ restSoundByKind: { work: 'u:gone' } }, 'work')).toBeNull()
    expect(kindChoice({ restSoundByKind: ['bell'] }, 'work')).toBeNull()
    expect(kindChoice({ restSoundByKind: { work: 'bell' } }, 'nap')).toBeNull()
  })
})
