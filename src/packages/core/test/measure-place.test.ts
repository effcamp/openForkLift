import { describe, expect, it } from 'vitest'
import type { MediaRef } from '../media-refs.ts'
import { referencedHashes, uploadableFiles } from '../media-refs.ts'
import { keptPlace, PLACE_NOTE_MAX, setPlaceNote, setPlacePhoto, type PlaceState } from '../measure-place.ts'

const photo = (c: string): MediaRef => ({
  kind: 'image',
  hash: c.repeat(64),
  mime: 'image/webp',
  size: 2000,
  width: 1200,
  height: 1600,
  at: 1
})

describe('where the tape was', () => {
  it('has a picture and a note for each spot, each put there and taken away by itself', () => {
    const S: PlaceState = {}
    expect(keptPlace(S, 'waist')).toEqual({ photo: null, note: '' })
    setPlacePhoto(S, 'thighLeft', photo('a'), 5)
    setPlaceNote(S, 'thighLeft', '  15 cm above the kneecap ', 6)
    setPlaceNote(S, 'waist', 'At the navel', 7)
    expect(keptPlace(S, 'thighLeft')).toEqual({ photo: photo('a'), note: '15 cm above the kneecap' })
    expect(S.measureSpots?.thighLeft?._ts).toBe(6)
    setPlacePhoto(S, 'thighLeft', null, 8)
    expect(S.measureSpots?.thighLeft).toEqual({ note: '15 cm above the kneecap', _ts: 8 })
    setPlaceNote(S, 'thighLeft', ' ', 9)
    expect(S.measureSpots).toEqual({ waist: { note: 'At the navel', _ts: 7 } })
  })
  it('a note left as it is, is no edit', () => {
    const S: PlaceState = {}
    setPlaceNote(S, 'neck', '', 1)
    expect(S.measureSpots).toBeUndefined()
    setPlaceNote(S, 'neck', 'x'.repeat(300), 1)
    expect(keptPlace(S, 'neck').note).toHaveLength(PLACE_NOTE_MAX)
    setPlaceNote(S, 'neck', 'x'.repeat(PLACE_NOTE_MAX), 2)
    expect(S.measureSpots?.neck?._ts).toBe(1)
  })
  it('keeps what a newer version put there, and shows no file that is not a picture', () => {
    const S: PlaceState = { measureSpots: { hips: { m: { hash: 'nope' }, more: 1, _ts: 1 } as never } }
    expect(keptPlace(S, 'hips').photo).toBeNull()
    setPlaceNote(S, 'hips', 'Here', 2)
    expect(S.measureSpots?.hips).toEqual({ m: { hash: 'nope' }, more: 1, note: 'Here', _ts: 2 })
  })
  it('a picture that was replaced or removed is no longer needed', () => {
    const S: PlaceState = {}
    setPlacePhoto(S, 'waist', photo('a'), 1)
    setPlacePhoto(S, 'waist', photo('b'), 2)
    expect([...referencedHashes(S)]).toEqual(['b'.repeat(64)])
    setPlacePhoto(S, 'waist', null, 3)
    expect([...referencedHashes(S)]).toEqual([])
  })
  it('goes only to a server that says it keeps them', () => {
    const S = { avatar: { m: photo('c') }, measureSpots: { waist: { m: photo('a'), _ts: 1 } } }
    expect(uploadableFiles(S).map(f => f.hash[0])).toEqual(['c', 'a'])
    expect(uploadableFiles(S, { spots: false }).map(f => f.hash[0])).toEqual(['c'])
  })
})
