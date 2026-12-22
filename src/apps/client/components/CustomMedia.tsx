// Stored photos and videos (progress photos, a workout's photos) and a custom exercise's link,
// wherever they show. Media.tsx sends every custom exercise here for its link card.
//
// Nothing here ever loads a file from a server URL. Every file is shown from the local media
// store (lib/media-store.ts); when it is not there yet and this device is signed in to a server
// that stores media, it is fetched into the store first, checked against its sha256, and shown
// from there. That is what makes a paired phone work (an <img src> cannot carry its Bearer token)
// and what keeps a workout showing its pictures offline. Lists only ever load posters.
//
// Videos up to 15 s behave like the catalogue's GIFs: muted, looping, tap to pause — except under
// reduced motion, and while the file is not here on a connection that should not fetch it unasked; there
// the poster shows and a tap plays. Longer videos show their poster and play with sound and the
// browser's own controls on a tap.
//
// Links open after a tap, without an opener or referrer, in the browser or the app that handles
// them; nothing is embedded (the YouTube player was removed in the security cleanup). No link
// fetches a thumbnail or favicon in advance.
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { mediaOf, cleanUrl, linkKind, type MediaRef } from '@forklift/core/media-refs'
import { mediaStore } from '../lib/media-store.ts'
import { fetchToStore, mayFetch } from '../lib/media-sync.ts'
import { prefetchAllowed } from '../lib/prefetch-allowed.ts'
import { LOOP_MAX_SEC } from '../lib/media-limits.ts'
import Icon from './Icon.tsx'

/** What useMediaUrl knows of a file: 'ready' with its URL, else why there is none yet. */
export type MediaStatus = 'ready' | 'loading' | 'idle' | 'missing' | 'offline' | 'none'
interface MediaUrlState {
  url: string | null
  status: MediaStatus
}

/** Opens a link after a tap: sanitised again here, since plan files and backups can bring any
 *  string in, and in a new browsing context with no opener and no Referer. */
export function openExternal(url: unknown) {
  const u = cleanUrl(url)
  if (u) window.open(u, '_blank', 'noopener,noreferrer')
}

/**
 * A URL for one stored file ({ hash, mime, size } — a MediaRef or its poster), from the local
 * store, fetching it there first when it is missing and `auto` allows. { url, status, load }:
 * status 'ready' | 'loading' | 'idle' (not here, waiting for a tap) | 'missing' (nobody has it
 * for this device) | 'offline' | 'none' (no file given). load() fetches now, past the backoff —
 * a tap on a tile that failed.
 */
export function useMediaUrl(
  file: { hash?: unknown; mime?: unknown; size?: unknown; food?: boolean } | null | undefined,
  { auto = true } = {}
) {
  const hash = file && typeof file.hash === 'string' ? file.hash : null
  const canFetch = useStore(s => !!(s.user && s.config?.media))
  const [state, setState] = useState<MediaUrlState>({ url: null, status: hash ? 'loading' : 'none' })
  const [asked, setAsked] = useState(0)
  const [rev, setRev] = useState(0)
  const ready = state.status === 'ready'
  // A file that arrives some other way (the plan's prefetch, another card, the editor) shows up
  // without a tap; and one that failed for lack of a network is tried again when it returns.
  useEffect(() => {
    if (!hash || ready) return
    const bump = () => setRev(v => v + 1)
    const off = mediaStore.subscribe(bump)
    globalThis.addEventListener?.('online', bump)
    return () => {
      off()
      globalThis.removeEventListener?.('online', bump)
    }
  }, [hash, ready])
  useEffect(() => {
    if (!hash) {
      setState({ url: null, status: 'none' })
      return
    }
    let alive = true
    let held = false
    const show = (url: string) => {
      if (!alive) {
        mediaStore.release(hash)
        return
      }
      held = true
      setState({ url, status: 'ready' })
    }
    void (async () => {
      const here = await mediaStore.url(hash).catch(() => null)
      if (here) return show(here)
      if (!alive) return
      if (!canFetch) return setState({ url: null, status: 'missing' })
      if (!auto && !asked) return setState({ url: null, status: 'idle' })
      if (!asked && !mayFetch(hash)) return setState({ url: null, status: 'missing' })
      setState(s => (s.status === 'loading' ? s : { url: null, status: 'loading' }))
      try {
        await fetchToStore(hash, file, { force: asked > 0 })
      } catch (e) {
        if (alive)
          setState({ url: null, status: (e as { code?: unknown } | null)?.code === 'offline' ? 'offline' : 'missing' })
        return
      }
      const got = await mediaStore.url(hash).catch(() => null)
      if (got) show(got)
      else if (alive) setState({ url: null, status: 'missing' })
    })()
    return () => {
      alive = false
      if (held) mediaStore.release(hash)
    }
    // `file` is described by its hash; the rest of it cannot change without the hash changing.
  }, [hash, auto, asked, canFetch, rev])
  return { ...state, load: () => setAsked(n => n + 1) }
}

const reducedMotion = () => {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/* ------------------------------------------------------------------ thumbnails ----------- */

// A still that will not load gets the same neutral tile as an exercise without media, like the
// catalogue's thumbs (#281). While a poster is on its way the tile shows too, so a row never jumps.
export function CustomThumb({ ex }: { ex: { url?: unknown; media?: unknown; custom?: boolean } | null | undefined }) {
  const m = mediaOf(ex)
  const link = m ? null : cleanUrl(ex?.url)
  const poster = useMediaUrl(m?.poster ?? null)
  const [broken, setBroken] = useState<string | null>(null)
  if (poster.url && broken !== poster.url) {
    return (
      <img
        className="thumb"
        loading="lazy"
        decoding="async"
        draggable={false}
        src={poster.url}
        alt=""
        onError={() => setBroken(poster.url)}
      />
    )
  }
  const icon = m?.kind === 'video' || (link && linkKind(link) === 'video') ? 'play' : link ? 'link' : 'dumbbell'
  return (
    <div className="thumb thumb-x">
      <Icon name={icon} />
    </div>
  )
}

/* ------------------------------------------------------------------ links ---------------- */

// #246's card, as a <button> rather than a link: nothing on the page points at the address, so
// the browser has nothing to prefetch or preconnect to.
export function LinkCard({ url, compact, mini }: { url: unknown; compact?: boolean | undefined; mini?: boolean }) {
  const u = cleanUrl(url)
  if (!u) return null
  const video = linkKind(u) === 'video'
  let host = ''
  try {
    host = new URL(u).hostname
  } catch {
    /* cleanUrl already vouched for it */
  }
  return (
    <button
      type="button"
      className={'exlink-card' + (compact ? ' compact' : '') + (mini ? ' mini' : '')}
      data-swipe-ignore
      onClick={e => {
        e.stopPropagation()
        openExternal(u)
      }}
    >
      <span className="exlink-icon">
        <Icon name={video ? 'play' : 'link'} />
      </span>
      <span className="exlink-meta">
        <span className="exlink-title">{video ? t('Watch video') : t('Open link')}</span>
        {!mini && host && (
          <span className="exlink-sub" dir="ltr">
            {host}
          </span>
        )}
      </span>
      <Icon name="chevronRight" className="exlink-arr" />
    </button>
  )
}

/* ------------------------------------------------------------------ the big picture ------- */

// A custom exercise's link card. Its own photo, GIF or video is cut (FEATURES.md #32).
export default function CustomMedia({
  ex,
  compact,
  mini = false
}: {
  ex: { url?: unknown } | null | undefined
  compact?: boolean | undefined
  mini?: boolean | undefined
}) {
  const link = cleanUrl(ex?.url)
  return link ? <LinkCard url={link} compact={compact} mini={mini} /> : null
}

/**
 * One stored photo, GIF or video on its own, with the same rules as an exercise's: an image
 * shows, a GIF plays and a tap stills it, a short clip loops muted, a long one shows its poster
 * and plays with sound and controls on a tap. What the viewer of a workout's photos and videos
 * shows (WorkoutMedia.tsx). `m` must already have passed normalizeMediaRef.
 */
interface FileProps {
  m: MediaRef
  id?: string
  cls: string
  name: string
  toggle?: ReactNode
  mini?: boolean
}
export function MediaView({
  m,
  cls = 'exmedia',
  name = '',
  still = false
}: {
  m: MediaRef | null | undefined
  cls?: string
  name?: string
  still?: boolean
}) {
  if (!m) return null
  const motionless = still || reducedMotion()
  return m.kind === 'video' ? (
    <CustomVideo key={m.hash} m={m} cls={cls} name={name} still={motionless} />
  ) : m.kind === 'gif' ? (
    <CustomGif key={m.hash} m={m} cls={cls} name={name} />
  ) : (
    <CustomImage key={m.hash} m={m} cls={cls} name={name} />
  )
}

// The tile that stands in for a file that is not here: a spinner-less dumbbell (nothing new to
// translate), and a tap that asks again.
const Tile = () => (
  <div className="exmedia-x">
    <Icon name="dumbbell" />
  </div>
)

// A photo that is here; one that is not asks for it again on a tap.
function CustomImage({ m, id, cls, name, toggle }: FileProps) {
  const main = useMediaUrl(m)
  const [broken, setBroken] = useState(false)
  const ok = main.url && !broken
  const onTap = () => {
    if (!ok) {
      setBroken(false)
      main.load()
    }
  }
  return (
    <div className={cls + (ok ? '' : ' broken')} id={id} onClick={onTap}>
      {ok ? (
        <img
          decoding="async"
          draggable={false}
          src={main.url ?? undefined}
          alt={name}
          onError={() => setBroken(true)}
        />
      ) : (
        <Tile />
      )}
      {toggle}
    </div>
  )
}

// Like the catalogue's GIFs: the animation plays, a tap switches to the still (the poster) and
// back, and a file that will not load falls back to the still, then to the tile.
function CustomGif({ m, id, cls, name, toggle, mini }: FileProps) {
  const [playing, setPlaying] = useState(true)
  const main = useMediaUrl(m)
  const poster = useMediaUrl(m.poster ?? null)
  const [failed, setFailed] = useState<'gif' | 'all' | null>(null) // 'gif' → the still is showing; 'all' → the tile
  const showGif = playing && failed == null && !!main.url
  const src = showGif ? main.url : poster.url || (failed == null ? main.url : null)
  const broken = !src || failed === 'all'
  const onTap = () => {
    if (broken || failed) {
      setFailed(null)
      setPlaying(true)
      main.load()
      poster.load()
      return
    }
    setPlaying(p => !p)
  }
  return (
    <div className={cls + (broken ? ' broken' : '')} id={id} onClick={onTap}>
      {broken ? (
        <Tile />
      ) : (
        <img
          decoding="async"
          draggable={false}
          src={src ?? undefined}
          alt={name}
          onError={() => setFailed(showGif ? 'gif' : 'all')}
        />
      )}
      {toggle}
      {!mini && !broken && !failed && (
        <span className="gifhint">
          <Icon name={playing ? 'pause' : 'play'} />
          {playing ? t('tap to pause') : t('tap to play')}
        </span>
      )}
    </div>
  )
}

// iOS plays a video inline and unasked only when it is muted from the start, and React sets
// `muted` as a property after the element exists — too late for Safari's autoplay check. So the
// attribute is written by hand before the source is attached.
const mute = (el: HTMLVideoElement | null) => {
  if (!el) return
  el.muted = true
  el.defaultMuted = true
  el.setAttribute('muted', '')
}

type SetBool = (v: boolean) => void

// Plays the video while it should, pauses it otherwise. A play the browser refuses waits for a tap.
function usePlayWhen(
  ref: RefObject<HTMLVideoElement | null>,
  shouldPlay: boolean,
  url: string | null | undefined,
  setPlaying: SetBool,
  setAsked: (v: boolean | null) => void
) {
  useEffect(() => {
    const el = ref.current
    if (!el || !url) return
    if (shouldPlay) {
      const p = el.play()
      // Refused (no user gesture where the browser wants one): it waits for a tap instead. Only a
      // refusal is one: an AbortError is this effect's own pause() cutting the play() short — a
      // sheet still sliding in is off screen for the observer's first answer — and once the box
      // is on screen the effect asks it to play again.
      if (p && typeof p.then === 'function') {
        p.then(
          () => setPlaying(true),
          (e: { name?: string } | null | undefined) => {
            if (e?.name === 'NotAllowedError') {
              setPlaying(false)
              setAsked(false)
            } else setPlaying(!el.paused)
          }
        )
      }
    } else el.pause()
  }, [ref, shouldPlay, url, setPlaying, setAsked])
}

// Follows whether the box is on screen; a long video that leaves it is paused for good.
function useOnScreen(
  box: RefObject<HTMLDivElement | null>,
  loopRef: RefObject<boolean>,
  setVisible: SetBool,
  setAsked: Dispatch<SetStateAction<boolean | null>>
) {
  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver !== 'function') return undefined
    const io = new IntersectionObserver(([e]) => {
      if (!e) return
      setVisible(e.isIntersecting)
      // A long video leaving the screen stays paused when it comes back: it has sound.
      if (!e.isIntersecting && !loopRef.current) setAsked(a => (a ? false : a))
    })
    io.observe(el)
    return () => io.disconnect()
  }, [box, loopRef, setVisible, setAsked])
}

// The video once it is here, else its poster, else the tile.
function VideoFace({
  m: { main, poster, broken, open, loop, name },
  videoRef: ref,
  setPlaying,
  setBroken
}: {
  m: {
    main: { url: string | null | undefined }
    poster: { url: string | null | undefined }
    broken: boolean
    open: boolean
    loop: boolean
    name: string
  }
  videoRef: RefObject<HTMLVideoElement | null>
  setPlaying: SetBool
  setBroken: SetBool
}) {
  return main.url && !broken ? (
    <video
      ref={el => {
        ref.current = el
        if (el && !open) mute(el)
      }}
      src={main.url}
      poster={poster.url || undefined}
      playsInline
      loop={loop && !open}
      controls={open}
      muted={!open}
      preload={loop ? 'auto' : 'metadata'}
      aria-label={name}
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onError={() => setBroken(true)}
    />
  ) : poster.url && !broken ? (
    <img decoding="async" draggable={false} src={poster.url} alt={name} />
  ) : (
    <Tile />
  )
}

function CustomVideo({ m, id, cls, name, toggle, mini, still }: FileProps & { still: boolean }) {
  const loop = m.dur != null && m.dur <= LOOP_MAX_SEC
  const poster = useMediaUrl(m.poster ?? null)
  // The file itself only comes down unasked where a few MB cost nothing; otherwise on the tap.
  const main = useMediaUrl(m, { auto: prefetchAllowed() })
  const ref = useRef<HTMLVideoElement | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // Whether the box is on screen. Taken as yes until the observer says otherwise, so a browser
  // without one simply plays; with one, the first answer comes within a frame.
  const [visible, setVisible] = useState(true)
  // What a tap asked for: null until the first tap, then play (true) or pause (false).
  const [asked, setAsked] = useState<boolean | null>(null)
  const [playing, setPlaying] = useState(false)
  const [broken, setBroken] = useState(false)
  // A long video is playing with sound and controls since its tap.
  const [open, setOpen] = useState(false)
  // A short clip loops by itself where it may; a long one, or one that may not, waits for a tap.
  // Either way only while it can be seen: a card beside the one on screen (the swipe layout keeps
  // its neighbours rendered), one scrolled away in the list, or a sheet still sliding in does not
  // decode anything.
  const shouldPlay = visible && (asked ?? (loop && !still))

  usePlayWhen(ref, shouldPlay, main.url, setPlaying, setAsked)
  const loopRef = useRef(loop)
  loopRef.current = loop && !open
  useOnScreen(box, loopRef, setVisible, setAsked)

  const onTap = () => {
    if (broken) {
      setBroken(false)
      main.load()
      poster.load()
      return
    }
    if (!main.url) {
      main.load()
      setAsked(true)
      if (!loop) setOpen(true)
      return
    }
    if (!loop) {
      // The first tap on a long video hands it the browser's own controls, with sound; after
      // that the controls are the video's, and taps on it are theirs.
      if (!open) {
        setOpen(true)
        setAsked(true)
      }
      return
    }
    setAsked(!shouldPlay)
  }

  const loading = !main.url && main.status === 'loading'
  const hint = !mini && !broken && !(open && main.url)
  return (
    <div
      ref={box}
      className={cls + (broken || (!main.url && !poster.url) ? ' broken' : '')}
      id={id}
      onClick={open && main.url ? undefined : onTap}
    >
      <VideoFace
        m={{ main, poster, broken, open, loop, name }}
        videoRef={ref}
        setPlaying={setPlaying}
        setBroken={setBroken}
      />
      {toggle}
      {hint && (
        <span className="gifhint">
          <Icon name={playing ? 'pause' : 'play'} />
          {loading ? t('Loading…') : playing ? t('tap to pause') : t('tap to play')}
        </span>
      )}
    </div>
  )
}
