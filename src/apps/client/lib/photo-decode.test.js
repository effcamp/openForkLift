// The parts of opening a photo small that need no browser: how small, and which way up. That the turned
// picture is the one a browser shows was checked in Chromium for all eight (docs/design/FOOD_DETAILS.md).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TURNS, eighths, openSmall } from './photo-decode.ts'
import { jpegTurn } from './media-sniff.ts'
import { bytes, fill, jpeg } from './media-samples.test-util.js'

/** A JPEG held some way, its EXIF written by either kind of camera. */
const held = (turn, little, w = 4000, h = 3000) => {
  const u16 = n => (little ? [n & 255, n >> 8] : [n >> 8, n & 255])
  const u32 = n => (little ? [n, 0, 0, 0] : [0, 0, 0, n])
  const tiff = bytes(little ? 'II' : 'MM', u16(42), u32(8), u16(2), u16(0x0110), u16(3), u32(1), u16(7), u16(0), u16(0x0112), u16(3), u32(1), u16(turn), u16(0), u32(0))
  const plain = jpeg(w, h)
  return bytes(plain.subarray(0, 2), [0xff, 0xe1], [0, 8 + tiff.length], 'Exif', [0, 0], tiff, plain.subarray(2))
}

describe('which way a photo was held', () => {
  it('is read from both byte orders, with the place it stands at', () => {
    for (const little of [true, false]) {
      const b = held(6, little)
      const t = jpegTurn(b)
      expect(t).toMatchObject({ value: 6, little })
      expect(b[t.at + (little ? 0 : 1)]).toBe(6)
    }
  })
  it('is nothing for one stored upright, without EXIF, or cut short', () => {
    expect(jpegTurn(held(1, true))).toBeNull()
    expect(jpegTurn(jpeg())).toBeNull()
    expect(jpegTurn(held(6, true).subarray(0, 30))).toBeNull()
    expect(jpegTurn(fill(40))).toBeNull()
  })
  it('puts every corner inside the turned picture', () => {
    const w = 40, h = 30
    for (const [turn, by] of Object.entries(TURNS)) {
      const [a, b, c, d, e, f] = by(w, h)
      const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f])
      const [W, H] = turn > 4 ? [h, w] : [w, h]
      expect(corners.map(p => p.join()).sort(), turn).toEqual([[0, 0], [W, 0], [0, H], [W, H]].map(p => p.join()).sort())
    }
  })
})

describe('openSmall', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('asks for no more than is needed', () => {
    expect(eighths(8160, 1600)).toBe(2)
    expect(eighths(4000, 1600)).toBe(4)
    expect(eighths(4000, 2400)).toBe(5)
    expect(eighths(1600, 1600)).toBe(8)
    expect(eighths(1000, 1600)).toBe(8)
  })
  const doc = drawn => ({ createElement: () => ({ width: 0, height: 0, getContext: () => ({ setTransform: (...m) => drawn.push(m), drawImage: () => drawn.push('drawn') }) }) })
  it('opens it at that size, with the turn taken out of what the decoder gets and done here', async () => {
    const asked = [], drawn = [], close = vi.fn()
    vi.stubGlobal('ImageDecoder', function (init) {
      asked.push({ ...init, turn: jpegTurn(init.data) })
      this.decode = async () => ({ image: { displayWidth: init.desiredWidth, displayHeight: init.desiredHeight, close } })
      this.close = close
    })
    const r = await openSmall(new Blob([held(6, true, 8000, 6000)]), 1600, doc(drawn))
    expect(asked).toMatchObject([{ type: 'image/jpeg', desiredWidth: 2000, desiredHeight: 1500, turn: null }])
    expect(r).toMatchObject({ width: 1500, height: 2000 })
    expect(drawn).toEqual([[0, 1, -1, 0, 1500, 0], 'drawn'])
    expect(close).toHaveBeenCalledTimes(2)
  })
  it('leaves it to the caller without such a decoder, for a small one, and when it fails', async () => {
    const photo = new Blob([jpeg(4000, 3000)])
    expect(await openSmall(photo, 1600, doc([]))).toBeNull()
    vi.stubGlobal('ImageDecoder', function () { throw new Error('no') })
    expect(await openSmall(photo, 1600, doc([]))).toBeNull()
    expect(await openSmall(new Blob([jpeg(1200, 900)]), 1600, doc([]))).toBeNull()
  })
})
