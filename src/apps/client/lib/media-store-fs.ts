/* The phone's backend for lib/media-store.ts: plain files in the app's own folder.
 *
 *   Library/opengym-media/<hash>.<playExt>   one file per photo, GIF or video
 *   Library/opengym-media/index.json          { hash: { mime, size, putAt, shownAt, pending, rejected } }
 *
 * Directory.Library is the app's files directory. Android's cloud backup is told to leave the folder out
 * (res/xml/backup_rules.xml): Auto Backup skips an app's WHOLE backup once it passes 25 MB, and
 * that would take the state mirror down with the videos.
 *
 * Files are shown by their file URL through the WebView's local server — no copy into memory,
 * and a long video can seek. That server types a file by its extension and will not hand a
 * .mov to <video> as something it plays, so a MOV is stored as .mp4 (MEDIA_MIMES playExt).
 *
 * Crash safety: a file is written to <name>.part and renamed once complete, and the index is
 * written after the files it lists (1 s debounce, flushed when the app goes to the background).
 * At start the two are reconciled: an index entry without its file is dropped, and a file
 * without an entry is checked against its name's sha256 and kept as pending — the upload is
 * idempotent, and the server's /missing answer decides whether it is needed at all.
 *
 * Big files cross the native bridge as base64 in 3 MB pieces (writeFile, then appendFile), never
 * as one 50 MB string.
 */
import { MEDIA_MIMES } from '@forklift/core/media-refs'
import { sniffKind } from './media-sniff.ts'
import { sha256Hex } from './sha256.ts'
import type { MediaBackend, MediaMeta } from './media-store-idb.ts'
import type * as CapFilesystem from '@capacitor/filesystem'

type FsModule = Pick<typeof CapFilesystem, 'Filesystem' | 'Directory' | 'Encoding'>
/** The file backend: a MediaBackend, plus writing the index now and a file's URL. */
export interface FsBackend extends MediaBackend {
  flush(): Promise<unknown>
  fileUrl(hash: string): Promise<string | null>
}
/** What the backend reaches for; tests hand in fakes. */
export interface FsDeps {
  load?: () => Promise<FsModule>
  core?: () => Promise<{ Capacitor?: { convertFileSrc?: (u: string) => string } }>
  app?: () => Promise<{ App: { addListener(e: 'appStateChange', fn: (s: { isActive: boolean }) => void): unknown } }>
  fetchImpl?: (url: string) => Promise<{ ok: boolean; status: number; blob(): Promise<Blob> }>
  hash?: (blob: Blob) => Promise<string>
  debounceMs?: number
}

const DIR = 'opengym-media'
const INDEX = DIR + '/index.json'
const CHUNK = 3 * 1024 * 1024 // a multiple of 3, so no piece but the last has base64 padding
const FILE_RE = /^([0-9a-f]{64})\.(jpg|png|webp|gif|mp4|webm|wav)$/

/** Uint8Array → base64, in slices small enough for String.fromCharCode's argument limit. */
export function toBase64(u8: Uint8Array): string {
  let s = ''
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000))
  return btoa(s)
}

const fileName = (hash: string, mime: string | undefined): string =>
  hash + '.' + (MEDIA_MIMES[mime ?? '']?.playExt || 'bin')

type Opts = (path: string) => { path: string; directory: CapFilesystem.Directory }
type Recs = Record<string, MediaMeta | null | undefined>

// The saved index, or an empty one when it is missing or not an object.
async function readIndex(FS: FsModule['Filesystem'], opts: Opts, Encoding: FsModule['Encoding']): Promise<Recs> {
  try {
    const r = await FS.readFile({ ...opts(INDEX), encoding: Encoding.UTF8 })
    const parsed: unknown = JSON.parse(r.data as string)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Recs) : {}
  } catch {
    return {}
  }
}

// The names in the media folder; older plugin versions listed bare names.
async function listNames(FS: FsModule['Filesystem'], opts: Opts): Promise<string[]> {
  try {
    const r = await FS.readdir(opts(DIR))
    return ((r.files || []) as unknown as (string | { name?: string } | null)[])
      .map(f => (typeof f === 'string' ? f : f?.name))
      .filter((n): n is string => !!n)
  } catch {
    return []
  }
}

// Drops entries whose file is gone: the file was never renamed into place, or was deleted.
function dropMissing(recs: Recs, present: Set<string>): boolean {
  let changed = false
  for (const [h, r] of Object.entries(recs)) {
    if (!r || !MEDIA_MIMES[r.mime ?? ''] || !present.has(fileName(h, r.mime))) {
      delete recs[h]
      changed = true
    }
  }
  return changed
}

interface AdoptDeps {
  readFileBlob: (name: string) => Promise<Blob>
  hash: (blob: Blob) => Promise<string>
  del: (name: string) => Promise<unknown>
}
// One file found at start: a leftover .part goes, an unlisted file whose bytes match its name is
// listed as pending. True when the index changed.
async function adoptFile(name: string, recs: Recs, { readFileBlob, hash, del }: AdoptDeps): Promise<boolean> {
  if (name.endsWith('.part')) {
    del(name).catch(() => {})
    return false
  }
  const m = FILE_RE.exec(name)
  const h = m?.[1]
  if (!h || recs[h]) return false
  // A file the index never got to list (the app died within the debounce). Its name is
  // its hash; one whose bytes do not match is half a write and goes.
  try {
    const blob = await readFileBlob(name)
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer())
    const sniffed = sniffKind(head)
    if ((await hash(blob)) !== h || !sniffed || !MEDIA_MIMES[sniffed.mime]) throw new Error('mismatch')
    recs[h] = {
      hash: h,
      mime: sniffed.mime,
      size: blob.size,
      putAt: Date.now(),
      shownAt: 0,
      pending: true,
      rejected: false
    }
    return true
  } catch {
    del(name).catch(() => {})
    return false
  }
}

export function fsBackend({
  load = () => import('@capacitor/filesystem'),
  core = () => import('@capacitor/core'),
  app = () => import('@capacitor/app'),
  fetchImpl = (url: string) => globalThis.fetch(url),
  hash = sha256Hex,
  debounceMs = 1000
}: FsDeps = {}): FsBackend {
  // Set by open(); nothing below runs before it has succeeded.
  let FS = null as unknown as FsModule['Filesystem'],
    Directory = null as unknown as FsModule['Directory'],
    Encoding = null as unknown as FsModule['Encoding'],
    convert = (s: string): string => s
  let recs: Record<string, MediaMeta | null | undefined> = {}
  let writeTm: ReturnType<typeof setTimeout> | null = null
  let writing: Promise<unknown> = Promise.resolve()
  const uris = new Map<string, string>()

  const opts = (path: string) => ({ path, directory: Directory.Library })
  const uriOf = async (name: string): Promise<string> => {
    const known = uris.get(name)
    if (known !== undefined) return known
    const { uri } = await FS.getUri(opts(DIR + '/' + name))
    const u = convert(uri)
    uris.set(name, u)
    return u
  }
  const readFileBlob = async (name: string): Promise<Blob> => {
    const r = await fetchImpl(await uriOf(name))
    if (!r.ok) throw new Error('read ' + r.status)
    return r.blob()
  }
  const saveIndex = (): Promise<unknown> => {
    writing = writing
      .then(() =>
        FS.writeFile({ ...opts(INDEX), data: JSON.stringify(recs), encoding: Encoding.UTF8, recursive: true })
      )
      .catch(() => {})
    return writing
  }
  const scheduleIndex = (): void => {
    clearTimeout(writeTm ?? undefined)
    writeTm = setTimeout(() => {
      writeTm = null
      void saveIndex()
    }, debounceMs)
  }
  const flush = (): Promise<unknown> => {
    if (writeTm) {
      clearTimeout(writeTm)
      writeTm = null
      return saveIndex()
    }
    return writing
  }

  return {
    name: 'fs',
    persistent: true,
    flush,
    async open() {
      try {
        const m = await load()
        FS = m.Filesystem
        Directory = m.Directory
        Encoding = m.Encoding
        try {
          const c = await core()
          const toSrc = c?.Capacitor?.convertFileSrc
          if (toSrc) convert = u => toSrc(u)
        } catch {
          /* the raw URI then */
        }
      } catch {
        return false
      }
      try {
        await FS.mkdir({ ...opts(DIR), recursive: true })
      } catch {
        /* already there */
      }
      recs = await readIndex(FS, opts, Encoding)
      const names = await listNames(FS, opts)
      let changed = dropMissing(recs, new Set(names))
      for (const name of names) {
        if (await adoptFile(name, recs, { readFileBlob, hash, del: n => FS.deleteFile(opts(DIR + '/' + n)) }))
          changed = true
      }
      if (changed) await saveIndex()
      app()
        .then(({ App }) =>
          App.addListener('appStateChange', ({ isActive }) => {
            if (!isActive) void flush()
          })
        )
        .catch(() => {})
      return true
    },
    async all() {
      return Object.entries(recs).map(([h, r]) => ({ ...r, hash: h }))
    },
    async getBlob(h: string) {
      const r = recs[h]
      if (!r) return null
      try {
        return await readFileBlob(fileName(h, r.mime))
      } catch {
        return null
      }
    },
    async put(rec: MediaMeta, blob?: Blob | null) {
      // Every caller hands the file in; without one this throws, as it always did.
      if (!blob) throw new TypeError('no file to put')
      const name = fileName(rec.hash, rec.mime)
      const part = DIR + '/' + name + '.part'
      for (let o = 0; o < blob.size || o === 0; o += CHUNK) {
        const data = toBase64(new Uint8Array(await blob.slice(o, o + CHUNK).arrayBuffer()))
        if (o === 0) await FS.writeFile({ ...opts(part), data, recursive: true })
        else await FS.appendFile({ ...opts(part), data })
        if (!blob.size) break
      }
      try {
        await FS.deleteFile(opts(DIR + '/' + name))
      } catch {
        /* not there, as expected */
      }
      await FS.rename({
        from: part,
        to: DIR + '/' + name,
        directory: Directory.Library,
        toDirectory: Directory.Library
      })
      uris.delete(name)
      recs[rec.hash] = { ...rec }
      scheduleIndex()
    },
    async patch(h: string, fields: Partial<MediaMeta>) {
      const r = recs[h]
      if (!r) return
      recs[h] = { ...r, ...fields }
      scheduleIndex()
    },
    async remove(h: string) {
      const r = recs[h]
      if (!r) return
      delete recs[h]
      const name = fileName(h, r.mime)
      uris.delete(name)
      // The file first: a crash in between leaves an index entry without its file, which the
      // next start drops. The other order would leave a file without an entry, which that start
      // would take for an unlisted new one and keep.
      try {
        await FS.deleteFile(opts(DIR + '/' + name))
      } catch {
        /* already gone */
      }
      scheduleIndex()
    },
    async clear() {
      recs = {}
      uris.clear()
      clearTimeout(writeTm ?? undefined)
      writeTm = null
      await writing
      try {
        await FS.rmdir({ ...opts(DIR), recursive: true })
      } catch {
        /* nothing there */
      }
      try {
        await FS.mkdir({ ...opts(DIR), recursive: true })
      } catch {
        /* the next put makes it */
      }
    },
    async fileUrl(h: string) {
      const r = recs[h]
      return r ? uriOf(fileName(h, r.mime)) : null
    }
  }
}
