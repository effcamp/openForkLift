/* A profile picture of one's own (Settings → Account, v1.4.5; asked for on Discord by dreeper999).
 *
 *   S.avatar = { m }            m: a MediaRef of kind 'image', a 256 px square this device encoded
 *   S.avatar = { preset: id }   one of AVATAR_PRESETS, a ForkLift icon on the accent's tint
 *   (absent)                    the first letter of the name, as before
 *
 * The bytes never go into the state: it is one document every device downloads whole, and the
 * server rewrites it on every save. The picture lives where every other photo of the profile does,
 * in the device's media store (lib/media-store.ts), and signed in on the server under the profile's
 * own uploads folder (src/services/api/media.ts, whose GC keeps state.avatar.m). Only the hash travels in the
 * state, so the picture follows the account to every device, and the stamped settings merge
 * (core/sync-merge.ts stampEdits) keeps the one set last. A server that does not say it keeps
 * avatars (media.avatar in system.config), or one with uploads off, never gets the file: the
 * picture stays on the device that has it, and the others show the letter.
 *
 * Nobody but the account sees it: GET /api/media/{hash} only ever looks in the caller's own folder,
 * and the admin's views of a profile carry no media refs at all.
 *
 * Nothing leaves the device as it was picked. The photo is decoded and drawn on a canvas twice
 * (once into a working copy at most WORK_EDGE px, once into the square), and the square is encoded
 * as WebP, or JPEG where the browser cannot write WebP. A canvas has no EXIF, GPS or camera details
 * to give back, and hasImageMetadata checks the bytes anyway before anything is stored.
 */
import { sniffKind, imageDims } from './media-sniff.ts'
import { normalizeMediaRef } from '@forklift/core/media-refs'
import { sha256Hex } from './sha256.ts'
import { MB, MAX_PHOTO_MP, DEFAULT_LIMITS } from './media-limits.ts'
import { MediaError, decodeImage, encodeImage } from './media-ingest.ts'
import type { Decoded } from './media-ingest.ts'
import type { MediaRef } from '@forklift/core/media-refs'

/** A built-in picture. */
export interface AvatarPreset {
  id: string
  icon: string
  emoji: string
}
/** The picture as it may be shown: a photo, or a built-in one. */
export type Avatar = { type: 'photo'; m: MediaRef } | ({ type: 'preset' } & AvatarPreset)
/** A picked photo, opened for the crop: a working canvas. */
export type AvatarPic = Decoded
/** The picture's centre offset from the viewport's centre (CSS px), and the zoom over cover. */
export interface Crop {
  x: number
  y: number
  zoom: number
}
type Size = Pick<Decoded, 'width' | 'height'>
type Draft = { avatar?: unknown }

export const AVATAR_EDGE = 256 // px, the stored square
export const AVATAR_MAX_BYTES = 32 * 1024 // the stored file; a 256 px face is 8 to 20 KB as WebP
export const WORK_EDGE = 1280 // px, the working copy the crop step draws from
export const ZOOM_MAX = 4

// Built-in pictures for people who would rather not use a photo: ForkLift's icon, or the emoji
// with Settings → Icons on emoji (components/Glyph.tsx).
export const AVATAR_PRESETS: readonly AvatarPreset[] = [
  { id: 'lifter', icon: 'figureStrength', emoji: '🏋️' },
  { id: 'arm', icon: 'arm', emoji: '💪' },
  { id: 'kettlebell', icon: 'kettlebell', emoji: '🔔' },
  { id: 'runner', icon: 'figureRun', emoji: '🏃' },
  { id: 'flame', icon: 'flame', emoji: '🔥' },
  { id: 'bolt', icon: 'bolt', emoji: '⚡' },
  { id: 'rocket', icon: 'rocket', emoji: '🚀' },
  { id: 'crown', icon: 'crown', emoji: '👑' },
  { id: 'heart', icon: 'heart', emoji: '❤️' },
  { id: 'moon', icon: 'moon', emoji: '🌙' },
  { id: 'smile', icon: 'smile', emoji: '🙂' },
  { id: 'trophy', icon: 'trophy', emoji: '🏆' }
]
const PRESET: Partial<Record<string, AvatarPreset>> = Object.fromEntries(AVATAR_PRESETS.map(p => [p.id, p]))

/** The profile's picture as it may be shown: { type: 'photo', m } | { type: 'preset', ...preset } | null. */
export function avatarOf(S: unknown): Avatar | null {
  const a: unknown = S && typeof S === 'object' ? (S as Draft).avatar : null
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null
  const { m: raw, preset } = a as { m?: unknown; preset?: unknown }
  if (raw) {
    const m = normalizeMediaRef(raw)
    return m && m.kind === 'image' ? { type: 'photo', m } : null
  }
  const p = typeof preset === 'string' ? PRESET[preset] : undefined
  if (p) return { type: 'preset', ...p }
  return null
}

/** The letter shown without a picture (or while it cannot load): the name's first character. */
export function initialOf(name: unknown): string | null {
  const s = String(name ?? '').trim()
  if (!s) return null
  // Not blank, so it has a first character.
  const first = Array.from(s)[0] as string
  return first.toLocaleUpperCase()
}

export function setAvatarPhoto(s: Draft, m: MediaRef): void {
  s.avatar = { m }
}
export function setAvatarPreset(s: Draft, id: string): void {
  if (PRESET[id]) s.avatar = { preset: id }
}
export function clearAvatar(s: Draft): void {
  delete s.avatar
}

/** A backup's avatar through the same gate as everywhere else (lib/backup-media.ts); mutates. */
export function sanitizeAvatar<T>(state: T): T {
  if (!state || typeof state !== 'object' || !('avatar' in state)) return state
  const s = state as Draft
  const a = avatarOf(state)
  if (!a) delete s.avatar
  else s.avatar = a.type === 'photo' ? { m: a.m } : { preset: a.id }
  return state
}

/* ---------------------------------------------------------------- the crop */
/* The crop step shows the picture in a square viewport of `view` CSS px, covering it at zoom 1.
 * `crop` = { x, y, zoom }: the picture's centre offset from the viewport's centre in CSS px, and
 * the zoom over that cover scale. Pure, so the sheet and the tests share one answer. */

export const coverScale = (pic: Size, view: number): number => view / Math.min(pic.width, pic.height)

/** The crop kept inside the picture: zoom in 1..ZOOM_MAX, the picture always covering the viewport. */
export function clampCrop(pic: Size, view: number, { x = 0, y = 0, zoom = 1 }: Partial<Crop> = {}): Crop {
  const z = Math.min(ZOOM_MAX, Math.max(1, Number.isFinite(zoom) ? zoom : 1))
  const s = coverScale(pic, view) * z
  const mx = Math.max(0, (pic.width * s - view) / 2)
  const my = Math.max(0, (pic.height * s - view) / 2)
  const c = (v: number, m: number): number => Math.min(m, Math.max(-m, Number.isFinite(v) ? v : 0))
  return { x: c(x, mx), y: c(y, my), zoom: z }
}

/** The square of the picture (in its own pixels) that the viewport shows: { sx, sy, side }. */
export function sourceRect(
  pic: Size,
  view: number,
  crop: Partial<Crop> | undefined
): { sx: number; sy: number; side: number } {
  const k = clampCrop(pic, view, crop)
  const s = coverScale(pic, view) * k.zoom
  const side = view / s
  return { sx: pic.width / 2 - k.x / s - side / 2, sy: pic.height / 2 - k.y / s - side / 2, side }
}

/** Zoom by `factor` around a point (px from the viewport centre), so what is under the fingers stays there. */
export function zoomAround(pic: Size, view: number, crop: Crop, factor: number, px = 0, py = 0): Crop {
  const z = Math.min(ZOOM_MAX, Math.max(1, crop.zoom * factor))
  const r = z / crop.zoom
  return clampCrop(pic, view, { x: px - (px - crop.x) * r, y: py - (py - crop.y) * r, zoom: z })
}

/* ---------------------------------------------------------------- metadata */

// A byte past the end reads as nothing, which bit arithmetic takes as 0.
const byte = (b: Uint8Array, i: number): number => b[i] ?? NaN
const ascii = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.subarray(i, i + n))

/**
 * Whether encoded image bytes still carry metadata about the photo or the person: a JPEG's APP1
 * (EXIF or XMP), APP13 (IPTC), COM, or an APP2 that is not the colour profile (FlashPix, MPF); a
 * WebP's EXIF or XMP chunk; a PNG's eXIf, tEXt, iTXt or zTXt. A colour profile is allowed: Chrome's
 * canvas encoder writes its own sRGB one into every WebP and JPEG (checked in headless Chrome), and
 * it says nothing about where or with what the photo was taken. What a canvas writes has none of
 * the rest; this is the check that it stays that way.
 */
export function hasImageMetadata(bytes: Uint8Array | ArrayBuffer): boolean {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (b[0] === 0xff && b[1] === 0xd8) return jpegMetadata(b)
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return webpMetadata(b)
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return pngMetadata(b)
  return false
}

// A JPEG's EXIF, XMP, IPTC or comment segment, or an APP2 that is not a colour profile.
function jpegMetadata(b: Uint8Array): boolean {
  let i = 2
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return false
    const mk = b[i + 1]
    if (mk === 0xda || mk === 0xd9) return false // the image data starts: no more headers
    if (mk === 0xe1 || mk === 0xed || mk === 0xfe) return true
    if (mk === 0xe2 && ascii(b, i + 4, 11) !== 'ICC_PROFILE') return true
    i += 2 + ((byte(b, i + 2) << 8) | byte(b, i + 3))
  }
  return false
}

// A WebP's EXIF or XMP chunk. A chunk size is unsigned: read signed, one of 2 GB or more walked
// backwards and never ended.
function webpMetadata(b: Uint8Array): boolean {
  let i = 12
  while (i + 8 <= b.length) {
    const id = ascii(b, i, 4)
    if (id === 'EXIF' || id === 'XMP ') return true
    const len = (byte(b, i + 4) | (byte(b, i + 5) << 8) | (byte(b, i + 6) << 16) | (byte(b, i + 7) << 24)) >>> 0
    i += 8 + len + (len & 1)
  }
  return false
}

// A PNG's EXIF or text chunk before its end.
function pngMetadata(b: Uint8Array): boolean {
  let i = 8
  while (i + 8 <= b.length) {
    const len = ((byte(b, i) << 24) | (byte(b, i + 1) << 16) | (byte(b, i + 2) << 8) | byte(b, i + 3)) >>> 0
    const id = ascii(b, i + 4, 4)
    if (id === 'eXIf' || id === 'tEXt' || id === 'iTXt' || id === 'zTXt') return true
    if (id === 'IEND') return false
    i += 12 + len
  }
  return false
}

/**
 * The same bytes without what hasImageMetadata finds: a JPEG's APP1, APP13, COM and non-colour-
 * profile APP2 segments, a WebP's EXIF and XMP chunks (with the RIFF size and the VP8X flags
 * brought in line). Some browsers' canvas encoders write such a block of their own (Safari and
 * the iPhone's web view), and refusing the photo for it left the person with nothing. Pixels and
 * colour profile are untouched. Anything else comes back as it was.
 */
export function stripImageMetadata(bytes: Uint8Array<ArrayBuffer> | ArrayBuffer): Uint8Array<ArrayBuffer> {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (b[0] === 0xff && b[1] === 0xd8) {
    const parts = [b.subarray(0, 2)]
    let i = 2
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) break
      const mk = b[i + 1]
      if (mk === 0xda || mk === 0xd9) break
      const end = Math.min(b.length, i + 2 + ((byte(b, i + 2) << 8) | byte(b, i + 3)))
      const drop = mk === 0xe1 || mk === 0xed || mk === 0xfe || (mk === 0xe2 && ascii(b, i + 4, 11) !== 'ICC_PROFILE')
      if (!drop) parts.push(b.subarray(i, end))
      i = end
    }
    parts.push(b.subarray(i))
    return concatBytes(parts)
  }
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const parts: Uint8Array[] = []
    let i = 12
    while (i + 8 <= b.length) {
      const id = ascii(b, i, 4)
      const len = (byte(b, i + 4) | (byte(b, i + 5) << 8) | (byte(b, i + 6) << 16) | (byte(b, i + 7) << 24)) >>> 0
      const end = Math.min(b.length, i + 8 + len + (len & 1))
      if (id === 'VP8X') {
        const chunk = b.slice(i, end)
        chunk[8] = byte(chunk, 8) & ~0x0c // no EXIF (0x08), no XMP (0x04) any more
        parts.push(chunk)
      } else if (id !== 'EXIF' && id !== 'XMP ') parts.push(b.subarray(i, end))
      i = end
    }
    const body = concatBytes(parts)
    const out = new Uint8Array(12 + body.length)
    out.set(b.subarray(0, 12))
    out.set(body, 12)
    const size = out.length - 8
    out[4] = size & 255
    out[5] = (size >> 8) & 255
    out[6] = (size >> 16) & 255
    out[7] = (size >>> 24) & 255
    return out
  }
  return b
}

const concatBytes = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/* ---------------------------------------------------------------- picking and encoding */

const defaultDeps = { decodeImage, encodeImage, doc: globalThis.document as Document | null | undefined }
type Deps = typeof defaultDeps

/**
 * A picked file → a working copy to crop from: { source (a canvas), width, height, close() }.
 * Refused with MediaError: 'type' (not a still image), 'too-large', 'photo-too-big', 'unreadable'.
 * The decoded original is drawn once into the working canvas and let go right away.
 */
export async function openAvatarImage(file: Blob, deps: Partial<Deps> = {}): Promise<AvatarPic> {
  const d: Deps = { ...defaultDeps, ...deps }
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer())
  const sniffed = sniffKind(head)
  if (!sniffed || sniffed.category !== 'still') throw new MediaError('type')
  if (file.size > DEFAULT_LIMITS.rawPhotoMB * MB) throw new MediaError('too-large', { mb: DEFAULT_LIMITS.rawPhotoMB })
  if (!sniffed.input) {
    const dims = imageDims(new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()))
    if (dims && dims.width * dims.height > MAX_PHOTO_MP * 1e6) throw new MediaError('photo-too-big')
  }
  const pic = await d.decodeImage(file, sniffed.mime, d)
  try {
    if (pic.width * pic.height > MAX_PHOTO_MP * 1e6) throw new MediaError('photo-too-big')
    const scale = Math.min(1, WORK_EDGE / Math.max(pic.width, pic.height))
    const w = Math.max(1, Math.round(pic.width * scale))
    const h = Math.max(1, Math.round(pic.height * scale))
    // No document: a TypeError, as before (only a browser opens a photo).
    const canvas = (d.doc as Document).createElement('canvas')
    canvas.width = w
    canvas.height = h
    // A browser always has the 2d context.
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(pic.source, 0, 0, w, h)
    return {
      source: canvas,
      width: w,
      height: h,
      close: () => {
        canvas.width = 0
        canvas.height = 0
      }
    }
  } finally {
    pic.close()
  }
}

/**
 * The crop drawn into the AVATAR_EDGE square and encoded under AVATAR_MAX_BYTES:
 * { blob, media } with media a MediaRef ready for setAvatarPhoto. Quality steps down, then the
 * edge, before it gives up ('too-large'). Metadata an encoder wrote is taken out (stripImageMetadata).
 */
export async function renderAvatar(
  pic: AvatarPic,
  view: number,
  crop: Partial<Crop> | undefined,
  deps: Partial<Deps> = {}
): Promise<{ blob: Blob; media: MediaRef }> {
  const d: Deps = { ...defaultDeps, ...deps }
  const r = sourceRect(pic, view, crop)
  const canvas = (d.doc as Document).createElement('canvas')
  canvas.width = AVATAR_EDGE
  canvas.height = AVATAR_EDGE
  try {
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(pic.source, r.sx, r.sy, r.side, r.side, 0, 0, AVATAR_EDGE, AVATAR_EDGE)
    const square = { source: canvas, width: AVATAR_EDGE, height: AVATAR_EDGE }
    for (const [edge, q] of [
      [256, 0.82],
      [256, 0.7],
      [256, 0.55],
      [192, 0.6],
      [192, 0.45]
    ] as const) {
      const out = await d.encodeImage(square, edge, q, d)
      let bytes = new Uint8Array(await out.blob.arrayBuffer())
      // An encoder that wrote a block of its own (Safari): taken out first, so the cap below is
      // measured on what is stored, and the block is no reason to refuse the photo.
      if (hasImageMetadata(bytes)) bytes = stripImageMetadata(bytes)
      if (hasImageMetadata(bytes)) throw new MediaError('unreadable')
      if (bytes.length > AVATAR_MAX_BYTES) continue
      const hash = await sha256Hex(bytes)
      const media = normalizeMediaRef({
        kind: 'image',
        hash,
        mime: out.mime,
        size: bytes.length,
        width: out.width,
        height: out.height,
        at: Date.now()
      })
      if (!media) throw new MediaError('unreadable')
      return { blob: new Blob([bytes], { type: out.mime }), media }
    }
    throw new MediaError('too-large', { mb: Math.round(AVATAR_MAX_BYTES / 1024) / 1024 })
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
