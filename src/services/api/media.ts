/* Photos, GIFs and videos of a person's own exercises: the server half.
 *
 * A custom exercise in the state carries a MediaRef (sha256, kind, mime, size, dimensions, a
 * poster ref) and never the bytes. The bytes live here, per profile and named by their hash:
 *
 *   DATA_DIR/uploads/<uid>/<sha256>.<ext>     0700 directories, 0600 files
 *   DATA_DIR/uploads/<uid>/.gc.json           { hash: unreferencedSinceMs }
 *   DATA_DIR/uploads/<uid>/.tmp/<random>      uploads in flight; never outlive their request
 *
 * What this module promises, and why each promise is shaped the way it is:
 *
 * - It never decodes media. The only bytes it interprets are the first 64 (magic numbers) and,
 *   for MP4/MOV, the box headers down to mvhd. No image library means no decompression bomb,
 *   no codec parser and no dependency; the metadata scrub and re-encode happen on the device
 *   that picked the file.
 * - It never buffers an upload. The production API runs with a 128 MB memory limit and a video
 *   may be 40 MB, so bytes go from the socket through a hash to a temp file and nowhere else.
 * - It never deletes because something is missing. A state file that cannot be read, a user
 *   that is not in db.json (a db.json that failed to parse boots with no users at all) and an
 *   unreadable .gc.json all mean "keep everything". Blobs only go when the profile's own
 *   readable state has not referenced them for the whole grace period, or when the profile
 *   itself is deleted. Devices that still hold a blob the server dropped upload it again.
 * - The directory is the access check. Nothing here takes a uid from a request; every lookup
 *   is in the caller's own folder, so there is no way to learn whether someone else has a file.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import type { MediaConfig } from './config.ts'
import { syncDir, syncFile } from './durable.ts'

export type MediaKind = 'image' | 'gif' | 'video' | 'audio'
type Category = 'still' | 'video' | 'audio'
export interface MediaType {
  kind: MediaKind
  category: Category
  ext: string
}
export interface Sniffed extends MediaType {
  mime: string
}
export interface MediaLimits {
  enabled: boolean
  quotaMB: number
  imageMB: number
  gifMB: number
  videoMB: number
  videoSec: number
  audioMB: number
  gcGraceDays: number
  uploadsPerHour: number
  minFreeMB: number
}
export interface Usage {
  bytes: number
  count: number
  quotaBytes: number
}
interface Stored {
  ext: string
  size: number
}
interface UserEntry {
  id: string
  dir: string
  bytes: number
  count: number
  reserved: number
  inflight: number
  hashes: Map<string, Stored>
}
type Marks = Record<string, number>
type Log = Pick<Console, 'error' | 'warn'>
/** The body of an answer: the route sends it as JSON with `status`. */
export interface Receipt {
  status: number
  body: { ok: true; hash: string; mime: string | undefined; size: number; existed: boolean }
}
const errCode = (e: unknown) => (e && typeof e === 'object' && 'code' in e ? e.code : undefined)
const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const HASH_RE = /^[0-9a-f]{64}$/
const MB = 1024 * 1024 // every *_MB setting means MiB; the client uses the same unit
const HOUR = 3600000
const DAY = 24 * HOUR
const HEAD_BYTES = 64 // enough for every magic number below, the WebM DocType included
const MOOV_MAX = 8 * MB // a real moov for a 60 s clip is well under 1 MB
const MAX_BOXES = 10000
export const MAX_INFLIGHT = 2 // concurrent uploads per profile

/* The eight types that are ever stored. `category` is what the client may not lie about: a
   JPEG declared as a GIF is still a still image and is stored as the JPEG it is, but a video
   declared as an image would slip past the image cap, so that mismatch is refused. */
export const MEDIA_TYPES: Record<string, MediaType> = {
  'image/jpeg': { kind: 'image', category: 'still', ext: 'jpg' },
  'image/png': { kind: 'image', category: 'still', ext: 'png' },
  'image/webp': { kind: 'image', category: 'still', ext: 'webp' },
  'image/gif': { kind: 'gif', category: 'still', ext: 'gif' },
  'video/mp4': { kind: 'video', category: 'video', ext: 'mp4' },
  'video/quicktime': { kind: 'video', category: 'video', ext: 'mov' },
  'video/webm': { kind: 'video', category: 'video', ext: 'webm' },
  // A sound of the user's own for the rest timer (v1.4.5): always the 16-bit PCM WAV the app wrote
  // from what was picked, at most 30 s. Cut since; older profiles may still hold some.
  'audio/wav': { kind: 'audio', category: 'audio', ext: 'wav' }
}
const EXT_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(MEDIA_TYPES).map(([mime, t]) => [t.ext, mime])
)
const FILE_RE = /^([0-9a-f]{64})\.(jpg|png|webp|gif|mp4|mov|webm|wav)$/

/* ---------------------------------------------------------------- limits */

/** The instance's media settings (config.ts, docs/SELF_HOSTING.md), under the names used here. */
export const mediaLimits = (c: MediaConfig): MediaLimits => ({
  enabled: c.MEDIA_UPLOADS,
  quotaMB: c.MEDIA_QUOTA_MB,
  imageMB: c.MEDIA_IMAGE_MAX_MB,
  gifMB: c.MEDIA_GIF_MAX_MB,
  videoMB: c.MEDIA_VIDEO_MAX_MB,
  videoSec: c.MEDIA_VIDEO_MAX_SEC,
  audioMB: c.MEDIA_AUDIO_MAX_MB,
  gcGraceDays: c.MEDIA_GC_GRACE_DAYS,
  uploadsPerHour: c.MEDIA_UPLOADS_PER_HOUR,
  minFreeMB: c.MEDIA_MIN_FREE_MB
})
/** The block system.config hands out. Public: the caps are not a secret, and the editor needs
 *  them before the first upload to refuse a file the server would refuse anyway. */
// `workouts: true`: this server keeps the files a logged workout's `media` names (its GC walks
// workouts[].media), so a signed-in client may offer attaching them. A server from before says
// nothing, and the client offers them on custom exercises only.
// `days: true`: it keeps the files of progress photos filed under a day (`dayPhotos`, a photo for
// a day without a workout, #557) too. An older server would sweep those, so the app files a photo
// under a day only where this says so.
// `sets: true`: it keeps the form videos filmed for one set too (workouts[].entries[].sets[].media,
// v1.4.4). An older server would sweep those, so there the app keeps a set's video on the phone
// that filmed it and never uploads it.
// `sounds: true`: it keeps the sounds of one's own for the rest timer (state.sounds, v1.4.5). An
// older server would refuse and sweep them, so there the app keeps them on the device that has them.
// `builtin: true`: it keeps your own photo or video on a built-in exercise too (state.exMedia,
// v1.4.5). An older server would sweep those, so there the app does not offer it when signed in.
// `food: true`: it keeps a food's own pictures (`food.foods.addPicture`), which the profile does not
// name: `kept` below says which files they are. An older server would sweep them, so there the app
// offers none.
// `avatar: true`: it keeps the profile picture (state.avatar.m, v1.4.5). Served like every other
// file, from the caller's own folder only, so nobody else (an admin included) can fetch it. An
// older server would sweep it, so there the picture stays on the device that set it.
// `spots: true`: it keeps the pictures of where the tape was (state.measureSpots, #552). An older
// server would sweep them, so there the app offers the note alone.
export const mediaConfig = (l: MediaLimits) => ({
  imageMB: l.imageMB,
  gifMB: l.gifMB,
  videoMB: l.videoMB,
  videoSec: l.videoSec,
  audioMB: l.audioMB,
  quotaMB: l.quotaMB,
  workouts: true,
  days: true,
  sets: true,
  sounds: true,
  avatar: true,
  builtin: true,
  food: true,
  spots: true
})

/* ---------------------------------------------------------------- errors */

const MESSAGES: Record<string, string> = {
  'bad-request': 'bad request',
  'media-type': 'that file type is not accepted',
  'media-too-large': 'that file is too large',
  'media-quota': 'your space for photos and videos is full',
  'media-invalid': 'that video could not be read',
  'media-too-long': 'that video is too long',
  'media-missing': 'no such file',
  'hash-mismatch': 'the file does not match its name',
  'storage-full': 'the server is running out of disk space',
  busy: 'too many uploads at once, try again in a moment',
  locked: 'too many uploads, try again later',
  timeout: 'the upload stalled'
}
/** A refusal the client caused or can act on. The server's catch-all answers it as
 *  `{error, code, ...extra}` with its status and headers, and does not log it: a refused file
 *  is not a server error, and a stack trace per refusal would bury the real ones. */
export class MediaError extends Error {
  status: number
  code: string
  extra: Record<string, unknown>
  headers: Record<string, string> | undefined
  constructor(status: number, code: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>) {
    super(MESSAGES[code] || code)
    this.status = status
    this.code = code
    this.extra = extra
    this.headers = headers
  }
}

/* ---------------------------------------------------------------- sniffing */

const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'M4VP',
  'dash',
  'mmp4',
  'MSNV',
  '3gp4',
  '3gp5',
  '3gp6',
  '3g2a'
])

// An EBML variable-length integer at b[i]. IDs keep their length marker, sizes drop it.
function vint(b: Buffer, i: number, keepMarker: boolean): { value: number; len: number } | null {
  const first = b[i]
  if (first === undefined || first === 0) return null
  let len = 1
  while (!(first & (0x80 >> (len - 1)))) len++
  if (i + len > b.length) return null
  let v = keepMarker ? first : first & (0xff >> len)
  for (let k = 1; k < len; k++) v = v * 256 + (b[i + k] ?? 0)
  return { value: v, len }
}
// The DocType of an EBML header ('webm', 'matroska'), read off the header's children.
function ebmlDocType(b: Buffer): string | null {
  const hs = vint(b, 4, false)
  if (!hs) return null
  let i = 4 + hs.len
  const end = Math.min(b.length, i + hs.value)
  while (i < end) {
    const id = vint(b, i, true)
    const sz = id && vint(b, i + id.len, false)
    if (!sz) return null
    const body = i + id.len + sz.len
    if (id.value === 0x4282) {
      if (body + sz.value > b.length) return null
      return Buffer.from(b.subarray(body, body + sz.value))
        .toString('latin1')
        .replace(/\0+$/, '')
    }
    i = body + sz.value
  }
  return null
}

/**
 * What a file is, from its first bytes alone — never from its name or a declared type.
 * Returns { mime, kind, category, ext } or null. The client's sniffKind() follows the same rules
 * and additionally reads HEIC/AVIF, which it only ever re-encodes; the server refuses them.
 */
export function sniffMedia(head: Buffer | Uint8Array | number[] | null | undefined): Sniffed | null {
  const b = Buffer.isBuffer(head) ? head : Buffer.from(head ?? [])
  // Every mime named below is one of MEDIA_TYPES.
  const as = (mime: string): Sniffed => ({ mime, ...(MEDIA_TYPES[mime] as MediaType) })
  const at = (off: number, ...bytes: number[]) => bytes.every((x, i) => b[off + i] === x)
  const ascii = (off: number, len: number) => (b.length >= off + len ? b.toString('latin1', off, off + len) : '')
  if (at(0, 0xff, 0xd8, 0xff)) return as('image/jpeg')
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return as('image/png')
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return as('image/gif')
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return as('image/webp')
  // A WAV of plain PCM ("fmt " right after the header, format 1): the only sound ever stored.
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE')
    return ascii(12, 4) === 'fmt ' && b.length >= 22 && b.readUInt16LE(20) === 1 ? as('audio/wav') : null
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4)
    if (brand === 'qt  ') return as('video/quicktime')
    if (MP4_BRANDS.has(brand)) return as('video/mp4')
    return null // HEIC/AVIF stills, M4A audio and every brand nobody vouched for
  }
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return ebmlDocType(b) === 'webm' ? as('video/webm') : null
  return null
}

/* ---------------------------------------------------------------- MP4 / MOV */

function readAt(fd: number, pos: number, len: number): Buffer | null {
  const buf = Buffer.alloc(len)
  return fs.readSync(fd, buf, 0, len, pos) === len ? buf : null
}
// The box whose header starts at `pos`, which must end by `end`. size 1 = a 64-bit size follows,
// size 0 = the box runs to `end`. Anything that would reach outside its parent is a broken file.
interface Box {
  type: string
  body: number
  bodyLen: number
  end: number
}
function boxAt(fd: number, pos: number, end: number): Box | null {
  if (end - pos < 8) return null
  const h = readAt(fd, pos, Math.min(16, end - pos))
  if (!h) return null
  let size = h.readUInt32BE(0)
  let headerLen = 8
  if (size === 1) {
    if (h.length < 16) return null
    size = u64(h, 8)
    if (size === Number.MAX_SAFE_INTEGER) return null
    headerLen = 16
  } else if (size === 0) size = end - pos
  if (size < headerLen || pos + size > end) return null
  return { type: h.toString('latin1', 4, 8), body: pos + headerLen, bodyLen: size - headerLen, end: pos + size }
}
// A 64-bit field as a Number, clamped: nothing in a real file comes near 2^53, and all ones (the
// "unknown" marker) has to stay recognisable after the conversion.
const u64 = (buf: Buffer, off: number): number => {
  const v = buf.readBigUInt64BE(off)
  return v > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(v)
}
// A duration field that says "unknown": zero (fragmented files) or all ones.
const unknownDur = (d: number, version: number) =>
  d === 0 || d === (version === 1 ? Number.MAX_SAFE_INTEGER : 0xffffffff)

/**
 * The brand and length of an MP4/MOV, read from box headers with positioned reads — the moov
 * may sit at the very end (a file written without "fast start"), and the file is never loaded.
 * Returns { brand, durationSec } — durationSec null when the file does not say — or null for
 * anything that is not a well-formed file: no ftyp first, no moov, no mvhd, a zero timescale, a
 * box that overruns its parent, more than 10k boxes, or a moov over 8 MB.
 */
export function mp4Info(fd: number, size: number): { brand: string | null; durationSec: number | null } | null {
  try {
    const seen = { count: 0 }
    const top = topBoxes(fd, size, seen)
    if (!top) return null
    const { brand, moov } = top
    if (!moov || moov.bodyLen + 8 > MOOV_MAX) return null
    const times = moovTimes(fd, moov, seen)
    if (!times) return null
    const { timescale, dur, fragDur, sawMvhd } = times
    if (!sawMvhd || !timescale) return null
    const ticks = dur ?? fragDur
    return { brand, durationSec: ticks == null ? null : Math.round((ticks / timescale) * 1000) / 1000 }
  } catch {
    return null
  }
}

/** The file's brand (its first box must be ftyp) and its moov; null for a malformed file. */
function topBoxes(
  fd: number,
  size: number,
  seen: { count: number }
): { brand: string | null; moov: Box | null } | null {
  let pos = 0,
    brand: string | null = null
  while (pos < size) {
    if (++seen.count > MAX_BOXES) return null
    const b = boxAt(fd, pos, size)
    if (!b) return null
    if (seen.count === 1) {
      if (b.type !== 'ftyp' || b.bodyLen < 4) return null
      const raw = readAt(fd, b.body, 4)
      // A short read threw here before (null.toString): the catch in mp4Info answers null for it.
      if (!raw) return null
      brand = raw.toString('latin1')
    }
    if (b.type === 'moov') return { brand, moov: b }
    pos = b.end
  }
  return { brand, moov: null }
}

interface MoovTimes {
  timescale: number
  dur: number | null
  fragDur: number | null
  sawMvhd: boolean
}

/** The timescale and length the moov states, in mvhd or (fragmented) mvex; null when malformed. */
function moovTimes(fd: number, moov: Box, seen: { count: number }): MoovTimes | null {
  const t: MoovTimes = { timescale: 0, dur: null, fragDur: null, sawMvhd: false }
  let pos = moov.body
  while (pos < moov.end) {
    if (++seen.count > MAX_BOXES) return null
    const b = boxAt(fd, pos, moov.end)
    if (!b) return null
    if (b.type === 'mvhd' && !t.sawMvhd) {
      t.sawMvhd = true
      if (!readMvhd(fd, b, t)) return null
    } else if (b.type === 'mvex') {
      // A fragmented file (Safari's MediaRecorder, some editors) leaves mvhd at 0 and states
      // the whole length here, in mehd, in the same timescale.
      if (!readMvex(fd, b, t, seen)) return null
    }
    pos = b.end
  }
  return t
}

/** mvhd's timescale and duration into `t`; false when the box is too short. */
function readMvhd(fd: number, b: Box, t: MoovTimes): boolean {
  const v = readAt(fd, b.body, Math.min(b.bodyLen, 32))
  if (!v || v.length < 20) return false
  if (v[0] === 1) {
    if (v.length < 32) return false
    t.timescale = v.readUInt32BE(20)
    t.dur = u64(v, 24)
    if (unknownDur(t.dur, 1)) t.dur = null
  } else {
    t.timescale = v.readUInt32BE(12)
    t.dur = v.readUInt32BE(16)
    if (unknownDur(t.dur, 0)) t.dur = null
  }
  return true
}

/** The length mehd states into `t.fragDur`; false when a box is malformed. */
function readMvex(fd: number, b: Box, t: MoovTimes, seen: { count: number }): boolean {
  let p = b.body
  while (p < b.end) {
    if (++seen.count > MAX_BOXES) return false
    const c = boxAt(fd, p, b.end)
    if (!c) return false
    if (c.type === 'mehd') {
      const v = readAt(fd, c.body, Math.min(c.bodyLen, 12))
      if (v && v.length >= 8) {
        const wide = v[0] === 1 && v.length >= 12
        const d = wide ? u64(v, 4) : v.readUInt32BE(4)
        if (!unknownDur(d, wide ? 1 : 0)) t.fragDur = d
      }
    }
    p = c.end
  }
  return true
}

/* ---------------------------------------------------------------- references */

type Obj = Record<string, unknown>
/**
 * Every blob a state refers to: customEx[].media.hash and .poster.hash, and the same two of every
 * entry of workouts[].media (the photos and videos of a logged workout) and of every set's own
 * media list, workouts[].entries[].sets[].media (a form video filmed for that set). Deliberately loose —
 * each field counts on its own as long as it is a well-formed hash, even when the rest of the ref
 * would not pass the client's normalizeMediaRef, and a workout's list counts past the client's
 * cap of six. This set decides what is KEPT, so erring towards more is the safe direction.
 * `active` is not walked: it stays on the device and is never a record.
 * src/packages/core/media-refs.ts has to agree with it; src/services/api/test/fixtures/media-refs.json pins
 * both to the same answers.
 */
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** The hashes of the media in workouts: each workout's own list, then every set's (v1.4.4). */
function workoutHashes(workouts: unknown, ref: (m: Obj) => void) {
  for (const w of listOf(workouts)) {
    if (!isObj(w) || !Array.isArray(w.media)) continue
    for (const m of w.media) if (isObj(m)) ref(m)
  }
  // A set's own form video (v1.4.4): every entry of every set's `media` list, by the same rule.
  for (const w of listOf(workouts)) {
    if (!isObj(w) || !Array.isArray(w.entries)) continue
    for (const e of w.entries) {
      if (!isObj(e) || !Array.isArray(e.sets)) continue
      for (const st of e.sets) if (isObj(st) && Array.isArray(st.media)) for (const m of st.media) if (isObj(m)) ref(m)
    }
  }
}

/** The `m` of every entry of a list or map. */
function heldHashes(entries: unknown[], ref: (m: Obj) => void) {
  for (const e of entries) if (isObj(e) && isObj(e.m)) ref(e.m)
}

export function referencedHashes(input: unknown): Set<string> {
  const out = new Set<string>()
  if (!input || typeof input !== 'object') return out
  const state = input as Obj
  const add = (r: unknown) => {
    if (r && typeof r === 'object' && 'hash' in r && typeof r.hash === 'string' && HASH_RE.test(r.hash)) out.add(r.hash)
  }
  const ref = (m: Obj) => {
    add(m)
    add(m.poster)
  }
  for (const c of listOf(state.customEx)) {
    if (isObj(c) && isObj(c.media)) ref(c.media)
  }
  workoutHashes(state.workouts, ref)
  // Progress photos filed under a day rather than a workout (older data only):
  // dayPhotos[<hash>] = { d, m, _ts }, a cleared one only { _ts }.
  if (isObj(state.dayPhotos)) heldHashes(Object.values(state.dayPhotos), ref)
  // Sounds of one's own (older data only): sounds[] = { id, name, m, _ts }.
  heldHashes(listOf(state.sounds), ref)
  // Your own photo or video on a built-in exercise (older data only):
  // exMedia[<exercise id>] = { m, show, _ts }, a removed one only { _ts }.
  if (isObj(state.exMedia)) heldHashes(Object.values(state.exMedia), ref)
  // The profile picture (frontend lib/avatar.ts): avatar = { m }, a 256 px square.
  if (isObj(state.avatar) && isObj(state.avatar.m)) ref(state.avatar.m)
  // Where the tape was at a spot (core measure-place.ts): measureSpots[<spot>] = { m, note, _ts }.
  if (isObj(state.measureSpots)) heldHashes(Object.values(state.measureSpots), ref)
  return out
}

/* ---------------------------------------------------------------- the store */

const NONE: ReadonlySet<string> = new Set()

const round1 = (n: number) => Math.round(n * 10) / 10
/** The parts of a request an upload reads: its headers and its body as a stream. */
export type MediaRequest = Pick<
  IncomingMessage,
  'headers' | 'destroyed' | 'readableEnded' | 'on' | 'off' | 'destroy' | 'pause' | 'resume'
>

const contentType = (req: MediaRequest) =>
  ((req.headers?.['content-type'] || '').split(';')[0] ?? '').trim().toLowerCase()
function contentLength(req: MediaRequest): number | null {
  const raw = req.headers?.['content-length']
  if (raw == null || raw === '') return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n >= 0 ? n : null
}
// Reads and discards what is left of a refused upload, so the answer reaches the client instead
// of a connection reset (closing a socket with unread bytes makes the kernel send RST, and a
// client that sees it before parsing the answer reports a dropped connection — see readBody in
// server.ts). A client that keeps sending past `limit` is not a mistaken one and is cut off.
function drain(req: MediaRequest, limit: number): void {
  if (req.readableEnded || req.destroyed) return
  let seen = 0
  req.on('data', (d: Buffer) => {
    seen += d.length
    if (seen > limit) req.destroy()
  })
  req.on('error', () => {})
  req.resume()
}

interface Streamed {
  size: number
  sha: string
  head: Buffer
}
/**
 * Streams `req` into a new file at `file`, hashing and counting on the way. Resolves with
 * { size, sha, head } once every byte is on disk and the file is closed. Rejects with a
 * MediaError past `max` bytes (413) or after `idleMs` without a byte (408), with the socket's
 * own error (marked clientGone) when the client hangs up, and with the disk's error otherwise.
 * On every rejection the write stream has closed before the promise settles, so the caller can
 * unlink the file without racing a late open().
 */
function streamToFile(
  req: MediaRequest,
  file: string,
  { max, maxMB, idleMs }: { max: number; maxMB: number; idleMs: number }
): Promise<Streamed> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const head: Buffer[] = []
    let headLen = 0,
      size = 0,
      ended = false,
      settled = false,
      timer: NodeJS.Timeout | undefined
    const out = fs.createWriteStream(file, { flags: 'wx', mode: 0o600, highWaterMark: 256 * 1024 })
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => settle(new MediaError(408, 'timeout', {}, { Connection: 'close' })), idleMs)
    }
    const detach = () => {
      clearTimeout(timer)
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onReqError)
      req.off('close', onClose)
      out.off('drain', onDrain)
      // A socket that errors again after this must not become an unhandled 'error' event.
      req.on('error', () => {})
    }
    function settle(error: Error) {
      if (settled) return
      settled = true
      detach()
      const err = errCode(error) === 'ENOSPC' ? new MediaError(507, 'storage-full') : error
      if (out.closed) return reject(err)
      out.once('close', () => reject(err))
      out.destroy()
    }
    function onData(chunk: Buffer) {
      arm()
      size += chunk.length
      if (size > max) return settle(new MediaError(413, 'media-too-large', { maxMB }))
      hash.update(chunk)
      if (headLen < HEAD_BYTES) {
        // Copied, so the head does not keep a whole 64 KB socket chunk alive.
        const part = Buffer.from(chunk.subarray(0, HEAD_BYTES - headLen))
        head.push(part)
        headLen += part.length
      }
      if (!out.write(chunk)) req.pause()
    }
    function onDrain() {
      if (!settled && !ended) {
        arm()
        req.resume()
      }
    }
    function onEnd() {
      ended = true
      clearTimeout(timer)
      out.end()
      out.once('close', () => {
        if (settled) return
        settled = true
        detach()
        resolve({ size, sha: hash.digest('hex'), head: Buffer.concat(head) })
      })
    }
    function onReqError(e: Error | undefined) {
      settle(Object.assign(e ?? new Error('aborted'), { clientGone: true }))
    }
    // 'close' before 'end' is a client that went away without an error event (an aborted
    // request on some Node versions); after 'end' it is the ordinary end of the request.
    function onClose() {
      if (!ended) settle(Object.assign(new Error('client went away mid-upload'), { clientGone: true }))
    }
    out.on('error', (e: Error) => settle(e))
    out.on('drain', onDrain)
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onReqError)
    req.on('close', onClose)
    arm()
    req.resume()
  })
}

export interface MediaStoreOptions {
  dir: string
  limits: MediaLimits
  now?: () => number
  readState?: (uid: string) => unknown
  /** Files something beside the profile needs: foods' pictures. Null while that is not known. */
  kept?: () => ReadonlySet<string> | null
  idleMs?: number
  log?: Log
}
// The files of a profile's folder into its cache entry, from one readdir.
function scanUserDir(e: UserEntry): void {
  let names: fs.Dirent[] = []
  try {
    names = fs.readdirSync(e.dir, { withFileTypes: true })
  } catch {
    /* nothing uploaded yet */
  }
  for (const d of names) {
    const m = FILE_RE.exec(d.name)
    const [, h, ext] = m ?? []
    if (!h || !ext || !d.isFile() || e.hashes.has(h)) continue
    try {
      const size = fs.statSync(path.join(e.dir, d.name)).size
      // An empty file is what a reset right after an upload can leave behind: not a file this
      // profile has. Left out, it is reported missing and the next upload replaces it.
      if (!size) continue
      e.hashes.set(h, { ext, size })
      e.bytes += size
      e.count++
    } catch {
      /* went away between readdir and stat */
    }
  }
}
// The cache entry of `hash` when its file is whole: on disk, not empty, the size the cache
// knows and, given one, the size an upload of the same bytes has. null otherwise.
function intact(e: UserEntry, hash: string, size?: number | null): Stored | null {
  const f = e.hashes.get(hash)
  if (!f) return null
  let st
  try {
    st = fs.statSync(path.join(e.dir, `${hash}.${f.ext}`))
  } catch {
    return null
  }
  if (!st.size || st.size !== f.size || (size != null && size !== f.size)) return null
  return f
}
function forget(e: UserEntry, hash: string): void {
  const f = e.hashes.get(hash)
  if (!f) return
  e.hashes.delete(hash)
  e.bytes -= f.size
  e.count--
}

/* .gc.json: when each stored hash was last seen leaving the state. Read fresh every time (it
   is a few hundred bytes), so what is on disk is the only truth. Unreadable = no marks: the
   grace starts over, which can only ever keep a file longer. */
const gcFile = (e: UserEntry) => path.join(e.dir, '.gc.json')
function readMarks(e: UserEntry): Marks {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(gcFile(e), 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Marks = {}
    for (const [h, t] of Object.entries(raw as Record<string, unknown>))
      if (HASH_RE.test(h) && typeof t === 'number' && Number.isFinite(t)) out[h] = t
    return out
  } catch {
    return {}
  }
}
function writeMarks(e: UserEntry, marks: Marks): void {
  const f = gcFile(e),
    tmp = f + '.tmp'
  try {
    const fd = fs.openSync(tmp, 'w', 0o600)
    try {
      fs.writeFileSync(fd, JSON.stringify(marks))
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, f)
    syncDir(path.dirname(f))
  } catch (err) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* never written */
    }
    throw err
  }
}
// Brings the marks in line with `refs`: a referenced hash loses its mark, an unreferenced one
// without a mark gets `t`, marks for files that are gone are dropped. Returns whether anything
// changed. With `t` null none is marked: `refs` may not be all there is.
function reconcile(e: UserEntry, refs: Set<string>, marks: Marks, t: number | null): boolean {
  let changed = false
  for (const h of e.hashes.keys()) {
    if (refs.has(h)) {
      if (h in marks) {
        // oxlint-disable-next-line typescript/no-dynamic-delete -- the marks are a JSON object on disk, keyed by hash
        delete marks[h]
        changed = true
      }
    } else if (t !== null && !(h in marks)) {
      marks[h] = t
      changed = true
    }
  }
  for (const h of Object.keys(marks))
    if (!e.hashes.has(h)) {
      // oxlint-disable-next-line typescript/no-dynamic-delete -- the marks are a JSON object on disk, keyed by hash
      delete marks[h]
      changed = true
    }
  return changed
}
// Temp files of uploads that died with the process, or that a crash between write and rename
// left behind. `olderThan` 0 = all of them (boot, when nothing can be in flight).
function cleanTmpOf(userDir: string, olderThan: number, t: number): number {
  const tmpDir = path.join(userDir, '.tmp')
  let names: string[] = []
  try {
    names = fs.readdirSync(tmpDir)
  } catch {
    /* none */
  }
  let n = 0
  for (const name of names) {
    const p = path.join(tmpDir, name)
    try {
      if (olderThan > 0 && t - fs.statSync(p).mtimeMs < olderThan) continue
      fs.rmSync(p, { recursive: true, force: true })
      n++
    } catch {
      /* gone already */
    }
  }
  try {
    const g = path.join(userDir, '.gc.json.tmp')
    if (olderThan === 0 || t - fs.statSync(g).mtimeMs >= olderThan) fs.unlinkSync(g)
  } catch {
    /* none */
  }
  return n
}
function freeBytes(p: string): number | null {
  try {
    const s = fs.statfsSync(p)
    return s.bavail * s.bsize
  } catch {
    return null
  } // a filesystem that cannot say: no floor rather than no uploads
}
// A video's container must be well formed and its length within the limit.
function checkVideo(tmp: string, size: number, videoSec: number): void {
  const fd = fs.openSync(tmp, 'r')
  let info: ReturnType<typeof mp4Info>
  try {
    info = mp4Info(fd, size)
  } finally {
    fs.closeSync(fd)
  }
  if (!info) throw new MediaError(415, 'media-invalid')
  // One second of slack: the client measures with the platform's player, which rounds.
  if (info.durationSec != null && info.durationSec > videoSec + 1)
    throw new MediaError(413, 'media-too-long', { maxSec: videoSec })
}

// Puts a checked upload in place under its hash, replacing a damaged copy, and into the cache.
// The bytes are on disk before the name is, and the name before the answer (durable.ts).
function storeFile(e: UserEntry, hash: string, tmp: string, ext: string, size: number): void {
  syncFile(tmp)
  const damaged = e.hashes.get(hash)
  if (damaged) {
    if (damaged.ext !== ext) {
      try {
        fs.unlinkSync(path.join(e.dir, `${hash}.${damaged.ext}`))
      } catch {
        /* gone */
      }
    }
    forget(e, hash)
  }
  fs.renameSync(tmp, path.join(e.dir, `${hash}.${ext}`))
  syncDir(e.dir)
  e.hashes.set(hash, { ext, size })
  e.bytes += size
  e.count++
}

// The same sanitising as server.ts stateFile(). An id that sanitises to nothing would name
// uploads/ itself, and removeUser() would then delete everybody's files.
function safe(uid: string): string {
  const s = (uid ?? '').replace(/[^a-zA-Z0-9_-]/g, '')
  if (!s) throw new Error('media: a profile id is required')
  return s
}
function ensureDir(p: string): void {
  fs.mkdirSync(p, { recursive: true, mode: 0o700 })
  // mkdir's mode is filtered by the umask and does nothing for a directory that already
  // existed; the Coach runtime's uid must not be able to list anyone's files.
  try {
    fs.chmodSync(p, 0o700)
  } catch {
    /* a host filesystem that refuses chmod */
  }
}

const userDirsIn = (dir: string): string[] => {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => d.name)
  } catch {
    return []
  }
}

// The profile ids by their folder name; an id that names no folder is left out.
function knownIds(uids: Iterable<string>): Map<string, string> {
  const known = new Map<string, string>()
  for (const u of uids) {
    try {
      known.set(safe(u), u)
    } catch {
      /* unusable id */
    }
  }
  return known
}

type StoredFile = { path: string; ext: string; mime: string | undefined; size: number }

/** { path, ext, mime, size } of a stored file, or null. Checks the disk, so a file that
 *  vanished from under the cache is forgotten rather than answered with a 500. */
function storedFile(e: UserEntry, hash: string): StoredFile | null {
  const f = e.hashes.get(hash)
  if (!f) return null
  const p = path.join(e.dir, `${hash}.${f.ext}`)
  let st
  try {
    st = fs.statSync(p)
  } catch {
    forget(e, hash)
    return null
  }
  if (!st.isFile()) return null
  if (!st.size) {
    forget(e, hash)
    return null
  } // not whole: missing, for a device to send again
  if (st.size !== f.size) {
    e.bytes += st.size - f.size
    f.size = st.size
  }
  return { path: p, ext: f.ext, mime: EXT_MIME[f.ext], size: st.size }
}

// Deletes the files nothing references once their grace is over. Returns whether a mark changed.
function dropUnreferenced(
  e: UserEntry,
  refs: Set<string>,
  marks: Marks,
  t: number,
  graceMs: number,
  log: Log,
  res: { removed: number; freedBytes: number }
): boolean {
  let changed = false
  // A copy: forget() takes entries out of e.hashes as the loop goes.
  // oxlint-disable-next-line unicorn/no-useless-spread -- iterate a snapshot, not the live map
  for (const [h, f] of [...e.hashes]) {
    if (refs.has(h)) continue
    if (graceMs > 0 && !(t - (marks[h] ?? NaN) >= graceMs)) continue
    try {
      fs.unlinkSync(path.join(e.dir, `${h}.${f.ext}`))
    } catch (err) {
      if (errCode(err) !== 'ENOENT') {
        log.error('media: could not delete', e.id, h, errMessage(err))
        continue
      }
    }
    forget(e, h)
    // oxlint-disable-next-line typescript/no-dynamic-delete -- the marks are a JSON object on disk, keyed by hash
    delete marks[h]
    changed = true
    res.removed++
    res.freedBytes += f.size
  }
  return changed
}

function stateIn(readState: (uid: string) => unknown, uid: string): Obj | null {
  let S: unknown = null
  try {
    S = readState(uid)
  } catch {
    S = null
  }
  return S && typeof S === 'object' && !Array.isArray(S) ? (S as Obj) : null
}

interface SweepResult {
  removed: number
  freedBytes: number
  skipped: boolean
}
// One profile's sweep against what still needs its files (`refs`): never infer anything from not knowing.
function sweepEntry(e: UserEntry, refs: Set<string> | null, now: () => number, graceMs: number, log: Log): SweepResult {
  const res = { removed: 0, freedBytes: 0, skipped: false }
  if (!refs) {
    res.skipped = true
    return res
  }
  const marks = readMarks(e)
  const t = now()
  const reconciled = reconcile(e, refs, marks, t)
  const changed = dropUnreferenced(e, refs, marks, t, graceMs, log, res) || reconciled
  if (changed) {
    try {
      writeMarks(e, marks)
    } catch (err) {
      log.error('media: could not write .gc.json for', e.id, errMessage(err))
    }
  }
  return res
}

// A device just vouched for a file the server already has. If it was on its way out, the
// grace starts over: the state push that references it is usually a second behind.
function touchMark(e: UserEntry, hash: string, now: () => number, log: Log): void {
  try {
    const marks = readMarks(e)
    if (!(hash in marks)) return
    marks[hash] = now()
    writeMarks(e, marks)
  } catch (err) {
    log.error('media: could not write .gc.json for', e.id, errMessage(err))
  }
}

// A file from the shared library into the profile's folder (a hard link when it can be) and its cache.
function copyIn(e: UserEntry, hash: string, src: string, ext: string, size: number): void {
  ensureDir(e.dir)
  const dst = path.join(e.dir, `${hash}.${ext}`)
  const tmp = dst + '.adopt'
  try {
    fs.unlinkSync(tmp)
  } catch {
    /* none */
  }
  try {
    fs.linkSync(src, tmp)
  } catch {
    fs.copyFileSync(src, tmp)
  }
  fs.renameSync(tmp, dst)
  syncDir(e.dir)
  forget(e, hash)
  e.hashes.set(hash, { ext, size })
  e.bytes += size
  e.count++
}

function dropStored(e: UserEntry, hash: string): boolean {
  const f = e.hashes.get(hash)
  if (!f) return false
  try {
    fs.unlinkSync(path.join(e.dir, `${hash}.${f.ext}`))
  } catch (err) {
    if (errCode(err) !== 'ENOENT') throw err
  }
  forget(e, hash)
  return true
}

// Every profile folder: its leftover temp files cleaned, and the folders of known profiles swept.
function sweepFolders(
  dir: string,
  known: Map<string, string>,
  {
    now,
    log,
    orphansLogged,
    sweepOne
  }: { now: () => number; log: Log; orphansLogged: Set<string>; sweepOne: (uid: string) => SweepResult }
) {
  const out = { swept: 0, removed: 0, freedBytes: 0, skipped: 0, orphans: 0, tmp: 0 }
  for (const name of userDirsIn(dir)) {
    out.tmp += cleanTmpOf(path.join(dir, name), HOUR, now())
    const uid = known.get(name)
    if (uid === undefined) {
      out.orphans++
      if (!orphansLogged.has(name)) {
        orphansLogged.add(name)
        log.warn(`media: uploads/${name} belongs to no profile in db.json — left alone`)
      }
      continue
    }
    try {
      const r = sweepOne(uid)
      if (r.skipped) out.skipped++
      else out.swept++
      out.removed += r.removed
      out.freedBytes += r.freedBytes
    } catch (err) {
      log.error('media: sweep failed for', name, errMessage(err))
    }
  }
  return out
}

/** Every file something needs: the profile, or what is kept beside it. Null unless both are known. */
function needed(state: unknown, beside: ReadonlySet<string> | null): Set<string> | null {
  if (!state || !beside) return null
  const refs = referencedHashes(state)
  for (const h of beside) refs.add(h)
  return refs
}

/**
 * The per-instance media store. `dir` is DATA_DIR/uploads. `readState(uid)` returns the
 * profile's stored state, or null when there is none or it does not parse — the store sweeps
 * nobody it gets null for, and nothing at all while `kept()` is null. `now` is injectable so the tests can walk the clock.
 */
export function createMediaStore({
  dir,
  limits,
  now = Date.now,
  readState = () => null,
  kept = () => NONE,
  idleMs = 60000,
  log = console
}: MediaStoreOptions) {
  const L = limits
  const quotaBytes = L.quotaMB > 0 ? Math.round(L.quotaMB * MB) : 0
  const capMB = (kind: MediaKind) =>
    kind === 'video' ? L.videoMB : kind === 'gif' ? L.gifMB : kind === 'audio' ? L.audioMB : L.imageMB
  const capOf = (kind: MediaKind) => Math.round(capMB(kind) * MB)
  const maxCap = Math.max(capOf('image'), capOf('gif'), capOf('video'), capOf('audio'))
  const users = new Map<string, UserEntry>() // safe uid -> { dir, bytes, count, reserved, inflight, hashes }
  const orphansLogged = new Set<string>()

  // Built once per profile from one readdir, then kept current by every write and delete, so
  // a state push never lists a directory.
  function entry(uid: string): UserEntry {
    const id = safe(uid)
    const had = users.get(id)
    if (had) return had
    const e: UserEntry = {
      id,
      dir: path.join(dir, id),
      bytes: 0,
      count: 0,
      reserved: 0,
      inflight: 0,
      hashes: new Map()
    }
    scanUserDir(e)
    users.set(id, e)
    return e
  }
  const usageOf = (e: UserEntry): Usage => ({ bytes: e.bytes, count: e.count, quotaBytes })

  const neededBy = (uid: string) => needed(stateIn(readState, uid), kept())

  function noteState(uid: string, state: unknown): boolean {
    const id = safe(uid)
    // Nothing to do for a profile that never uploaded — and that is the common case, so it
    // costs one stat per profile per process, not a readdir per push.
    if (!users.has(id) && !fs.existsSync(path.join(dir, id))) return false
    const e = entry(uid)
    if (!e.hashes.size) return false
    const marks = readMarks(e)
    // while it is not known what else is needed, a file only ever loses its mark
    const refs = needed(state, kept())
    const changed = reconcile(e, refs ?? referencedHashes(state), marks, refs && now())
    if (changed) writeMarks(e, marks)
    return changed
  }

  function sweep(uid: string, { graceMs = L.gcGraceDays * DAY }: { graceMs?: number } = {}): SweepResult {
    const e = entry(uid)
    if (!e.hashes.size) return { removed: 0, freedBytes: 0, skipped: false }
    return sweepEntry(e, neededBy(uid), now, graceMs, log)
  }

  const userDirs = () => userDirsIn(dir)

  // Unreferenced until the state push that names it arrives; the mark is what lets the
  // grace protect it until then, and what lets it go if that push never comes.
  function markNew(uid: string, e: UserEntry, hash: string): void {
    try {
      if (neededBy(uid)?.has(hash)) return
      const marks = readMarks(e)
      marks[hash] = now()
      writeMarks(e, marks)
    } catch (err) {
      log.error('media: could not mark', e.id, hash, errMessage(err))
    }
  }
  const touch = (e: UserEntry, hash: string) => touchMark(e, hash, now, log)
  // What the bytes received are: they must be what the hash and the declared type say, and within
  // their kind's limits.
  function checkUpload(got: { sha: string; size: number; head: Buffer }, hash: string, category: string, tmp: string) {
    if (got.sha !== hash) throw new MediaError(400, 'hash-mismatch')
    const sn = sniffMedia(got.head)
    if (!sn || sn.category !== category) throw new MediaError(415, 'media-type')
    if (got.size > capOf(sn.kind)) throw new MediaError(413, 'media-too-large', { maxMB: capMB(sn.kind) })
    if (sn.ext === 'mp4' || sn.ext === 'mov') checkVideo(tmp, got.size, L.videoSec)
    return sn
  }
  // Refuses an upload of `need` bytes that the quota has no room for, after letting go of what
  // already sits out its grace period.
  function fitQuota(uid: string, e: UserEntry, need: number): void {
    if (!quotaBytes || e.bytes + e.reserved + need <= quotaBytes) return
    // Space the person already let go of may still be sitting out its grace period; under
    // pressure it gets an hour instead of two weeks.
    try {
      sweep(uid, { graceMs: HOUR })
    } catch (err) {
      log.error('media: quota sweep failed for', e.id, errMessage(err))
    }
    if (e.bytes + e.reserved + need > quotaBytes) {
      throw new MediaError(413, 'media-quota', { usedMB: round1(e.bytes / MB), quotaMB: L.quotaMB })
    }
  }
  const existed = (hash: string, f: Stored): Receipt => ({
    status: 200,
    body: { ok: true, hash, mime: EXT_MIME[f.ext], size: f.size, existed: true }
  })

  async function receive(uid: string, hash: string, req: MediaRequest): Promise<Receipt> {
    if (!HASH_RE.test(hash)) {
      drain(req, maxCap)
      throw new MediaError(400, 'bad-request')
    }
    const e = entry(uid)
    if (e.inflight >= MAX_INFLIGHT) {
      drain(req, 2 * maxCap)
      throw new MediaError(429, 'busy', { retryAfter: 5 }, { 'Retry-After': '5' })
    }
    e.inflight++
    let reserved = 0,
      tmp: string | null = null,
      cap = maxCap
    try {
      const declared = MEDIA_TYPES[contentType(req)]
      if (!declared) throw new MediaError(415, 'media-type')
      cap = capOf(declared.kind)
      const len = contentLength(req)
      if (len != null && len > cap) {
        // Drained like a refusal before receive() (discard): up to twice the LARGEST cap. Twice
        // this kind's cap would cut a photo of 5 MB off at 4 MB with a reset, and a client that
        // hits the reset before the answer reads a network error and tries again forever.
        cap = maxCap
        throw new MediaError(413, 'media-too-large', { maxMB: capMB(declared.kind) })
      }
      // A file this profile already has is taken as it is, unless it is not whole: its size on
      // disk differs from what the cache knows or from what this upload declares (a reset right
      // after an upload, a damaged restore). Then these bytes, checked against the hash below,
      // replace it, instead of the damaged file being vouched for forever.
      const have = intact(e, hash, len)
      if (have) {
        drain(req, 2 * cap)
        touch(e, hash)
        return existed(hash, have)
      }

      // Reserved before a byte is read, so two uploads at once cannot both fit into the space
      // that is only left for one.
      const need = len ?? cap
      fitQuota(uid, e, need)
      e.reserved += need
      reserved = need

      ensureDir(dir)
      ensureDir(e.dir)
      ensureDir(path.join(e.dir, '.tmp'))
      if (L.minFreeMB > 0) {
        const free = freeBytes(e.dir)
        if (free != null && free - need < L.minFreeMB * MB) throw new MediaError(507, 'storage-full')
      }

      tmp = path.join(e.dir, '.tmp', crypto.randomBytes(12).toString('hex'))
      const got = await streamToFile(req, tmp, { max: cap, maxMB: capMB(declared.kind), idleMs })

      const sn = checkUpload(got, hash, declared.category, tmp)

      // The same bytes from another device may have landed while these were streaming. The
      // rename and the cache update below are synchronous, so this check cannot be overtaken.
      const now2 = intact(e, hash, got.size)
      if (now2) {
        touch(e, hash)
        return existed(hash, now2)
      }
      storeFile(e, hash, tmp, sn.ext, got.size)
      tmp = null
      markNew(uid, e, hash)
      return { status: 201, body: { ok: true, hash, mime: sn.mime, size: got.size, existed: false } }
    } catch (err) {
      // Whatever went wrong on this side — a refusal, or the disk — the rest of the body is
      // still on its way, and a request left paused would hold the connection until the
      // request timeout. A client that hung up has nothing left to drain.
      if (!(err && typeof err === 'object' && 'clientGone' in err && err.clientGone)) drain(req, 2 * cap)
      throw err
    } finally {
      if (tmp) {
        try {
          fs.unlinkSync(tmp)
        } catch {
          /* never created, or already gone */
        }
      }
      e.reserved -= reserved
      e.inflight--
    }
  }

  return {
    limits: L,
    /** For a refusal decided before receive() (no session, the hourly budget): takes at most
     *  twice the largest cap off the wire so the answer arrives, then closes the socket, instead
     *  of leaving node to read an unbounded body to its end. */
    discard: (req: MediaRequest): void => drain(req, 2 * maxCap),
    usage: (uid: string): Usage => usageOf(entry(uid)),
    has: (uid: string, hash: string): boolean => entry(uid).hashes.has(hash),
    /** { path, ext, mime, size } of a stored file, or null. Checks the disk, so a file that
     *  vanished from under the cache is forgotten rather than answered with a 500. */
    file: (uid: string, hash: string): StoredFile | null => storedFile(entry(uid), hash),
    receive,
    missing(uid: string, hashes: Iterable<string>): { missing: string[]; usage: Usage } {
      const e = entry(uid)
      // A file that is not whole (intact) counts as missing: the device that has it sends it again.
      return { missing: [...new Set(hashes)].filter(h => !intact(e, h)), usage: usageOf(e) }
    },
    noteState,
    sweep,
    /** The hourly pass. Only profiles in `uids` are swept, and only when their state reads;
     *  a folder that belongs to nobody in db.json is left alone and said so, once per process —
     *  only an admin deleting the profile removes a folder. */
    sweepAll: ({ uids = [], graceMs }: { uids?: Iterable<string>; graceMs?: number } = {}) =>
      sweepFolders(dir, knownIds(uids), {
        now,
        log,
        orphansLogged,
        sweepOne: uid => sweep(uid, graceMs === undefined ? {} : { graceMs })
      }),
    /** A file copied in from the shared library (an import): into the profile's own folder, against
     *  its quota, marked like a fresh upload until the state that names it arrives. A hash the
     *  profile already has is left as it is. */
    adopt(uid: string, hash: string, src: string, ext: string): { existed: boolean; size?: number } {
      if (!HASH_RE.test(hash) || !EXT_MIME[ext]) throw new MediaError(400, 'bad-request')
      const e = entry(uid)
      if (intact(e, hash)) {
        touch(e, hash)
        return { existed: true }
      }
      const size = fs.statSync(src).size
      if (quotaBytes && e.bytes + e.reserved + size > quotaBytes)
        throw new MediaError(413, 'media-quota', { usage: usageOf(e) })
      copyIn(e, hash, src, ext, size)
      markNew(uid, e, hash)
      return { existed: false, size }
    },
    /** One file out of a profile's folder: only the library's admin removal asks, and only for a
     *  file its import copied there. */
    dropFile: (uid: string, hash: string): boolean => dropStored(entry(uid), hash),
    /** Admin delete: the profile's whole folder. */
    removeUser(uid: string): void {
      const id = safe(uid)
      users.delete(id)
      fs.rmSync(path.join(dir, id), { recursive: true, force: true })
    },
    /** Boot: nothing is in flight yet, so every temp file is a leftover. */
    cleanTmp(): number {
      let n = 0
      for (const name of userDirs()) n += cleanTmpOf(path.join(dir, name), 0, now())
      return n
    }
  }
}
