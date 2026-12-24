/* Backups that carry the photos and videos of custom exercises and of logged workouts.
 *
 * "Export backup (JSON)" stays what it always was: the state, with each exercise's small
 * reference to its file and never the file. "Export with photos & videos" writes a store-only zip
 * (lib/zip.ts) instead:
 *
 *   forklift-backup.json     the very same JSON
 *   media/<sha256>.<ext>     every photo, GIF, video and poster the state refers to
 *   README.txt               what this is and how to bring it back
 *
 * "Import backup" takes either. From a zip, only files the backup's state refers to are taken,
 * and each one only after its type, its size cap and its sha256 agree with its name; they go into
 * the local store as pending, and the usual sync sends them to the server once the imported state
 * is pushed. A file that fails a check is skipped, and its exercise shows the fallback tile until
 * someone adds the picture again.
 *
 * A backup file is someone else's data as much as a plan file is: the imported state's media refs
 * and links go through the same gates as everywhere else (sanitizeCustomMedia).
 */
import { checkProfile } from './saved-data.ts'
import { inNewDays } from './new-days.ts'
import { zipStore, readZip, looksLikeZip, type ZipEntry } from './zip.ts'
import {
  referencedFiles,
  normalizeMediaRef,
  workoutMediaOf,
  cleanUrl,
  MEDIA_MIMES,
  type MediaFile
} from '@forklift/core/media-refs'
import { sniffKind } from './media-sniff.ts'
import { sha256Hex } from './sha256.ts'
import { mediaStore, type MediaStore } from './media-store.ts'
import { DEFAULT_LIMITS, MB, type MediaLimits } from './media-limits.ts'
import { t } from '@forklift/core/i18n'
import { sanitizeAvatar } from './avatar.ts'
import { foodPictureFiles, holdsFood, withoutFood } from './backup-food.ts'

// The server's default cap for a sound of one's own (src/services/api/media.ts MEDIA_AUDIO_MAX_MB).
const AUDIO_MB = 2

export const BACKUP_JSON = 'forklift-backup.json'
// What the 0.1.0 app called it inside the zip: still read.
const OLD_BACKUP_JSON = 'opengym-backup.json'
// .wav: a sound of one's own (lib/user-sounds.ts), exported since v1.4.5 but read back only now.
const MEDIA_ENTRY = /^media\/([0-9a-f]{64})\.(jpg|png|webp|gif|mp4|mov|webm|wav)$/

const README = `ForkLift backup with photos and videos
=====================================

forklift-backup.json  your data - the same file "Export backup (JSON)" writes.
media/               the photos, GIFs and videos of your own exercises and of your
                     workouts, the pictures of your foods and of where you put the
                     tape measure, each named by its SHA-256, plus the small
                     previews shown in lists.

To bring it back: ForkLift -> Settings -> Data & backup -> Import backup, and pick this .zip as it is.
Do not unpack and re-zip it: the app reads zips that are stored, not compressed.
Food (diary, recipes, saved meals, supplements, notes and pictures) that the file holds is not restored by importing it yet.
`

/** The media refs and links of an imported state — each custom exercise's picture and link, each
 *  logged workout's photos and videos — kept only where they pass the same checks as anywhere
 *  else (a workout's list also deduplicated, but not capped: workoutMediaOf caps what shows);
 *  the rest of the state is left as it is. Mutates and returns it. */
/** An imported state as read here: anything at all, its lists looked at one by one. */
interface Loose {
  [key: string]: unknown
  customEx?: unknown
  workouts?: unknown
}
type Rec = Record<string, unknown>
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : [])
export function sanitizeCustomMedia<T extends Loose | null | undefined>(state: T): T {
  for (const c of recs(state?.customEx)) {
    if (!c || typeof c !== 'object') continue
    if ('media' in c) {
      const m = normalizeMediaRef(c.media)
      if (m) c.media = m
      else delete c.media
    }
    if ('url' in c) {
      const u = cleanUrl(c.url)
      if (u) c.url = u
      else delete c.url
    }
  }
  for (const w of recs(state?.workouts)) {
    if (!w || typeof w !== 'object') continue
    // A set's form video is cut (FEATURES.md, 2026-12-13): an older backup's are not brought in.
    for (const e of recs(w.entries)) {
      for (const st of recs(e?.sets)) if (st && typeof st === 'object') delete st.media
    }
    if (!('media' in w)) continue
    // Every ref that passes, not only the ones shown: a file with more than the cap keeps them
    // all, and the workout shows the first WORKOUT_MEDIA_MAX as it would anywhere else.
    const list = workoutMediaOf(w, Infinity)
    if (list.length) w.media = list
    else delete w.media
  }
  // The profile picture (lib/avatar.ts): a well-formed image ref or a known preset, else none.
  sanitizeAvatar(state)
  return state
}

/**
 * The zip for "Export with photos & videos": { blob, included, missing }. Each file comes from the
 * local store, or — signed in — is fetched into it first (`fetchOne`, lib/media-sync.ts
 * fetchToStore). `missing` counts those that could not be had; the export goes ahead without them.
 */
export async function exportBackupZip(
  S: unknown,
  {
    media = mediaStore,
    fetchOne = null,
    now
  }: {
    media?: MediaStore
    fetchOne?: ((hash: string, file: Pick<MediaFile, 'mime' | 'size'>) => Promise<unknown>) | null
    now?: Date
  } = {}
): Promise<{ blob: Blob; included: number; missing: number }> {
  const entries = [{ name: BACKUP_JSON, blob: new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' }) }]
  let missing = 0
  const profile = referencedFiles(S)
  const known = new Set(profile.map(f => f.hash))
  const foods = foodPictureFiles(S).filter(f => !known.has(f.hash) && known.add(f.hash))
  for (const f of [...profile, ...foods]) {
    let rec = await media.get(f.hash)
    if (!rec && fetchOne) {
      try {
        await fetchOne(f.hash, f)
        rec = await media.get(f.hash)
      } catch {
        /* counted below */
      }
    }
    const type = rec?.mime ? MEDIA_MIMES[rec.mime] : undefined
    if (!rec || !type) {
      missing++
      continue
    }
    entries.push({ name: `media/${f.hash}.${type.ext}`, blob: rec.blob })
  }
  entries.push({ name: 'README.txt', blob: new Blob([README], { type: 'text/plain' }) })
  const blob = await zipStore(entries, now ? { now } : undefined)
  return { blob, included: entries.length - 2, missing }
}

const isBackup = (d: unknown): d is Loose & { workouts: unknown[]; routines: unknown[] } =>
  !!d &&
  typeof d === 'object' &&
  !Array.isArray(d) &&
  Array.isArray((d as Loose).workouts) &&
  Array.isArray((d as Loose).routines)

const notBackup = () => Object.assign(new Error('not a ForkLift backup'), { code: 'not-backup' })

/**
 * What to tell someone whose pick did not import. The thrown messages are for
 * a developer ('not-zip', a JSON.parse complaint) and used to be toasted as they were.
 */
export function backupImportError(e: unknown): string {
  const code = (e as { code?: unknown } | null | undefined)?.code
  if (code === 'compressed') return t('That zip was repacked. Import the original backup file.')
  if (code === 'not-backup' || code === 'not-zip' || code === 'encrypted' || e instanceof SyntaxError)
    return t('That file isn’t a ForkLift backup.')
  return t('Couldn’t read that file.')
}

/**
 * Reads a picked backup, .json or .zip (told apart by its first bytes, not its name):
 * { state, unread, files: [{ hash, entry }], zip, food }. `unread`: the records of the file that no screen can read, by
 * their names in the sync. `food`: the file has food in it, which is not restored. `files` are the zip's media entries the state refers
 * to, not yet checked or stored — storeBackupMedia does that, once the import is confirmed.
 * Throws on anything that is not a ForkLift (or openGym) backup.
 */
export interface BackupFile {
  hash: string
  entry: ZipEntry
}
export async function readBackupFile(
  file: Blob
): Promise<{ state: Loose; unread: string[]; files: BackupFile[]; zip: boolean; food: boolean }> {
  let state: unknown,
    files: BackupFile[] = []
  const zip = await looksLikeZip(file)
  if (zip) {
    const entries = await readZip(file)
    const json = entries.find(e => e.name === BACKUP_JSON) || entries.find(e => e.name === OLD_BACKUP_JSON)
    if (!json) throw notBackup()
    state = JSON.parse(await json.blob.text())
    if (!isBackup(state)) throw notBackup()
    const wanted = new Set(referencedFiles(state).map(f => f.hash))
    const seen = new Set()
    for (const e of entries) {
      const m = MEDIA_ENTRY.exec(e.name)
      const hash = m?.[1]
      if (!hash || !wanted.has(hash) || seen.has(hash)) continue
      seen.add(hash)
      files.push({ hash, entry: e })
    }
  } else {
    state = JSON.parse(await file.text())
    if (!isBackup(state)) throw notBackup()
  }
  // Rows no screen can read (a null among the workouts) stay out (lib/saved-data.ts); the file keeps them.
  // The food diary's export rides along in the file (lib/backup-food.ts) but is not part of the profile.
  const read = checkProfile(withoutFood(state))
  return {
    state: sanitizeCustomMedia(inNewDays(read.state)),
    unread: read.broken.filter(b => b.gone && !b.whole).map(b => b.key),
    files,
    zip,
    food: holdsFood(state)
  }
}

/**
 * Checks and keeps a backup's media files: each must sniff as a stored type, stay under that
 * kind's cap, and hash to its name. Kept as pending — the server has not seen them from this
 * device. Resolves { stored, skipped }.
 */
export async function storeBackupMedia(
  files: readonly BackupFile[],
  {
    media = mediaStore,
    limits = DEFAULT_LIMITS
  }: { media?: MediaStore; limits?: Readonly<MediaLimits & { audioMB?: number }> } = {}
): Promise<{ stored: number; skipped: number }> {
  let stored = 0,
    skipped = 0
  const cap: Record<string, number> = {
    image: limits.imageMB,
    gif: limits.gifMB,
    video: limits.videoMB,
    audio: limits.audioMB || AUDIO_MB
  }
  for (const { hash, entry } of files) {
    try {
      const head = new Uint8Array(await entry.blob.slice(0, 64).arrayBuffer())
      const s = sniffKind(head)
      if (!s || !MEDIA_MIMES[s.mime] || entry.size > (cap[s.kind] || 0) * MB) throw new Error('refused')
      const bytes = new Uint8Array(await entry.blob.arrayBuffer())
      if ((await sha256Hex(bytes)) !== hash) throw new Error('tampered')
      await media.put(hash, new Blob([bytes], { type: s.mime }), { mime: s.mime, pending: true })
      stored++
    } catch {
      skipped++
    }
  }
  return { stored, skipped }
}
