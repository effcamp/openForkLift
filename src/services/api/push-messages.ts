import { lineIndex } from '@forklift/core/nudge'
import { CHECKIN_PUSH, NUDGE_COPY, type DueKind, type NudgeTone } from '@forklift/core/push-copy'

export interface PushMessage {
  title: string
  body: string
  tag: string
}
const COPY = {
  restTitle: 'Rest over 💪',
  restBody: 'Time for your next set.',
  testBody: 'Test notification ✅ This is what alerts look like.',
  dayFallbackTitle: 'Workout planned today',
  dayRoutineSuffix: 'today',
  dayBody: "It's on your plan. Let's go 💪"
}

// A routine's `emoji` field held a literal emoji until the glyph redesign; since then it holds
// an icon key ('dumbbell', 'figureRun') that the app renders as an SVG. A push notification has
// no SVG to render, so an unmapped key reaches the phone as its own name — "dumbbell Push
// today". Keys are ASCII and emoji are not, so anything ASCII is looked up here (falling back
// rather than printing a word), and anything else is already an emoji and passes through.
// Mirrors src/apps/client/lib/glyphs.ts: GLYPHS is the full set the picker offers.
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

/** The end of a rest. `next` is the set waiting ("Bench press, 80 kg × 8"), written by
 *  the app; without one the body says it in general words. */
export function restTimerPush(next: unknown = null): PushMessage {
  const line = cleanNext(next)
  return { title: COPY.restTitle, body: line || COPY.restBody, tag: 'rest-timer' }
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

export function testPush(): PushMessage {
  return { title: 'ForkLift', body: COPY.testBody, tag: 'test' }
}

export function dayReminderPush(routine: { emoji?: string | null; name?: string } | null | undefined): PushMessage {
  return {
    title: routine
      ? `${routineEmoji(routine.emoji)} ${String(routine.name)} ${COPY.dayRoutineSuffix}`
      : COPY.dayFallbackTitle,
    body: COPY.dayBody,
    tag: 'day-reminder'
  }
}

// The missed-workout nudge (nudge.ts). Its words are the ones the phone uses too.
export function nudgePush(tone: string, routine: { name?: string } | null | undefined, iso: string): PushMessage {
  const copy = Object.hasOwn(NUDGE_COPY, tone) ? NUDGE_COPY[tone as NudgeTone] : NUDGE_COPY.friendly
  const line = copy.lines[lineIndex(iso, copy.lines.length)] ?? ''
  const name = routine?.name || 'ForkLift'
  return { title: copy.title, body: line.replace('{0}', () => name), tag: 'nudge' }
}

/** The check-in reminder, on a day with something due (core checkin-reminder.ts). */
export const checkinPush = (kind: DueKind): PushMessage => ({
  title: CHECKIN_PUSH.title,
  body: CHECKIN_PUSH[kind],
  tag: 'checkin'
})
