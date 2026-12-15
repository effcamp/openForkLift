// The arithmetic around the text models, with made-up pictures and answers. The models themselves
// run in the browser test (e2e/tests/label-scan.spec.ts).
import { describe, expect, it } from 'vitest'
import { decode, findBoxes, findInput, lineInput, readText, type Picture, type Quad, type Tensor } from './ocr.ts'
import { readLabel, tableArea } from './label-read.ts'

const picture = (width: number, height: number, at: (x: number, y: number) => number = () => 255): Picture => {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) data.fill(at(i % width, Math.floor(i / width)), i * 4, i * 4 + 4)
  return { data, width, height }
}
/** The finder's answer: likely text inside the given rectangles. */
const map = (w: number, h: number, ...rects: [number, number, number, number][]): Tensor => {
  const data = new Float32Array(w * h)
  for (const [x, y, rw, rh] of rects) for (let r = y; r < y + rh; r++) data.fill(0.9, r * w + x, r * w + x + rw)
  return { data, dims: [1, 1, h, w] }
}
/** The reader's answer for a text in an alphabet of its own letters. */
const spelled = (text: string, chars: string[], sure = 0.9): Tensor => {
  const kinds = chars.length + 2 // nothing, the characters, a space
  const data = new Float32Array((text.length * 2 + 1) * kinds)
  for (let s = 0; s <= text.length * 2; s++) {
    const i = s % 2 ? chars.indexOf(text[(s - 1) / 2] ?? '') : -1
    data[s * kinds + (s % 2 ? (i < 0 ? kinds - 1 : i + 1) : 0)] = sure
  }
  return { data, dims: [1, text.length * 2 + 1, kinds] }
}

describe('the finder', () => {
  it('takes a picture in steps of 32 pixels, no longer than 960', () => {
    expect(findInput(picture(1200, 2400)).dims).toEqual([1, 3, 960, 480])
    expect(findInput(picture(100, 40)).dims).toEqual([1, 3, 32, 96])
  })

  it('turns the likely pixels into boxes a little larger than them, in the picture’s own pixels', () => {
    const boxes = findBoxes(map(64, 64, [10, 10, 30, 6], [10, 40, 30, 6]), 128, 64)
    expect(boxes).toHaveLength(2)
    const [a, b, c] = boxes[0] as Quad
    expect(a[0]).toBeLessThan(20)
    expect(a[1]).toBeLessThan(10)
    expect(b[0]).toBeGreaterThan(80)
    expect(c[1]).toBeGreaterThan(16)
  })

  it('ignores specks and unlikely patches', () => {
    expect(findBoxes(map(64, 64, [5, 5, 2, 1]), 64, 64)).toEqual([])
    const faint = map(64, 64, [10, 10, 30, 6])
    expect(findBoxes({ ...faint, data: faint.data.map(v => v / 2) }, 64, 64)).toEqual([])
  })
})

describe('the reader', () => {
  it('takes a line 48 pixels high, and one that runs down the picture turned flat', () => {
    const p = picture(200, 200)
    expect(
      lineInput(p, [
        [0, 0],
        [100, 0],
        [100, 20],
        [0, 20]
      ]).dims
    ).toEqual([1, 3, 48, 240])
    expect(
      lineInput(p, [
        [0, 0],
        [20, 0],
        [20, 100],
        [0, 100]
      ]).dims
    ).toEqual([1, 3, 48, 240])
  })

  it('drops repeats and blanks, and keeps real double letters', () => {
    const chars = ['a', 'b']
    expect(decode(spelled('aab', chars), chars).text).toBe('aab')
    expect(decode(spelled('a b', chars), chars).text).toBe('a b')
    const held: Tensor = { data: Float32Array.from([0, 1, 0, 0, 1, 0, 1, 0, 0]), dims: [1, 3, 3] }
    expect(decode(held, chars)).toEqual({ text: 'a', score: 1 })
  })

  it('leaves out lines it is unsure of', async () => {
    const chars = ['a']
    const find = () => Promise.resolve(map(64, 64, [10, 10, 30, 6]))
    const read = (sure: number) => () => Promise.resolve(spelled('a', chars, sure))
    const p = picture(64, 64)
    expect((await readText(p, { find, read: read(0.9), chars })).map(b => b.text)).toEqual(['a'])
    expect(await readText(p, { find, read: read(0.3), chars })).toEqual([])
  })
})

describe('reading a label', () => {
  const lines = ['Calories 90', 'Fat 8 g', 'Protein 3 g', 'Sodium 65 mg']
  const chars = [...new Set(lines.join(''))].filter(c => c !== ' ')
  /** A finder that sees four lines of text, `size` long, in whatever it is given, and how often it looked. */
  const models = (size: number) => {
    const looked: (readonly number[])[] = []
    let n = 0
    return {
      looked,
      chars,
      find: (t: Tensor) => {
        looked.push(t.dims)
        const [, , h = 0, w = 0] = t.dims
        return Promise.resolve(
          map(w, h, ...lines.map((_, i): [number, number, number, number] => [10, 10 + i * 20, size, 8]))
        )
      },
      read: () => Promise.resolve(spelled(lines[n++ % lines.length] ?? '', chars))
    }
  }

  it('looks again, closer, at a table that is a small part of the photo', async () => {
    const m = models(80)
    const r = await readLabel(picture(1600, 1600), m)
    expect(m.looked).toHaveLength(2)
    expect(m.looked[0]).toEqual([1, 3, 960, 960])
    expect(m.looked[1]?.[2]).toBeLessThan(400)
    expect(r?.values).toEqual({ energy: 90, fat: 8, protein: 3, sodium: 65 })
  })

  it('reads a table that fills the photo once', async () => {
    const m = models(80)
    await readLabel(picture(100, 100), m)
    expect(m.looked).toHaveLength(1)
  })

  it('needs a few of a table’s words before it looks closer', () => {
    const quad: Quad = [
      [0, 0],
      [10, 0],
      [10, 5],
      [0, 5]
    ]
    expect(tableArea([{ text: 'Sugar', score: 1, quad }], { width: 100, height: 100 })).toBeNull()
  })
})
