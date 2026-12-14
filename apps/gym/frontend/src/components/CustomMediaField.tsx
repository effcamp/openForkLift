// The editor's part of a custom exercise's photo, GIF or video, and its link (CustomExForm in
// sheets.jsx). The row follows #295's picture field (horusglez) — the thumb of the draft, a
// tinted Add/Change and a ghost Remove — and the link field is #246's (Vaibhav159).
//
// A picked file is turned into what the state keeps right here (lib/media-ingest.js: re-encoded
// or scrubbed, hashed, with a poster) and put into the local store as pending before the form is
// saved. That order is safe: an abandoned draft's files are unreferenced and the local clean-up
// takes them after an hour; the server marks an upload that nothing references yet and keeps it
// for its grace period, so the state push landing after the upload changes nothing.
//
// The file input accepts image/* and video/* and nothing more specific: iOS converts a HEIC
// photo to JPEG only when the page does not explicitly ask for HEIC, and every format is checked
// on its bytes anyway.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import type { MediaRef } from '../lib/media-refs.ts'
import { mediaStore as mediaStoreJs } from '../lib/media-store.js'
import { MOBILE } from '../lib/mobile.js'
import { limitsFrom, fmtMB } from '../lib/media-limits.js'

/** The local media store, as far as the picker uses it (lib/media-store.js). */
interface MediaStore {
  ready: () => Promise<unknown>
  persistent: boolean
  put: (hash: string, blob: Blob, meta: { mime: string; pending: boolean }) => Promise<unknown>
}

/** What lib/media-ingest.js gives back for a file. */
interface Ingested {
  media: MediaRef
  blobs: { hash: string; blob: Blob; mime: string }[]
  warnings: string[]
}

/** A refused file (lib/media-ingest.js MediaError), or a failed write. */
interface MediaError {
  name?: string
  message?: string
  code?: string
  shrunk?: boolean
  mb?: number
  sec?: number
}

// Typed views, until those lib files are TypeScript.
const mediaStore = mediaStoreJs as unknown as MediaStore
interface Ingest {
  ingestMediaFile: (file: File | Blob, limits: unknown) => Promise<Ingested>
}
interface Shrink {
  shouldShrink: (file: File | Blob, limits: unknown) => boolean
  shrinkVideo: (file: File | Blob, opts: { limits: unknown; onProgress: (p: number) => void }) => Promise<Blob | null>
}

const toast = (m: string) => useUI.getState().toast(m)

// A write the local store refused for room — IndexedDB's quota (Firefox names it its own way), or
// a full phone under the file store. The file itself was fine; saying the browser cannot read it
// would send someone looking for a different file.
const noRoom = (e: MediaError | null | undefined) =>
  e?.name === 'QuotaExceededError' ||
  e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
  /ENOSPC|no space left/i.test(e?.message || '')

/** The sentence for a refused file (MediaError codes from lib/media-ingest.js), or for a device
 *  that had no room to keep it. */
export function mediaErrorText(e: MediaError | null | undefined): string {
  if (noRoom(e)) return t('There is no room left on this device for that file.')
  switch (e?.code) {
    case 'type':
      return t('That file type isn’t supported. Use a photo, a GIF, or an MP4, MOV or WebM video.')
    case 'too-large':
      return e.shrunk
        ? t('That video is still too big after squeezing it. Max {0} MB, so a shorter clip will fit.', fmtMB(e.mb))
        : t('That file is too big. Max {0} MB.', fmtMB(e.mb))
    case 'too-long':
      return t('That video is too long. Max {0} seconds.', e.sec)
    case 'photo-too-big':
      return t('That photo is too large to process on this device.')
    case 'offline':
      return t('You’re offline. Try again once you’re back online.')
    default:
      return t('This browser cannot read that file.')
  }
}

// The ingest is split off and loaded on first use. A failed load is not remembered here, so the
// next pick (back online) tries again.
const loadIngest = (): Promise<Ingest> =>
  (import('../lib/media-ingest.js') as unknown as Promise<Ingest>).catch(() => {
    throw Object.assign(new Error('media ingest did not load'), { code: 'offline' })
  })
/** A busy picker's button: how far a video's shrinking is (0 to 1), or that a file is being read. */
export const busyText = (shrinking: number | null) =>
  shrinking != null ? t('Shrinking the video… {0}%', Math.round(shrinking * 100)) : t('Loading…')

// The video shrinker too (lib/video-shrink.js), only for a video worth shrinking.
const loadShrink = (): Promise<Shrink | null> =>
  (import('../lib/video-shrink.js') as unknown as Promise<Shrink>).catch(() => null)

/**
 * The picking half of a media field, shared by the custom-exercise editor and a workout's photos
 * and videos (WorkoutMedia.jsx) so both run the very same ingest and store path. pick(file)
 * turns a picked file into what the state keeps (lib/media-ingest.js: re-encoded or scrubbed,
 * hashed, with a poster), puts its files into the local store as pending, and resolves the
 * MediaRef — or null after it toasted why not. `note` is the dim line that says where the files
 * will live; `canAdd` is false where nothing could keep them (a server without media, or a
 * browser that cannot store them), `showAdd` false only where the button should not even show,
 * `storable` false where this browser cannot keep a file at all.
 */
export function useMediaPicker() {
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const [busy, setBusy] = useState(false)
  // 0 to 1 while a video is being made smaller before it is kept (lib/video-shrink.js), else null.
  const [shrinking, setShrinking] = useState<number | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  // Whether files picked here outlive the tab: false when IndexedDB is blocked and the store runs
  // in memory — then nothing is offered, since a saved exercise would point at nothing tomorrow.
  const [storable, setStorable] = useState(true)
  useEffect(() => {
    let alive = true
    mediaStore
      .ready()
      .then(() => {
        if (alive) setStorable(mediaStore.persistent)
        return undefined
      })
      .catch(() => {
        if (alive) setStorable(false)
      })
    return () => {
      alive = false
    }
  }, [])
  // Signed in to a server that answered without a `media` block: it predates the feature or has
  // MEDIA_UPLOADS=0. Nothing would ever reach it. A config not known yet (an offline start) is
  // not that answer — a file picked then waits here and goes up once the server is reached. A
  // guest in the browser is on that same server, and what it picks would be owed and never sent
  // once it signs up; a phone in local mode has no server (a config left from an earlier pairing
  // says nothing about it).
  const serverLacks = (!!user || !MOBILE) && !!config && !config.media

  const pick = async (picked: File | Blob | null | undefined): Promise<MediaRef | null> => {
    let file = picked
    if (!file) return null
    setBusy(true)
    setWarning(null)
    try {
      // The ingest (decoders, canvas, the MP4 walk) only loads when someone picks a file.
      // Offline before that code was ever cached, the load fails: that is no fault of the file.
      const { ingestMediaFile } = await loadIngest()
      const limits = limitsFrom(config)
      // A big video is made smaller here first, with its progress on the button. Whatever goes
      // wrong there, the clip as it was is what the ingest gets.
      let shrunk = false
      const vs = await loadShrink()
      if (vs?.shouldShrink(file, limits)) {
        setShrinking(0)
        let last = 0
        const small = await vs
          .shrinkVideo(file, {
            limits,
            onProgress: p => {
              const r = Math.floor(p * 100)
              if (r !== last) {
                last = r
                setShrinking(p)
              }
            }
          })
          .catch(() => null)
        setShrinking(null)
        if (small) {
          file = small
          shrunk = true
        }
      }
      let out: Ingested
      try {
        out = await ingestMediaFile(file, limits)
      } catch (e) {
        if (shrunk && e) (e as MediaError).shrunk = true
        throw e
      }
      for (const b of out.blobs) await mediaStore.put(b.hash, b.blob, { mime: b.mime, pending: true })
      // A guest's or a local phone's copy is the only one: ask the browser not to evict it under
      // storage pressure. Best effort, and absent on plain http.
      if (!user) {
        try {
          globalThis.navigator?.storage?.persist?.()?.catch?.(() => {})
        } catch {
          /* not offered */
        }
      }
      if (out.warnings.includes('codec'))
        setWarning(t('This video may not play on every device. MP4 (H.264) plays everywhere.'))
      return out.media
    } catch (e) {
      toast(mediaErrorText(e as MediaError))
      return null
    } finally {
      setBusy(false)
      setShrinking(null)
    }
  }
  // What a busy button says: how far the shrinking is, or that the file is being read.
  const busyLabel = busyText(shrinking)
  const note = !storable
    ? t('This browser cannot store photos or videos here.')
    : serverLacks
      ? t('Your server does not store photos and videos yet.')
      : !user
        ? t('Kept on this device only. Export with photos & videos keeps a copy.')
        : null
  return {
    pick,
    busy,
    busyLabel,
    shrinking,
    warning,
    setWarning,
    note,
    storable,
    showAdd: !serverLacks,
    canAdd: !busy && storable && !serverLacks
  }
}

// A custom exercise's link to a video or guide. Its own photo, GIF or video is cut (FEATURES.md
// #32, 2026-12-13); the picker above stays for progress photos and the avatar.
export default function CustomMediaField({
  url,
  onChange
}: {
  url?: string | null
  onChange: (patch: { url: string }) => void
}) {
  return (
    <div className="cmf">
      <input
        className="input cmf-link"
        type="url"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        dir={url ? 'ltr' : undefined}
        placeholder={t('Video or guide link (optional)')}
        value={url || ''}
        onChange={e => onChange({ url: e.target.value })}
      />
    </div>
  )
}
