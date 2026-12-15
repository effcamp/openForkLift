// The words of the notifications that go out twice: the server sends them as a web push, the phone
// schedules them itself (nudge.ts, checkin-reminder.ts). No imports, so the server loads only this.
export type NudgeTone = 'friendly' | 'guilt' | 'drill'

export const NUDGE_COPY: Record<NudgeTone, { title: string; lines: string[] }> = {
  friendly: {
    title: 'Everything okay?',
    lines: [
      '{0} is still waiting. What’s up?',
      'No {0} today? Even a short session tomorrow counts.',
      'Rough day? {0} will keep. Tomorrow is a fresh start.',
      'Hey, {0} didn’t happen today. All good?'
    ]
  },
  guilt: {
    title: 'I miss you',
    lines: [
      '{0} waited by the door all evening. For you.',
      'The barbell asked about you today. I didn’t know what to say.',
      'Was it something I said? {0} misses you.',
      'I saved you a spot on the bench. It’s still empty.'
    ]
  },
  drill: {
    title: 'Attention, recruit!',
    lines: [
      'Your gains are packing their bags. {0} tomorrow, no excuses!',
      '{0} doesn’t do itself, recruit. Move it!',
      'Excuses don’t lift weights. Report for {0} tomorrow!',
      'Your muscles filed a missing-person report. Show up for {0}!'
    ]
  }
}

/** What a check-in is due for. */
export type DueKind = 'measure' | 'photos' | 'both'

export const CHECKIN_PUSH: Record<'title' | DueKind, string> = {
  title: 'Check-in time',
  measure: 'Your check-in is due. A few numbers, two minutes, then on with your day.',
  photos: 'Progress photo day. Same spot, same light, same proud face.',
  both: 'Check-in and progress photo are due. Five minutes, tops.'
}
