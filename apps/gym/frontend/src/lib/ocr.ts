// Reads the text in a picture with PaddleOCR's small models (PP-OCRv5 mobile, Apache-2.0): one finds
// the lines of text, the other reads each line. All of it runs on this device; the picture goes
// nowhere. This file is the arithmetic around the two models and knows nothing of who runs them
// (lib/ocr-engine.ts does, with ONNX Runtime), so it runs in Node for the tests.
//
// The steps and numbers are PaddleOCR's own (the models' inference.yml): DBPostProcess for the
// finder, CTCLabelDecode for the reader.

// oxlint-disable typescript/no-non-null-assertion -- arithmetic on arrays, every index within their size

/** Pixels as a canvas gives them: RGBA, row by row. */
export interface Picture {
  data: Uint8ClampedArray
  width: number
  height: number
}
export interface Tensor {
  data: Float32Array
  dims: readonly number[]
}
export type Model = (input: Tensor) => Promise<Tensor>
export interface OcrModels {
  find: Model
  read: Model
  /** The reader's characters, in the order it numbers them (0 is "nothing here"). */
  chars: readonly string[]
}

type Point = [x: number, y: number]
/** Four corners, clockwise from the line's own top left. */
export type Quad = [Point, Point, Point, Point]
/** A piece of text, where it is in the picture, and how sure the reader is (0 to 1). */
export interface TextBox {
  text: string
  score: number
  quad: Quad
}

/** The finder's input is at most this long: smaller is faster, larger finds smaller print. */
const FIND_MAX = 960
const MEAN = [0.485, 0.456, 0.406] as const
const STD = [0.229, 0.224, 0.225] as const
const PIXEL_MIN = 0.3
const BOX_MIN = 0.6
const UNCLIP = 1.5
const LINE_H = 48
const LINE_MAX_W = 1600
const TEXT_MIN = 0.5

/** One colour of the picture at a point between pixels. c: 0 red, 1 green, 2 blue. */
function sample(p: Picture, x: number, y: number, c: number): number {
  const cx = Math.min(Math.max(x, 0), p.width - 1)
  const cy = Math.min(Math.max(y, 0), p.height - 1)
  const x0 = Math.floor(cx)
  const y0 = Math.floor(cy)
  const x1 = Math.min(x0 + 1, p.width - 1)
  const y1 = Math.min(y0 + 1, p.height - 1)
  const fx = cx - x0
  const fy = cy - y0
  const at = (px: number, py: number) => p.data[(py * p.width + px) * 4 + c]!
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy
}

/** The picture as the finder takes it: sides a multiple of 32, blue-green-red, normalised. */
export function findInput(p: Picture, max = FIND_MAX): Tensor {
  const k = Math.min(1, max / Math.max(p.width, p.height))
  const w = Math.max(32, Math.round((p.width * k) / 32) * 32)
  const h = Math.max(32, Math.round((p.height * k) / 32) * 32)
  const data = new Float32Array(3 * w * h)
  const sx = p.width / w
  const sy = p.height / h
  for (let c = 0; c < 3; c++)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        data[(c * h + y) * w + x] =
          (sample(p, (x + 0.5) * sx - 0.5, (y + 0.5) * sy - 0.5, 2 - c) / 255 - MEAN[c]!) / STD[c]!
  return { data, dims: [1, 3, h, w] }
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

/** The outline of a set of points (Andrew's monotone chain). */
function hull(points: Point[]): Point[] {
  const ps = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: Point[]) => {
    const out: Point[] = []
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop()
      out.push(p)
    }
    out.pop()
    return out
  }
  return ps.length < 3 ? ps : [...half(ps), ...half([...ps].reverse())]
}

interface Rect {
  cx: number
  cy: number
  w: number
  h: number
  /** the direction of `w` */
  ux: number
  uy: number
}

/** The smallest rectangle, at any angle, around an outline. */
function tightRect(outline: Point[]): Rect | null {
  let best: Rect | null = null
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!
    const b = outline[(i + 1) % outline.length]!
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (!len) continue
    const ux = (b[0] - a[0]) / len
    const uy = (b[1] - a[1]) / len
    let [minU, maxU, minV, maxV] = [Infinity, -Infinity, Infinity, -Infinity]
    for (const [x, y] of outline) {
      const u = x * ux + y * uy
      const v = y * ux - x * uy
      minU = Math.min(minU, u)
      maxU = Math.max(maxU, u)
      minV = Math.min(minV, v)
      maxV = Math.max(maxV, v)
    }
    const w = maxU - minU
    const h = maxV - minV
    if (best && w * h >= best.w * best.h) continue
    const u = (minU + maxU) / 2
    const v = (minV + maxV) / 2
    best = { cx: u * ux - v * uy, cy: u * uy + v * ux, w, h, ux, uy }
  }
  return best
}

/** The corners of a rectangle, from the one nearest the picture's top left, clockwise. */
function corners(r: Rect): Quad {
  const at = (u: number, v: number): Point => [
    r.cx + (u * r.w * r.ux) / 2 - (v * r.h * r.uy) / 2,
    r.cy + (u * r.w * r.uy) / 2 + (v * r.h * r.ux) / 2
  ]
  const ps = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)]
  let first = 0
  for (let i = 1; i < 4; i++) if (ps[i]![0] + ps[i]![1] < ps[first]![0] + ps[first]![1]) first = i
  return [0, 1, 2, 3].map(i => ps[(first + i) % 4]!) as Quad
}

/** The lines of text in the finder's answer (how likely each pixel is text), in the picture's pixels. */
export function findBoxes(map: Tensor, width: number, height: number): Quad[] {
  const h = map.dims[2]!
  const w = map.dims[3]!
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  const out: Quad[] = []
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || map.data[start]! <= PIXEL_MIN) continue
    // one blob of text pixels: its likelihood, and the ends of each of its rows, which hold its outline
    let sum = 0
    let count = 0
    const ends = new Map<number, [number, number]>()
    seen[start] = 1
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      const y = (i - x) / w
      sum += map.data[i]!
      count++
      const row = ends.get(y)
      if (!row) ends.set(y, [x, x])
      else {
        row[0] = Math.min(row[0], x)
        row[1] = Math.max(row[1], x)
      }
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          const n = ny * w + nx
          if (seen[n] || map.data[n]! <= PIXEL_MIN) continue
          seen[n] = 1
          stack.push(n)
        }
    }
    if (sum / count < BOX_MIN) continue
    const edge: Point[] = []
    for (const [y, [a, b]] of ends) edge.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1])
    const r = tightRect(hull(edge))
    if (!r || Math.min(r.w, r.h) < 3) continue
    // the model marks the middle of a line: grow it back to the whole letters
    const grow = (r.w * r.h * UNCLIP) / (2 * (r.w + r.h))
    const q = corners({ ...r, w: r.w + 2 * grow, h: r.h + 2 * grow })
    out.push(q.map(([x, y]): Point => [(x * width) / w, (y * height) / h]) as Quad)
  }
  return out
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** One line cut out of the picture, upright and 48 pixels high, as the reader takes it. */
export function lineInput(p: Picture, quad: Quad): Tensor {
  // text running up or down the picture is turned to lie flat
  const tall = dist(quad[0], quad[3]) >= dist(quad[0], quad[1]) * 1.5
  const [a, b, , d] = tall ? [quad[1], quad[2], quad[3], quad[0]] : quad
  const w = Math.min(LINE_MAX_W, Math.max(LINE_H / 2, Math.round((LINE_H * dist(a, b)) / Math.max(1, dist(a, d)))))
  const data = new Float32Array(3 * LINE_H * w)
  for (let y = 0; y < LINE_H; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      const v = (y + 0.5) / LINE_H
      const px = a[0] + u * (b[0] - a[0]) + v * (d[0] - a[0]) - 0.5
      const py = a[1] + u * (b[1] - a[1]) + v * (d[1] - a[1]) - 0.5
      for (let c = 0; c < 3; c++) data[(c * LINE_H + y) * w + x] = sample(p, px, py, 2 - c) / 127.5 - 1
    }
  return { data, dims: [1, 3, LINE_H, w] }
}

/** The reader's answer as text: the likeliest character at each step, repeats and blanks dropped. */
export function decode(out: Tensor, chars: readonly string[]): { text: string; score: number } {
  const steps = out.dims[1]!
  const kinds = out.dims[2]!
  let text = ''
  let sum = 0
  let n = 0
  let last = 0
  for (let s = 0; s < steps; s++) {
    let best = 0
    for (let k = 1; k < kinds; k++) if (out.data[s * kinds + k]! > out.data[s * kinds + best]!) best = k
    if (best && best !== last) {
      text += chars[best - 1] ?? ' '
      sum += out.data[s * kinds + best]!
      n++
    }
    last = best
  }
  return { text, score: n ? sum / n : 0 }
}

/** All the text in a picture. Lines the reader is unsure of are left out. */
export async function readText(p: Picture, m: OcrModels): Promise<TextBox[]> {
  const boxes = findBoxes(await m.find(findInput(p)), p.width, p.height)
  const out: TextBox[] = []
  for (const quad of boxes) {
    const r = decode(await m.read(lineInput(p, quad)), m.chars)
    if (r.text.trim() && r.score >= TEXT_MIN) out.push({ ...r, quad })
  }
  return out
}
