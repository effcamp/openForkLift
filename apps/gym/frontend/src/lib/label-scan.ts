// Photographing a food label and reading it on this device (lib/ocr.worker.ts). The photo comes
// from the phone's own camera app, or is chosen; it is never stored or sent.
import type { LabelReading } from './label-parse.ts'
import type { Picture } from './ocr.ts'
import type { WorkerAnswer } from './ocr.worker.ts'

/** The longest side worth keeping: enough for small print, and a phone's photo is far larger. */
const PHOTO_MAX = 2400
/** A reading that takes this long is not coming. */
const GIVE_UP_MS = 60_000

/** Asks for a photo. Null when the person backed out. Call it from a tap: the browser insists. */
export function askPhoto(from: 'camera' | 'files'): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    if (from === 'camera') input.setAttribute('capture', 'environment')
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => resolve(null), { once: true })
    input.click()
  })
}

// A photo taken before the form is open (Track, an unknown barcode), for the form to read.
let waiting: File | null = null
export const keepPhoto = (f: File): void => {
  waiting = f
}
export function takePhoto(): File | null {
  const f = waiting
  waiting = null
  return f
}

/** The photo's pixels, upright, no larger than they need to be. */
async function pixels(photo: Blob): Promise<Picture> {
  const bitmap = await createImageBitmap(photo)
  try {
    const k = Math.min(1, PHOTO_MAX / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * k)
    canvas.height = Math.round(bitmap.height * k)
    const c = canvas.getContext('2d', { willReadFrequently: true })
    if (!c) throw new Error('no canvas')
    c.imageSmoothingQuality = 'high'
    c.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const { data, width, height } = c.getImageData(0, 0, canvas.width, canvas.height)
    return { data, width, height }
  } finally {
    bitmap.close()
  }
}

/** Reads a label's photo. Null when there is no nutrition table in it; throws when it could not run. */
export async function readLabelPhoto(photo: Blob, signal: AbortSignal): Promise<LabelReading | null> {
  const picture = await pixels(photo)
  signal.throwIfAborted()
  // one worker per photo: the models take some 100 MB while loaded, for something done now and then
  const worker = new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise((resolve, reject) => {
      const stop = (why: string) => () => reject(new Error(why))
      setTimeout(stop('timeout'), GIVE_UP_MS)
      signal.addEventListener('abort', stop('aborted'), { once: true })
      worker.addEventListener('error', stop('worker'))
      worker.addEventListener('message', (e: MessageEvent<WorkerAnswer>) => {
        if ('error' in e.data) reject(new Error(e.data.error))
        else resolve(e.data.reading)
      })
      worker.postMessage(picture, [picture.data.buffer])
    })
  } finally {
    worker.terminate()
  }
}
