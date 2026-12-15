// Photographing a food label and reading it on this device (lib/ocr.worker.ts). The photo comes
// from the phone's own camera app, or is chosen; it is never stored or sent.
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { MOBILE } from './mobile.ts'
import type { LabelReading } from './label-parse.ts'
import type { Picture } from './ocr.ts'
import type { WorkerAnswer } from './ocr.worker.ts'

/** The longest side worth keeping: enough for small print, and a phone's photo is far larger. */
const PHOTO_MAX = 2400
/** A reading that takes this long is not coming. */
const GIVE_UP_MS = 60_000

/**
 * Deletes what Android's camera app leaves behind. Capacitor has it write to the app's own Pictures
 * folder, makes that file before the camera opens (so one is there after backing out too) and never
 * removes it. The app keeps no photos of its own there.
 */
async function sweepCamera(): Promise<void> {
  if (!MOBILE) return
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    const directory = Directory.External
    const { files } = await Filesystem.readdir({ path: 'Pictures', directory })
    for (const f of files)
      if (/^JPEG_\d{8}_\d{6}_\d+\.jpg$/.test(f.name))
        await Filesystem.deleteFile({ path: 'Pictures/' + f.name, directory })
  } catch {
    // no such folder yet, or the next photo's sweep gets it
  }
}

/**
 * Asks for a photo. Null when the person backed out, or refused the camera, which is then explained.
 * Call it from a tap: the browser insists.
 */
export function askPhoto(from: 'camera' | 'files'): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    if (from === 'camera') input.setAttribute('capture', 'environment')
    // Capacitor says nothing of a refused camera. The camera app covers this page; a refusal does not.
    let covered = false
    const onHidden = () => {
      if (document.visibilityState === 'hidden') covered = true
    }
    document.addEventListener('visibilitychange', onHidden)
    const answer = async () => {
      document.removeEventListener('visibilitychange', onHidden)
      const f = input.files?.[0]
      // into memory, because the file itself goes
      const photo = f ? new File([await f.arrayBuffer()], f.name, { type: f.type }) : null
      if (from === 'camera') await sweepCamera()
      if (MOBILE && from === 'camera' && !photo && !covered)
        useUI.getState().toast(t('Camera permission is needed to scan. Enable it in Settings.'))
      return photo
    }
    const done = () => {
      // an unreadable file is no photo
      void answer().then(resolve, () => resolve(null))
    }
    input.addEventListener('change', done, { once: true })
    input.addEventListener('cancel', done, { once: true })
    input.click()
  })
}

// A photo taken before the form is open (Track, an unknown barcode), for the form to read.
let waiting: File | null = null
export const keepPhoto = (f: File): void => {
  waiting = f
}
export const keptPhoto = (): File | null => waiting
/** Once the form has it. Apart from reading it, because a render may be started over. */
export const forgetPhoto = (): void => {
  waiting = null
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
