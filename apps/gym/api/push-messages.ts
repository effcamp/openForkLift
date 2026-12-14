import { NUDGE_COPY } from './nudge-copy.ts'
import type { NudgeCopy } from './nudge-copy.ts'
import { lineIndex } from './nudge.ts'

export interface PushMessage {
  title: string
  body: string
  tag: string
}
interface Copy {
  restTitle: string
  restBody: string
  testBody: string
  dayFallbackTitle: string
  dayRoutineSuffix: string
  dayBody: string
}

const COPY: Record<string, Copy> & { en: Copy } = {
  en: {
    restTitle: 'Rest over 💪',
    restBody: 'Time for your next set.',
    testBody: 'Test notification ✅ This is what alerts look like.',
    dayFallbackTitle: 'Workout planned today',
    dayRoutineSuffix: 'today',
    dayBody: "It's on your plan. Let's go 💪"
  },
  'pt-BR': {
    restTitle: 'Descanso terminado 💪',
    restBody: 'Hora da próxima série.',
    testBody: 'Notificação de teste ✅ É assim que os alertas aparecem.',
    dayFallbackTitle: 'Treino planejado para hoje',
    dayRoutineSuffix: 'hoje',
    dayBody: 'Está no seu plano. Bora treinar 💪'
  },
  id: {
    restTitle: 'Istirahat selesai 💪',
    restBody: 'Saatnya set berikutnya.',
    testBody: 'Notifikasi uji coba ✅ Begini tampilan notifikasinya.',
    dayFallbackTitle: 'Jadwal latihan hari ini',
    dayRoutineSuffix: 'hari ini',
    dayBody: 'Sudah ada di jadwalmu. Ayo mulai latihan 💪'
  },
  cs: {
    restTitle: 'Pauza skončila 💪',
    restBody: 'Čas na další sérii.',
    testBody: 'Testovací oznámení ✅ Takhle vypadají upozornění.',
    dayFallbackTitle: 'Dnes máš v plánu trénink',
    dayRoutineSuffix: 'dnes',
    dayBody: 'Je to v plánu. Jdeme na to 💪'
  }
}

const copyFor = (lang: unknown): Copy => (typeof lang === 'string' ? COPY[lang] : undefined) ?? COPY.en

// A routine's `emoji` field held a literal emoji until the glyph redesign; since then it holds
// an icon key ('dumbbell', 'figureRun') that the app renders as an SVG. A push notification has
// no SVG to render, so an unmapped key reaches the phone as its own name — "dumbbell Push
// today". Keys are ASCII and emoji are not, so anything ASCII is looked up here (falling back
// rather than printing a word), and anything else is already an emoji and passes through.
// Mirrors frontend/src/lib/glyphs.js: GLYPHS is the full set the picker offers.
const DEFAULT_EMOJI = '🏋️'
const GLYPH_EMOJI: Record<string, string> = {
  figureStrength: '🏋️',
  arm: '💪',
  abs: '💥',
  legs: '🦵',
  pullup: '🧗',
  dumbbell: '🏋️',
  barbell: '🏋️',
  kettlebell: '🏋️',
  plate: '🏋️',
  machine: '🏋️',
  figureRun: '🏃',
  bike: '🚴',
  swim: '🏊',
  boxing: '🥊',
  timer: '⏱️',
  stretch: '🤸',
  moon: '🌙',
  heart: '❤️',
  flame: '🔥',
  bolt: '⚡'
}

export function routineEmoji(value: string | null | undefined): string {
  if (!value) return DEFAULT_EMOJI
  if (!/^[A-Za-z]+$/.test(value)) return value
  return GLYPH_EMOJI[value] || DEFAULT_EMOJI
}

/** The end of a rest. `next` is the set waiting ("Bench press, 80 kg × 8"), already in the
 *  person's language from the app; without one the body says it in general words. */
export function restTimerPush(lang: unknown, next: unknown = null): PushMessage {
  const copy = copyFor(lang)
  const line = cleanNext(next)
  return { title: copy.restTitle, body: line || copy.restBody, tag: 'rest-timer' }
}
// What a client may put in the body: one line of plain text, at most 120 characters.
export const cleanNext = (v: unknown): string =>
  typeof v === 'string'
    ? v
        // oxlint-disable-next-line no-control-regex -- control characters are what it takes out
        .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120)
    : ''

export function testPush(lang: unknown): PushMessage {
  return { title: 'ForkLift', body: copyFor(lang).testBody, tag: 'test' }
}

export function dayReminderPush(
  lang: unknown,
  routine: { emoji?: string; name?: string } | null | undefined
): PushMessage {
  const copy = copyFor(lang)
  return {
    title: routine
      ? `${routineEmoji(routine.emoji)} ${String(routine.name)} ${copy.dayRoutineSuffix}`
      : copy.dayFallbackTitle,
    body: copy.dayBody,
    tag: 'day-reminder'
  }
}

// The missed-workout nudge (nudge.ts). Its copy is translated in the frontend packs and generated
// into nudge-copy.ts, so every language the app speaks has it — unlike the strings above, which
// predate that and fall back to English. de-CH is de with ß written ss, as in the frontend
// (lib/i18n-core.js DERIVED_LOCALES).
const nudgeCopyFor = (lang: unknown): NudgeCopy => {
  if (lang === 'de-CH') {
    const ch = (s: string) => s.replace(/ß/g, 'ss')
    return Object.fromEntries(
      Object.entries(NUDGE_COPY.de ?? NUDGE_COPY.en).map(([k, c]) => [
        k,
        { title: ch(c.title), lines: c.lines.map(ch) }
      ])
    )
  }
  return (typeof lang === 'string' ? NUDGE_COPY[lang] : undefined) ?? NUDGE_COPY.en
}
export function nudgePush(
  lang: unknown,
  tone: string,
  routine: { name?: string } | null | undefined,
  iso: string
): PushMessage {
  const all = nudgeCopyFor(lang)
  // Every pack has every tone the English one has (build-nudge-copy.mjs), friendly first of all.
  const copy = (NUDGE_COPY.en[tone] ? all[tone] : all.friendly) ?? { title: '', lines: [] }
  const line = copy.lines[lineIndex(iso, copy.lines.length)] ?? ''
  const name = routine?.name || 'ForkLift'
  return { title: copy.title, body: line.replace('{0}', () => name), tag: 'nudge' }
}
