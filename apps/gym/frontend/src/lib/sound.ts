// WebAudio beeps + haptics (ported from the vanilla app). `enabled` gates sound.
//
// iOS needs three things a desktop browser does not (#152, "flash but no beep"):
//  1. The ring/silent switch mutes Web Audio. WebKit gives a page whose only audio is Web Audio
//     the Ambient category, and Ambient obeys the switch — at a gym the phone is usually on
//     silent, so the timer was mute exactly where it mattered. The only way out is the
//     'playback' audio-session type (iOS 17+), which is exclusive: it pauses whatever else the
//     phone is playing, and WebKit never tells that app it may resume. Hence a setting
//     (setPlayOnSilent), off by default, rather than something done for everyone.
//  2. Locking the screen or switching apps moves a running context to 'interrupted'. WebKit
//     only brings it back by itself if it was running when the interruption began; a context
//     that was suspended comes back suspended, and a suspended context makes no sound. So every
//     tone resumes the context first — allowed without a tap once the context has started
//     inside one.
//  3. A context created outside a tap starts 'suspended' and no timer tick can start it.
//     unlock() runs from the taps that lead to a timer (set check, hold start, turning Sounds
//     on) so the context has started before any tick needs it.
//
// The context is suspended again a second after the last tone: an idle context otherwise keeps
// rendering silence for the rest of the page, and under 'playback' keeps the phone's audio
// session busy. (Suspending does NOT hand the phone back to a paused music app — see 1.)
import { REST_SOUNDS, type RestSound } from './rest-sounds.ts'
import { textOf } from './text.ts'

// What older Safari calls the AudioContext, and the iOS 17 audio session (not in lib.dom yet).
type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext }
type SessionNavigator = Navigator & { audioSession?: { type: string } }
const audioWindow = (): AudioWindow => window
const session = (): { type: string } | undefined => (navigator as SessionNavigator).audioSession
/** A buzz: one length in ms, or a pattern. */
export type BuzzPattern = number | number[]

let audioCtx: AudioContext | null = null
let idleTm: ReturnType<typeof setTimeout> | null = null
let idleAt = 0

const ctxFor = (): AudioContext => {
  // One of the two is there wherever a tone is asked for (prepareAudio checks, the callers catch).
  if (!audioCtx || audioCtx.state === 'closed')
    audioCtx = new (window.AudioContext || (audioWindow().webkitAudioContext as typeof AudioContext))()
  return audioCtx
}

const wake = (): AudioContext => {
  const ctx = ctxFor()
  if (ctx.state !== 'running') {
    // Old WebViews answer undefined rather than a promise.
    const p: Promise<void> | undefined = ctx.resume()
    void p?.catch(() => {})
  }
  return ctx
}

// Suspend once every scheduled tone is over. A burst schedules several tones in one go; the
// latest end wins, and a tone scheduled while the timer is pending pushes it out.
const sleepAfter = (endSec: number): void => {
  const at = Date.now() + endSec * 1000 + 1000
  if (at <= idleAt && idleTm) return
  idleAt = at
  clearTimeout(idleTm ?? undefined)
  idleTm = setTimeout(() => {
    idleTm = null
    try {
      if (audioCtx && audioCtx.state === 'running') {
        const p: Promise<void> | undefined = audioCtx.suspend()
        void p?.catch(() => {})
      }
    } catch {
      /* */
    }
  }, at - Date.now())
}

// Timbres richer than a sine, as the strengths of the fundamental and its harmonics. `bright`
// (the fundamental plus three falling harmonics) carries over music and through a phone
// speaker's weak low end without a square wave's buzz; `bell` leans on the 3rd and 5th for a
// struck, glassy ring. The browser normalises a periodic wave to a peak of 1, so the gain alone
// decides how loud it gets. Built once per context; a browser without createPeriodicWave gets
// the nearest built-in shape. android/.../RestTone.java renders the same harmonics.
export const TIMBRES: Record<string, number[]> = { bright: [1, 0.6, 0.35, 0.2], bell: [1, 0.25, 0.5, 0.1, 0.3] }
let waves: Record<string, PeriodicWave> = {}
let wavesCtx: AudioContext | null = null
const setTimbre = (ctx: AudioContext, o: OscillatorNode, name: string): void => {
  if (typeof ctx.createPeriodicWave !== 'function') {
    o.type = 'triangle'
    return
  }
  if (wavesCtx !== ctx) {
    wavesCtx = ctx
    waves = {}
  }
  let wave = waves[name]
  if (!wave) {
    const h = TIMBRES[name] ?? []
    wave = waves[name] = ctx.createPeriodicWave(new Float32Array(h.length + 1), new Float32Array([0, ...h]))
  }
  o.setPeriodicWave(wave)
}

// One tone. The defaults are every beep the app has always made: a sine that reaches 0.35 and
// fades from there at once. `peak`, `hold` (the share of the tone kept at its peak before the
// fade), `timbre` (one of TIMBRES; `bright: true` is the chime's) and `glide` (a frequency the
// tone slides to by its end, for the whistle) exist for the end-of-rest sounds below.
interface ToneShape {
  peak?: number
  hold?: number
  bright?: boolean
  timbre?: string | null
  glide?: number
}
const tone = (
  freq: number,
  dur: number,
  when: number,
  { peak = 0.35, hold = 0, bright = false, timbre = bright ? 'bright' : null, glide = 0 }: ToneShape = {},
  dest: AudioNode | null = null
): void => {
  const ctx = wake()
  const o = ctx.createOscillator(),
    g = ctx.createGain()
  o.connect(g)
  g.connect(dest || ctx.destination)
  if (timbre && TIMBRES[timbre]) setTimbre(ctx, o, timbre)
  else o.type = 'sine'
  const t0 = ctx.currentTime + when
  o.frequency.value = freq
  if (glide > 0) {
    o.frequency.setValueAtTime(freq, t0)
    o.frequency.linearRampToValueAtTime(glide, t0 + dur)
  }
  g.gain.setValueAtTime(0.001, t0)
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.02)
  if (hold > 0) g.gain.setValueAtTime(peak, t0 + dur * hold)
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
  o.start(t0)
  o.stop(t0 + dur + 0.05)
  sleepAfter(when + dur + 0.05)
}

export function beep(enabled: unknown, freq?: number, dur?: number, when?: number): void {
  if (!enabled) return
  try {
    tone(freq || 880, dur || 0.18, when || 0)
  } catch {
    /* */
  }
}

// A run of beeps queued at once ([freq, dur, when] each, `when` in seconds from now), all through
// one gain node, so the whole run can be called off: the tempo guide (components/Tempo.tsx)
// queues a set's every phase inside the Start tap, where it plays on the audio clock even with
// the screen locked, and Stop takes it back. Answers the function that calls it off.
export function queueTones(
  enabled: unknown,
  notes: readonly (readonly (number | undefined)[])[] | null | undefined
): () => void {
  // Not Array.isArray: it would widen the notes to any[].
  if (!enabled || !notes?.length) return () => {}
  try {
    const ctx = wake()
    const bus = ctx.createGain()
    bus.connect(ctx.destination)
    for (const [freq, dur, when] of notes) tone(freq || 880, dur || 0.18, Math.max(0, when || 0), {}, bus)
    return () => {
      try {
        bus.disconnect()
      } catch {
        /* already gone */
      }
    }
  } catch {
    return () => {}
  }
}

// The end of a rest or a hold (store/useUI.js). It used to be three of the beeps above and went
// unheard under music (Discord: "Rest Timer Sound Notification too Quiet"): an exponential fade
// from 0.35 is down to a tenth of that before the tone is half over. So this one
//  - peaks at CHIME_PEAK instead of 0.35. The output clips above 1, and the notes are spaced so
//    that each has stopped before the next starts, so they never add up past the peak;
//  - holds that peak for most of each note instead of fading from the first millisecond;
//  - uses the brighter timbre;
//  - has a shape of its own, high, low, then high and long (E6 B5 E6), that neither the 3-2-1
//    ticks before it (660 Hz), a set tick (1040 Hz) nor the rising finish fanfare has.
// It does not turn other apps down. A web page cannot duck another app's audio: Android only
// grants audio focus to native code, and on iOS the 'playback' session pauses the music (1. above).
//
// Some people preferred the original under music — quieter is not a defect for everyone, e.g.
// headphones at the gym rather than a phone speaker next to a stereo. Settings → "Classic timer
// sound" (S.classicChime) picks between the two without reviving the three separate beep() calls
// this replaced: CLASSIC is the exact same three tones, just driven through the same tone() path
// as the chime below, so both share one gating/try-catch and one sleepAfter bookkeeping.
// The Android app plays this end tone natively while the app is in the background or the screen
// is off (android/.../RestTone.java). Change the notes or the shape here, change them there too.
//
// Settings → Sound (#306) adds a few more to pick from. Each is notes of [freq, dur, when] (and a
// frequency to glide to, for the whistle) played with one shape: a peak, a hold and a timbre.
// Notes that overlap (the bell's ring, the soft one's) have peaks low enough that, decaying from
// the first millisecond, they still stay under 1 when they add up. RestTone.java mirrors every
// one of these, number for number. The table itself is lib/rest-sounds.ts, which has no audio in
// it, so the store and the native alarm can read the choice without this module.
export { CHIME_PEAK, REST_SOUNDS, REST_SOUND_IDS, restSoundOf } from './rest-sounds.ts'
// `kind` is a REST_SOUNDS id; `true` (the old "classic" switch) still means the classic beeps.
export function chime(enabled: unknown, kind?: string | boolean | null): void {
  if (!enabled) return
  const id = kind === true ? 'classic' : textOf(kind)
  // 'chime' is always one of REST_SOUNDS.
  const snd = (Object.hasOwn(REST_SOUNDS, id) ? REST_SOUNDS[id] : REST_SOUNDS.chime) as RestSound
  try {
    for (const [freq, dur, when, glide] of snd.notes) {
      tone(
        freq,
        dur,
        when,
        snd === REST_SOUNDS.classic ? {} : { peak: snd.peak, hold: snd.hold, timbre: snd.timbre, glide }
      )
    }
  } catch {
    /* */
  }
}

// Call from inside a tap. Gets the context created and running while the browser still counts
// this as a user gesture; it goes back to sleep on its own. Nothing audible.
/**
 * Makes the audio context ahead of the first tone, while the phone is idle (review 1.4.6: the
 * first set ticked in a session took a quarter second longer on a slow phone, most of it the
 * context being made inside the tap). It starts suspended, as any context made outside a tap
 * does; unlock() on the first tap resumes it as before. Nothing plays and nothing is asked of
 * the phone's audio session until then.
 */
export function prepareAudio(enabled: unknown): void {
  if (!enabled || typeof window === 'undefined' || !(window.AudioContext || audioWindow().webkitAudioContext)) return
  const idle: (fn: () => void) => unknown = window.requestIdleCallback || ((fn: () => void) => setTimeout(fn, 200))
  idle(() => {
    try {
      if (!audioCtx || audioCtx.state === 'closed') ctxFor()
    } catch {
      /* */
    }
  })
}

export function unlock(enabled: unknown): void {
  if (!enabled) return
  try {
    wake()
    sleepAfter(0)
  } catch {
    /* */
  }
}

// Settings → "Play sounds when the phone is on silent". Offered only where it means something:
// a WebKit with the audio-session API (iOS 17+) on a device that has a ring/silent switch or its
// Control Centre equivalent — iPhone, or an iPad (which reports itself as a Mac with a touch
// screen). macOS Safari has the API but no switch, and other browsers have neither.
// 'playback' ignores the switch (and pauses other apps' music); 'ambient' (falling back to 'auto'
// if unsupported) mixes with background audio while keeping to the switch. WebKit sets no ducking
// option for web pages on iOS, so timer tones cannot duck other apps' audio. Applied by App.jsx
// whenever the setting is loaded or changed.
export const playOnSilentSupported = (): boolean => {
  if (typeof navigator === 'undefined' || !session()) return false
  return appleTouchDevice()
}
// An iPhone or iPad, in Safari, a home-screen web app or the iOS app (an iPad reports itself as
// a Mac with a touch screen). Settings says "Not on iPhone" on the Vibrate row here.
export const appleTouchDevice = (): boolean => {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}
// In the iPhone app the page never takes 'playback' (Discord, baodor: "the app pauses my music").
// The end of a rest rings natively there (RestAlertPlugin.swift tone), which can play through the
// switch and only turns the music down for a moment, so the page stays 'ambient': it mixes with
// whatever plays, and its small beeps (3-2-1, a set tick) keep to the ring/silent switch. In Safari
// and PWAs when "play on silent" is off, 'ambient' avoids WebKit promoting 'auto' to 'playback'
// (mixing without interrupting music; ducking is unavailable to web pages on iOS).
const inApp = (): boolean => import.meta.env.VITE_MOBILE === '1'
export function setPlayOnSilent(on: unknown): void {
  // In the app any WebKit with the API stays 'ambient', whatever it says it is (an iPad, a Mac).
  const s = typeof navigator !== 'undefined' ? session() : undefined
  if (inApp() && s) {
    try {
      s.type = 'ambient'
    } catch {
      /* */
    }
    return
  }
  if (!playOnSilentSupported() || !s) return
  const target = !inApp() && on ? 'playback' : 'ambient'
  try {
    s.type = target
  } catch {
    if (target === 'ambient') {
      try {
        s.type = 'auto'
      } catch {
        /* */
      }
    }
  }
}

// Settings → "Vibrate" (Discord, asierlama): the buzz at the end of a rest or a hold and on a set
// tick, switched on its own the way Sounds is. A page-level switch like setPlayOnSilent, applied
// by App.jsx, so the places that buzz do not each have to read the profile. On by default.
let buzz = true
export function setVibrate(on: unknown): void {
  buzz = on !== false
}
// Offered where the browser can buzz at all: iOS has no navigator.vibrate. The Android app needs
// android.permission.VIBRATE in its manifest, without which the WebView drops every call. The
// iPhone app buzzes through its native side instead (RestAlertPlugin.swift buzz), which App.jsx
// hands in here as the native buzzer.
type Buzzer = (p: BuzzPattern) => unknown
let nativeBuzzer: Buzzer | null = null
export function setNativeBuzzer(fn: unknown): void {
  nativeBuzzer = typeof fn === 'function' ? (fn as Buzzer) : null
}
export const vibrateSupported = (): boolean =>
  !!nativeBuzzer || (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function')
export function vibrate(p: BuzzPattern): void {
  if (!buzz) return
  if (nativeBuzzer) {
    try {
      Promise.resolve(nativeBuzzer(p)).catch(() => {})
    } catch {
      /* */
    }
    return
  }
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(p)
  } catch {
    /* */
  }
}

// Settings → "Vibrate when the phone is on silent" (#375), Android app only. The page's buzz is an
// ordinary one, and a phone on silent drops it; the end of a rest or a hold then goes through the
// native side as an alarm (lib/rest-alert.js buzzAsAlarm), which silent mode lets through. App.jsx
// hands that buzzer in while the setting is on; it answers false when it could not buzz, and the
// page's own buzz stands in. A set tick never comes here: it should not override silent.
let alarmBuzzer: Buzzer | null = null
export function setAlarmBuzzer(fn: unknown): void {
  alarmBuzzer = typeof fn === 'function' ? (fn as Buzzer) : null
}
export function alertBuzz(p: BuzzPattern): void {
  if (!buzz) return
  const native = alarmBuzzer
  if (!native) {
    vibrate(p)
    return
  }
  let asked: Promise<unknown>
  try {
    asked = Promise.resolve(native(p))
  } catch {
    asked = Promise.resolve(false)
  }
  asked.then(
    ok => {
      if (!ok) vibrate(p)
    },
    () => vibrate(p)
  )
}
