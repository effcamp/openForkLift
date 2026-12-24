// Photographing a food or supplement label and reading it on this device (lib/ocr.worker.ts). The photo comes
// from the phone's own camera app, or is chosen; it is never stored or sent. Android may close this
// app while the camera is open, to give it the memory: resumeScan picks up from there.
import * as z from 'zod/mini'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { openSmall } from './photo-decode.ts'
import { MOBILE } from './mobile.ts'
import { readStored } from './stored.ts'
import type { Picture } from './ocr.ts'
import type { OwnFoodForm } from './own-food.ts'
import { CATEGORIES, FORMS, type SupplementFormValues } from './supplements.ts'
import type { Readings, WorkerAnswer, WorkerJob } from './ocr.worker.ts'

/** The longest side worth keeping: enough for small print, and a phone's photo is far larger. */
const PHOTO_MAX = 2400
/** A reading that takes this long is not coming. */
const GIVE_UP_MS = 60_000
/** An app opened this long after the camera was is not coming back from it. */
const RESUME_MS = 10 * 60_000

const size = z.nullable(z.number())
const LeftForm = z.object({
  name: z.string(),
  brand: z.string(),
  category: z.string(),
  basisUnit: z.enum(['g', 'ml']),
  per: z.enum(['100', 'serving']),
  values: z.record(z.string(), size),
  servingLabel: z.string(),
  servingSize: size,
  packageSize: size,
  barcode: z.nullable(z.string())
})
const LeftSupplement = z.object({
  brand: z.string(),
  name: z.string(),
  category: z.enum(CATEGORIES),
  form: z.enum(FORMS),
  servingQuantity: size,
  servingUnit: z.string(),
  servingWeightG: size,
  barcode: z.string(),
  ingredients: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      amount: size,
      unit: z.string(),
      amountBasis: z.enum(['nutrient', 'compound', 'ingredient']),
      nutrientCode: z.string(),
      compoundId: z.string()
    })
  )
})
/** A food's page (views/FoodDetails.tsx): the note as typed. */
const LeftNote = z.object({ note: z.string() })
/** What is typed in the form a photo is for. */
export type Typed = OwnFoodForm | SupplementFormValues | z.infer<typeof LeftNote>
/** Where a photo was asked for: the form's address, when, and what was typed in it so far. */
const Left = z.object({
  to: z.string().check(z.startsWith('/')),
  at: z.number(),
  form: z.nullable(z.union([LeftForm, LeftSupplement, LeftNote]))
})
const LEFT = 'forklift_label_scan'

function noteLeft(to: string, form: Typed | null): void {
  try {
    localStorage.setItem(LEFT, JSON.stringify({ to, at: Date.now(), form }))
  } catch {
    // storage blocked: a scan cut short is then lost, as before
  }
}
function dropLeft(): void {
  try {
    localStorage.removeItem(LEFT)
  } catch {
    // storage blocked
  }
}

/**
 * Runs what covers the app with another one (the scanner, and the gallery behind it), with what is typed at
 * `to` kept should Android close the app meanwhile (resumeScan).
 */
export async function keepingTyped<T>(to: string, form: Typed, run: () => Promise<T>): Promise<T> {
  if (MOBILE) noteLeft(to, form)
  try {
    return await run()
  } finally {
    dropLeft()
  }
}

const CAMERA_FILE = /^JPEG_\d{8}_\d{6}_\d+\.jpg$/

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
      if (CAMERA_FILE.test(f.name)) await Filesystem.deleteFile({ path: 'Pictures/' + f.name, directory })
  } catch {
    // no such folder yet, or the next photo's sweep gets it
  }
}

/** The photo the camera app saved since `since`, for a page that was gone when it did. */
async function savedPhoto(since: number): Promise<File | null> {
  try {
    const [{ Filesystem, Directory }, { Capacitor }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/core')
    ])
    const { files } = await Filesystem.readdir({ path: 'Pictures', directory: Directory.External })
    // backing out leaves an empty file; the file system may keep whole seconds only
    const [last] = files
      .filter(f => CAMERA_FILE.test(f.name) && f.size > 0 && f.mtime >= since - 1000)
      .sort((a, b) => b.mtime - a.mtime)
    if (!last) return null
    const r = await fetch(Capacitor.convertFileSrc(last.uri))
    return r.ok ? new File([await r.arrayBuffer()], last.name, { type: 'image/jpeg' }) : null
  } catch {
    return null
  }
}

/**
 * Before the app draws: when Android closed it while a photo was being taken or chosen, opens the
 * form it was for, with the camera's photo and what was typed. Otherwise the app starts on Home.
 */
export async function resumeScan(): Promise<void> {
  if (!MOBILE) return
  const left = readStored(Left, LEFT)
  dropLeft()
  if (!left) return
  if (Math.abs(Date.now() - left.at) < RESUME_MS) {
    kept = { photo: await savedPhoto(left.at), form: left.form, to: left.to }
    history.replaceState(null, '', '#' + left.to)
  }
  await sweepCamera()
}

/**
 * Asks for a photo. Null when the person backed out, or refused the camera, which is then explained.
 * Call it from a tap: the browser insists. `to` is the form the photo is for, and `form` what is
 * typed in it, should the app be closed meanwhile (resumeScan).
 */
export function askPhoto(from: 'camera' | 'files', to: string, form: Typed | null = null): Promise<File | null> {
  return new Promise(resolve => {
    if (MOBILE) noteLeft(to, form)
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
        useUI.getState().toast(t('ForkLift may not use the camera. You can allow it in the phone’s settings.'))
      return photo
    }
    const done = () => {
      dropLeft()
      // an unreadable file is no photo
      void answer().then(resolve, () => resolve(null))
    }
    input.addEventListener('change', done, { once: true })
    input.addEventListener('cancel', done, { once: true })
    input.click()
  })
}

// What the form starts with: a photo taken before it was open (Track, an unknown barcode), and what
// was typed before the app was closed (resumeScan).
interface Kept {
  photo: File | null
  form: Typed | null
  /** the address it is for alone; null for the form opened next */
  to: string | null
}
const NOTHING: Kept = { photo: null, form: null, to: null }
let kept = NOTHING
export const keepPhoto = (photo: File): void => {
  kept = { photo, form: null, to: null }
}
/** Never another page's: the one it is for may have failed to open, and is opened again. */
export const keptScan = (): Kept => (kept.to === null || location.hash === '#' + kept.to ? kept : NOTHING)
export function keptFood(): OwnFoodForm | null {
  const { form } = keptScan()
  return form && 'basisUnit' in form ? form : null
}
export function keptSupplement(): SupplementFormValues | null {
  const { form } = keptScan()
  return form && 'ingredients' in form ? form : null
}
export function keptNote(): string | null {
  const { form } = keptScan()
  return form && 'note' in form ? form.note : null
}
/** Once the form has it. Apart from reading it, because a render may be started over. */
export const forgetScan = (): void => {
  if (keptScan() === kept) kept = NOTHING
}

/** The photo's pixels, upright, no larger than they need to be. */
async function pixels(photo: Blob): Promise<Picture> {
  const small = await openSmall(photo, PHOTO_MAX)
  const bitmap = small ? null : await createImageBitmap(photo)
  const from = small?.source ?? bitmap
  if (!from) throw new Error('no picture')
  try {
    const k = Math.min(1, PHOTO_MAX / Math.max(from.width, from.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(from.width * k)
    canvas.height = Math.round(from.height * k)
    const c = canvas.getContext('2d', { willReadFrequently: true })
    if (!c) throw new Error('no canvas')
    c.imageSmoothingQuality = 'high'
    c.drawImage(from, 0, 0, canvas.width, canvas.height)
    const { data, width, height } = c.getImageData(0, 0, canvas.width, canvas.height)
    return { data, width, height }
  } finally {
    bitmap?.close()
  }
}

/** Reads a label's photo. Null when there is nothing of the kind in it; throws when it could not run. */
export async function readLabelPhoto<K extends keyof Readings>(
  photo: Blob,
  of: K,
  signal: AbortSignal
): Promise<Readings[K] | null> {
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
        else resolve(e.data.reading as Readings[K] | null)
      })
      worker.postMessage({ picture, of } satisfies WorkerJob, [picture.data.buffer])
    })
  } finally {
    worker.terminate()
  }
}
