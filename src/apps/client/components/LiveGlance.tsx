import Icon from './Icon.tsx'
import { t } from '@forklift/core/i18n'
import type { GlanceChip, GlanceClock, GlanceView } from '../lib/live-glance.ts'
import type { LiveActivity } from '../lib/live-activity.ts'

type Words = Record<string, string | undefined>
/** The activity's payload (lib/live-activity.ts). */
export type LiveGlanceData = LiveActivity

// The glance as each surface draws it (lib/live-glance.ts glanceView), for the preview in Settings
// and the strip on the workout screen. Android's notification (WorkoutNotification.glanceCard)
// follows the same rules from the same payload, so what you see here is what the phone shows.

const clockText = (s: number) => {
  const n = Math.max(0, Math.round(s))
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}
/** A clock of the view as it reads at `now`: "1:15" for a countdown, "26:04" since the start. */
export function clockValue(clock: GlanceClock | null | undefined, now = Date.now()) {
  if (!clock) return ''
  if (clock.kind === 'elapsed') return clockText((now - (clock.start ?? now)) / 1000)
  if (clock.left != null) return clockText(clock.left)
  return clockText(((clock.endsAt || now) - now) / 1000)
}

const btnLabel = (k: string, tl: Words | undefined, labels: Words | undefined) =>
  k === 'log'
    ? labels?.done || t('Log set')
    : k === 'stopAuto'
      ? labels?.stopAuto || t('Stop auto')
      : tl?.['a.' + k] || ''

// The details in one line.
function Chips({ chips, hs }: { chips: GlanceChip[]; hs?: string | null | undefined }) {
  if (!chips.length) return null
  return (
    <div className="gl-chips">
      {chips.map(c => (
        <span key={c.k} className="gl-chip">
          {c.k === 'hr' && <Icon name={hs === 'watch' ? 'watch' : 'heart'} className="gl-heart" />}
          {c.t}
        </span>
      ))}
    </div>
  )
}

interface SurfaceProps {
  view: GlanceView
  live: LiveGlanceData
  now?: number
}
/** Android's notification, as a Live Update: text, one clock, a bar, up to three actions. */
export function GlanceNotification({ view, live, now = Date.now() }: SurfaceProps) {
  const st = live.state
  const timed = view.clock && view.clock.kind !== 'elapsed'
  const title =
    view.phase === 'rest' || view.phase === 'switch'
      ? view.heading
      : timed
        ? `${view.heading} · ${view.title}`
        : view.title
  const resting = view.phase === 'rest' || view.phase === 'switch'
  // As WorkoutNotification: a rest is the rest service's card (what's next under the clock, its own
  // Pause, + 15s and Skip); the set card joins the set's line, its big line and the details.
  const text = resting
    ? view.next
      ? `${view.next}: ${view.title}${view.sub ? ', ' + view.sub : ''}${view.big ? ' · ' + view.big : ''}`
      : view.title
    : [view.sub, view.big, ...view.chips.map(c => c.t)].filter(Boolean).join(' · ')
  // Android's actions are words, every one of them (no icons in a notification's action row), so
  // Log set keeps its words there; the effort action says where the set stands, as on the phone.
  const acts = resting
    ? [t('Pause'), '+ 15s', t('Skip')]
    : view.buttons.map(k =>
        k === 'restAdd'
          ? '+15 s'
          : k === 'pause' && view.paused
            ? st.tl?.['a.resume']
            : k === 'effort' && st.cur?.tv?.effort
              ? st.cur.tv.effort
              : btnLabel(k, st.tl, live.attributes.labels)
      )
  return (
    <div className="gl-android" aria-hidden="true">
      <div className="gl-and-head">
        <Icon name="dumbbell" />
        <span>ForkLift</span>
        {view.clock && <span className="gl-and-clock">{clockValue(view.clock, now)}</span>}
      </div>
      <div className="gl-and-body">
        <div className="gl-and-m">
          <div className="gl-and-title">{title}</div>
          {text && <div className="gl-and-text">{text}</div>}
        </div>
      </div>
      {view.progress != null && (
        <span className="gl-bar">
          <i style={{ width: Math.round(view.progress * 100) + '%' }} />
        </span>
      )}
      {acts.length > 0 && (
        <div className="gl-and-acts">
          {acts.map(a => (
            <span key={a}>{a}</span>
          ))}
        </div>
      )}
    </div>
  )
}

/** The notification's buttons as words, in the order it draws them (the preview's spoken label). */
export function buttonWords(view: GlanceView, live: LiveGlanceData) {
  const st = live.state
  if (view.phase === 'rest' || view.phase === 'switch') return [t('Pause'), '+ 15s', t('Skip')]
  const list = view.buttons
    .filter(k => k !== 'log' && k !== 'finish')
    .concat(view.buttons.filter(k => k === 'log' || k === 'finish'))
  return list
    .map(k =>
      k === 'restAdd'
        ? '+15 s'
        : k === 'pause' && view.paused
          ? st.tl?.['a.resume'] || t('Resume')
          : btnLabel(k, st.tl, live.attributes.labels)
    )
    .filter(Boolean)
}

/**
 * The strip on the workout screen: only what the screen itself does not already say, so the
 * exercise and its sets stay where they are. What comes after this exercise, and the heart rate,
 * its zone and the calories when they are shown. Null when there is nothing to add.
 */
export function stripContent(live: LiveGlanceData | null | undefined) {
  const st = live?.state
  const cur = st?.cur
  if (!cur) return null
  const after = (st.unitStarts ?? []).find(x => (x.unit ?? x.entryIdx) !== (cur.unit ?? cur.entryIdx)) ?? null
  const chips = (st.g?.sx ?? []).flatMap(k => {
    const t = st.tv?.[k]
    return t ? [{ k, t }] : []
  })
  return after || chips.length ? { after, chips } : null
}

export function GlanceStrip({ live }: { live: LiveGlanceData }) {
  const c = stripContent(live)
  if (!c) return <p className="gl-strip-empty">{t('Nothing to add right now. The strip shows up when there is.')}</p>
  return (
    <div className="gl-strip">
      {c.after && (
        <div className="gl-strip-next">
          <span className="gl-kicker">{t('After this')}</span>
          <span className="gl-strip-name">{c.after.exName}</span>
        </div>
      )}
      <Chips chips={c.chips} hs={live.state.hs} />
    </div>
  )
}
