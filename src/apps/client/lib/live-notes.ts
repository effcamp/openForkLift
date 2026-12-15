// Settings > Workout > Live widget: what a switch that is on but shows nowhere says about itself,
// and the moment the preview jumps to when a switch is flipped. Both come from the real thing:
// the sample moments run through glanceView as the notification draws them, so a note is never a
// guess from a formula (the old "No room" notes counted buttons that were not even drawn).
import { t } from '@forklift/core/i18n'
import { glanceView, workButtons } from './live-glance.ts'
import { sampleLive } from './live-samples.ts'
import type { Glance, GlanceKind, GlanceView } from './live-glance.ts'
import type { LiveActivity, LiveSet } from './live-activity.ts'
import type { State } from '@forklift/core/model'

/** The sample moment drawn from: its payload, the notification, and the view with endless room. */
interface Views {
  live: LiveActivity
  all: GlanceView
  card: GlanceView
}
export type OptionKey = 'nextEx' | 'pause' | 'effort' | 'heart' | 'calories'
export type OptionNotes = Record<OptionKey, string | null>

export const KIND_SAMPLE: Record<GlanceKind, string> = {
  lift: 'strength',
  band: 'band',
  hold: 'hold',
  cardio: 'cardio',
  carry: 'carry'
}

function viewsOf(S: State, G: Glance, sample: string, now: number): Views | null {
  let live: LiveActivity | null = null
  try {
    live = sampleLive(S, sample, { glance: G, now })
  } catch {
    live = null
  }
  if (!live) return null
  // `all`: with endless room (the app trims no row), so "not drawn at all" and "cut" differ.
  return {
    live,
    all: glanceView(live.attributes, live.state, 'app', now),
    card: glanceView(live.attributes, live.state, 'android', now)
  }
}

/** Why a button that would be drawn with endless room is missing, or null when it shows. */
function roomNote(views: Views | null, k: string): string | null {
  if (!views || !views.all.buttons.includes(k)) return null
  return views.card.buttons.includes(k) ? null : t('No room on the notification.')
}

/** The same for a chip (heart rate, calories, effort). */
function chipNote(views: Views, keys: readonly string[]): string | null {
  // Not in the payload at all (no heart rate source, nothing rated yet): room is not the reason.
  const st = views.live.state,
    cur: Partial<LiveSet> = st.cur || {}
  const carried =
    (cur.ck || []).some(k => keys.includes(k) && cur.tv?.[k]) ||
    (st.g?.sx || []).some(k => keys.includes(k) && st.tv?.[k])
  if (!carried) return null
  return views.card.chips.some(c => keys.includes(c.k)) ? null : t('No room right now.')
}

/**
 * For each switch of the main page that is on and can lose its place: the note that replaces its
 * subtitle when the notification cannot show it right now, or null when it shows (or is off, or a
 * kind's own setup overrides it).
 */
export function optionNotes(S: State, G: Glance, { now = Date.now() }: { now?: number } = {}): OptionNotes {
  const out: OptionNotes = { nextEx: null, pause: null, effort: null, heart: null, calories: null }
  const set = viewsOf(S, G, 'strength', now)
  if (!set) return out
  // Strength with its own setup ignores these switches: the footer says so, a note would mislead.
  if (!G.kinds.lift) {
    if (G.buttons.nextEx) out.nextEx = roomNote(set, 'next')
    if (G.buttons.pause) out.pause = roomNote(set, 'pause')
    // With the effort button there, the button says it ("RIR 2") and no chip is owed.
    if (G.show.effort && !set.all.buttons.includes('effort')) out.effort = chipNote(set, ['effort', 'effortLast'])
  }
  if (G.show.heart) out.heart = chipNote(set, ['hr'])
  if (G.show.calories) out.calories = chipNote(set, ['kcal'])
  return out
}

const SET_ONLY = ['adjust', 'nextEx', 'pause', 'effort', 'record']
const REST_ONLY = ['next', 'addRest']
const NOT_DONE = ['heart', 'calories', 'look']
/**
 * The moment the preview goes to when option `k` is flipped while `sample` is in view, or null to
 * stay: never away from "Your workout".
 */
export function jumpFor(k: string, sample: string): string | null {
  if (sample === 'live') return null
  if (SET_ONLY.includes(k)) return sample === 'strength' ? null : 'strength'
  if (REST_ONLY.includes(k)) return sample === 'rest' ? null : 'rest'
  if (NOT_DONE.includes(k)) return sample === 'done' ? 'strength' : null
  return null
}

/**
 * Where each picked button of `kind` fits (Per exercise type), from the real view of the kind's
 * sample: `{ k: note | null }`. A button that is not drawn for another reason (no effort scale,
 * no exercise after this one) gets no room note: room is not what it waits for.
 */
export function kindButtonNotes(
  S: State,
  G: Glance,
  kind: GlanceKind,
  { sample = KIND_SAMPLE[kind], now = Date.now() }: { sample?: string; now?: number } = {}
): Record<string, string | null> {
  const views = viewsOf(S, G, sample, now)
  const out: Record<string, string | null> = {}
  for (const k of workButtons(G, kind)) if (k !== 'log') out[k] = roomNote(views, k)
  return out
}
