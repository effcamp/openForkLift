/* A camera's photo opened no larger than it is needed. A 50-megapixel JPEG opened whole takes a phone
 * some 270 MB; the browser's ImageDecoder can open one at an eighth, a quarter, ... of its size as it
 * reads it, which takes 76 MB and is quicker (docs/design/FOOD_DETAILS.md has the numbers). Where there
 * is no such decoder, or for another kind of picture, the caller opens it whole as before.
 *
 * Whether that decoder turns a photo the way it was held differs between versions, so the turn is taken
 * out of the bytes it gets and done here. */
import { imageDims, jpegTurn } from './media-sniff.ts'

export interface Upright {
  source: HTMLCanvasElement
  width: number
  height: number
}

/** The size in eighths a JPEG of `long` px is opened at to have `edge` px. */
export const eighths = (long: number, edge: number): number => Math.min(8, Math.max(1, Math.ceil((edge * 8) / long)))

/** How a canvas is turned before a picture of w × h (as stored) is drawn on it, by EXIF orientation. */
export const TURNS: Record<number, (w: number, h: number) => [number, number, number, number, number, number]> = {
  2: w => [-1, 0, 0, 1, w, 0],
  3: (w, h) => [-1, 0, 0, -1, w, h],
  4: (_, h) => [1, 0, 0, -1, 0, h],
  5: () => [0, 1, 1, 0, 0, 0],
  6: (_, h) => [0, 1, -1, 0, h, 0],
  7: (w, h) => [0, -1, -1, 0, h, w],
  8: w => [0, -1, 1, 0, 0, w]
}

/** A JPEG photo upright, with its long side at least `edge` px where it has them. Null when it has to be opened whole. */
export async function openSmall(photo: Blob, edge: number, doc = globalThis.document): Promise<Upright | null> {
  if (typeof globalThis.ImageDecoder !== 'function' || !doc) return null
  let decoder: ImageDecoder | null = null
  let frame: VideoFrame | null = null
  try {
    const bytes = new Uint8Array(await photo.arrayBuffer())
    const d = imageDims(bytes)
    if (!d || bytes[0] !== 0xff) return null
    const n = eighths(Math.max(d.width, d.height), edge)
    if (n === 8) return null
    const turn = jpegTurn(bytes)
    if (turn) bytes.set(turn.little ? [1, 0] : [0, 1], turn.at)
    decoder = new globalThis.ImageDecoder({
      data: bytes,
      type: 'image/jpeg',
      desiredWidth: Math.ceil((d.width * n) / 8),
      desiredHeight: Math.ceil((d.height * n) / 8)
    })
    frame = (await decoder.decode()).image
    const { displayWidth: w, displayHeight: h } = frame
    const swapped = !!turn && turn.value > 4
    const canvas = doc.createElement('canvas')
    canvas.width = swapped ? h : w
    canvas.height = swapped ? w : h
    const c = canvas.getContext('2d')
    if (!c) return null
    const by = turn && TURNS[turn.value]
    if (by) c.setTransform(...by(w, h))
    c.drawImage(frame, 0, 0)
    return { source: canvas, width: canvas.width, height: canvas.height }
  } catch {
    return null
  } finally {
    frame?.close()
    decoder?.close()
  }
}
