import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { imgSrc, gifSrc, isVideoSrc, isCustomEx, figureOf } from '../lib/exercises.ts'
import { MOBILE } from '../lib/mobile.js'
import { useStore } from '../store/useStore.js'
import { t, exerciseNameFor } from '../lib/i18n.ts'
import { nameIn } from '../lib/a11y-name.js'
import { exerciseNameText } from '../lib/format.js'
import Icon from './Icon.tsx'
import CustomMedia, { CustomThumb } from './CustomMedia.jsx'
import { reducedMotion } from '../lib/use-swipe-row.ts'
import type { Exercise, State } from '../types/model.ts'

/** An exercise's picture: `compact` for superset cards, `minimizable` on the workout screen. */
export interface MediaProps {
  ex: Exercise
  id?: string
  compact?: boolean
  minimizable?: boolean
  /** The name a screen reader hears for the size toggle, in place of the exercise's. */
  sayAs?: string
}

// An exercise's picture, wherever one shows. A custom exercise goes to CustomMedia.jsx — its
// link, if it has one — and never through imgSrc/gifSrc, which
// name files of the shipped dataset (a stray img/gif on a custom exercise, written by a fork, is
// ignored). The split is by component, not by branch, so each side keeps its own hooks in order.
export default function Media(p: MediaProps) {
  const custom = isCustomEx(p.ex)
  return (
    <>{custom ? <CustomMedia ex={p.ex} compact={p.compact} minimizable={p.minimizable} /> : <BuiltinMedia {...p} />}</>
  )
}

// Big autoplaying animation; tap pauses video clips on the current frame or toggles GIFs to the
// still frame. `compact` shrinks it (superset cards).
// `minimizable` (workout view) adds a persistent minimize/expand control so the animation stops
// eating the screen; the chosen size is saved to settings and carries across exercises and
// future workouts (issue #12). Settings can also turn workout media off entirely
// (gifSize 'off') — then nothing renders here and the exercise card closes up, exactly like
// an exercise without media. Any other/legacy value behaves as 'full'.
function BuiltinMedia({ ex, id, compact, minimizable, sayAs }: MediaProps) {
  // Opens on the still when the system asks for reduced motion; a tap still plays it.
  const [playing, setPlaying] = useState(() => !reducedMotion())
  // 'gif' → the animation failed, the still is showing; 'all' → the still failed too. Media is
  // fetched from wherever the build points (a mount, a CDN): a dropped connection, an expired
  // session on a gated instance or a CDN hiccup used to leave the browser's broken-image glyph
  // on a white block. Now the still stands in for the animation, a neutral tile stands in for
  // both, and a tap tries again — no text, so nothing new to translate.
  const [failed, setFailed] = useState<'gif' | 'all' | null>(null)
  const gifSize = useStore(s => s.S.gifSize)
  const body = useStore(s => figureOf(s.S))
  const update = useStore(s => s.update)
  // The built-in file only (ForkLift cut the downloadable animation packs).
  const gif = gifSrc(ex, body)
  const clip = ex.gif && isVideoSrc(gif) ? gif : null
  const clipSrc = useClipInMemory(clip)
  const mini = minimizable && gifSize === 'mini'
  const hidden = !ex.gif || (minimizable && gifSize === 'off')
  const hasClip = !hidden && failed == null && Boolean(clip && clipSrc)
  const videoRef = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = videoRef.current
    if (!hasClip || !el) return undefined
    if (playing) {
      delete el.dataset.paused
      autoplayMuted(el)
    } else {
      el.dataset.paused = '1'
      el.pause?.()
    }
    return undefined
  }, [hasClip, playing, clipSrc])
  useEffect(() => {
    const el = videoRef.current
    if (!hasClip || !el || typeof IntersectionObserver === 'undefined') return undefined
    const io = clipsInView()
    io.observe(el)
    return () => io.unobserve(el)
  }, [hasClip, clipSrc])
  if (hidden) return null
  const toggleSize = (e: MouseEvent) => {
    e.stopPropagation()
    update((s: State) => {
      s.gifSize = mini ? 'full' : 'mini'
    })
  }
  const showGif = playing && failed == null
  const showingAnim = failed == null && (hasClip || playing)
  const onError = () => {
    setFailed(showingAnim ? 'gif' : 'all')
  }
  const onTap = () => {
    if (failed) {
      setFailed(null)
      setPlaying(true)
      return
    }
    setPlaying(p => !p)
  }
  return (
    <div
      className={'exmedia' + (compact ? ' compact' : '') + (mini ? ' mini' : '') + (failed === 'all' ? ' broken' : '')}
      id={id}
      onClick={onTap}
    >
      {failed === 'all' ? (
        <div className="exmedia-x">
          <Icon name="dumbbell" />
        </div>
      ) : hasClip ? (
        // No poster: Android's WebView went back to it at every loop and stalled there (the
        // still below stands in while the clip loads, so nothing is lost without it).
        <video
          ref={videoRef}
          className="catvid"
          src={clipSrc ?? undefined}
          autoPlay={playing}
          muted
          loop
          playsInline
          disablePictureInPicture
          aria-label={exerciseNameFor(ex)}
          onError={onError}
        />
      ) : showGif && clip ? (
        // the phone app is still reading the clip into memory: the still holds its place
        <img decoding="async" draggable={false} src={imgSrc(ex, body)} alt={exerciseNameFor(ex)} />
      ) : (
        <img
          decoding="async"
          draggable={false}
          src={showGif ? gif : imgSrc(ex, body)}
          alt={exerciseNameFor(ex)}
          onError={onError}
        />
      )}
      {minimizable && (
        // "Barbell Curl: Minimize" for a screen reader: the workout's header has a Minimize of its
        // own, and a superset or a list view has one of these per exercise (P4).
        <button
          className="giftoggle"
          aria-label={nameIn(sayAs || exerciseNameText(ex), mini ? t('Expand') : t('Minimize'))}
          onClick={toggleSize}
        >
          <Icon name={mini ? 'expand' : 'minimize'} />
          {mini ? t('Expand') : t('Minimize')}
        </button>
      )}
      {!mini && !failed && (
        // A button for a screen reader and the keyboard too: the whole media area is the tap target.
        <span
          className="gifhint"
          role="button"
          tabIndex={0}
          aria-label={playing ? t('Pause animation') : t('Play animation')}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onTap()
            }
          }}
        >
          <Icon name={playing ? 'pause' : 'play'} />
          {playing ? t('tap to pause') : t('tap to play')}
        </span>
      )}
    </div>
  )
}

// In the phone app the clips come out of the app package through Capacitor's local server, which
// answers every seek with a fresh, slow read: each loop jumped back to 0 and sat there for one to
// five seconds, and users saw "slow and buggy" animations (the web, with its HTTP cache, never
// did). So the app reads a clip into memory once (20-40 KB) and plays it from there; the last few
// stay, so reopening an exercise is instant. The web keeps its URL and the browser's cache.
const MEMORY_CLIPS = 30
const clipCache = new Map<string, string>() // src -> object URL, oldest first
const clipLoads = new Map<string, Promise<string>>() // src -> pending promise
function loadClip(src: string): Promise<string> {
  const cached = clipCache.get(src)
  if (cached !== undefined) {
    const url = cached
    clipCache.delete(src)
    clipCache.set(src, url) // most recently used last
    return Promise.resolve(url)
  }
  if (!clipLoads.has(src)) {
    clipLoads.set(
      src,
      fetch(src)
        .then(r => (r.ok ? r.blob() : Promise.reject(new Error('HTTP ' + r.status))))
        .then(blob => {
          const url = URL.createObjectURL(blob)
          clipCache.set(src, url)
          while (clipCache.size > MEMORY_CLIPS) {
            const first = clipCache.entries().next().value
            if (!first) break
            const [old, oldUrl] = first
            clipCache.delete(old)
            URL.revokeObjectURL(oldUrl)
          }
          return url
        })
        .finally(() => clipLoads.delete(src))
    )
  }
  return clipLoads.get(src) as Promise<string>
}

export function useClipInMemory(src: string | null | undefined, inApp: boolean = MOBILE) {
  const [url, setUrl] = useState<string | null | undefined>(() => (src && inApp ? clipCache.get(src) || null : src))
  useEffect(() => {
    if (!src || !inApp) {
      setUrl(src)
      return undefined
    }
    let alive = true
    setUrl(clipCache.get(src) || null)
    // A read that fails falls back to the URL itself: playing slowly beats not playing.
    loadClip(src).then(
      u => {
        if (alive) setUrl(u)
        return undefined
      },
      () => {
        if (alive) setUrl(src)
      }
    )
    return () => {
      alive = false
    }
  }, [src, inApp])
  return url
}

// React sets `muted` as a property only, never as the attribute, and Android's WebView (the phone
// app) allows autoplay only for a video that carries the attribute: the loop sat on its first frame
// there while every desktop browser played it. Set it before the first frame and start playback
// ourselves; a refusal leaves the still showing, which a tap can still start.
export function autoplayMuted(el: HTMLVideoElement | null | undefined) {
  if (!el) return
  el.muted = true
  el.defaultMuted = true
  el.setAttribute('muted', '')
  const p = el.play?.()
  if (p && typeof p.catch === 'function') p.catch(() => {})
}

// An exercise's clip plays while it is on screen. Each one used to loop for as long as it was
// mounted: in the List layout every exercise of the workout has one, and five clips nobody could
// see decoded ~28 frames a second each (headless Chrome, synthetic clips). One observer for all of
// them pauses a clip that scrolls out of view and starts it again just before it comes back.
// Without IntersectionObserver (old browsers, tests) the clips simply loop as before.
let clipObserver: IntersectionObserver | null = null
const clipsInView = () =>
  clipObserver ??
  (clipObserver = new IntersectionObserver(
    entries => {
      for (const e of entries) {
        const v = e.target as HTMLVideoElement
        if (e.isIntersecting) {
          if (v.dataset?.paused) continue
          const p = v.play?.()
          if (p && typeof p.catch === 'function') p.catch(() => {})
        } else v.pause?.()
      }
    },
    { rootMargin: '100px 0px' }
  ))
export function autoplayClip(el: HTMLVideoElement | null | undefined) {
  autoplayMuted(el)
  if (!el || typeof IntersectionObserver === 'undefined') return undefined
  const io = clipsInView()
  io.observe(el)
  return () => io.unobserve(el)
}

// A still that will not load (offline and never cached, a lapsed session on a gated instance, a
// CDN hiccup) gets the same neutral tile as an exercise without media, instead of the browser's
// broken-image glyph in a list of them (#281). The failure is remembered per image, so a list
// that re-renders does not ask again; a new exercise in the same slot tries its own.
export function Thumb(p: { ex: Exercise }) {
  // A custom exercise shows its link's icon, or the plain tile: its own photo or video is cut.
  return isCustomEx(p.ex) ? <CustomThumb ex={{ url: p.ex?.url }} /> : <BuiltinThumb {...p} />
}
function BuiltinThumb({ ex }: { ex: Exercise }) {
  const body = useStore(s => figureOf(s.S))
  const src = ex.img ? imgSrc(ex, body) : null
  const [broken, setBroken] = useState<string | null>(null)
  if (!src || broken === src)
    return (
      <div className="thumb thumb-x">
        <Icon name="dumbbell" />
      </div>
    )
  return (
    <img
      className="thumb"
      loading="lazy"
      decoding="async"
      draggable={false}
      src={src}
      alt=""
      onError={() => setBroken(src)}
    />
  )
}
