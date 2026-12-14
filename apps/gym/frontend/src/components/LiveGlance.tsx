import Icon from './Icon.tsx'
import { BrandMark } from './BrandLogo.tsx'
import { t } from '../lib/i18n.ts'
import { islandChips as islandChipsJs } from '../lib/live-glance.js'
import { useState, type SyntheticEvent } from 'react'

/** A clock of the view (lib/live-glance.js glanceView). */
export interface GlanceClock {
  kind: 'rest' | 'hold' | 'countin' | 'elapsed'
  endsAt?: number | null
  left?: number | null
  start?: number
}
export interface GlanceChip {
  k: string
  t: string
}
export interface GlanceStep {
  f: string
  t: string
}
/** What a surface draws (lib/live-glance.js glanceView). */
export interface GlanceView {
  phase: 'work' | 'hold' | 'rest' | 'switch' | 'done'
  clock: GlanceClock | null
  since: number | null
  heading: string
  title: string
  next?: string
  sub: string
  big: string
  chips: GlanceChip[]
  note: string
  progress: number | null
  buttons: string[]
  steps: GlanceStep[]
  logWords: boolean
  paused: boolean
  /** "3/12": sets done of all, for the island's pill when the set has no short line. */
  count?: string
  /** The exercise's still, when the picture is on. */
  still?: string | null
}
type Words = Record<string, string | undefined>
/** A unit's first set in the activity's state: which exercise comes after this one. */
interface UnitStart {
  unit?: number | string
  entryIdx?: number
  exName?: string
}
/** The activity's payload (lib/live-activity.js), as far as these views read it. */
export interface LiveGlanceData {
  attributes: { labels?: Words }
  state: {
    tl?: Words
    hs?: string
    tv?: Words
    g?: { sx?: string[] }
    cur?: { unit?: number | string; entryIdx?: number; tv?: { effort?: string } } | null
    unitStarts?: UnitStart[]
  }
}

// Typed views, until lib/live-glance.js is TypeScript.
const islandChips = islandChipsJs as (view: GlanceView) => GlanceChip[]

// The glance as each surface draws it (lib/live-glance.js glanceView), for the preview in Settings
// and the strip on the workout screen. The Swift views (ios/App/App/WidgetViews.swift, the
// "glance" part) and Android's notification (WorkoutNotification.glanceCard) follow the same
// rules from the same payload, so what you see here is what the phone shows.

// A still that is not there (a web build without the media) leaves no broken-picture icon behind.
export const hideBroken = (e: SyntheticEvent<HTMLImageElement>) => {
  e.currentTarget.style.visibility = 'hidden'
}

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

// The button's look on the platform: its icon and, for the primary, its word.
const BTN: Record<string, { icon?: string; text?: string; sub?: string } | undefined> = {
  log: { icon: 'check' },
  restSkip: { icon: 'skipForward' },
  restAdd: { text: '+15' },
  next: { icon: 'chevronRight' },
  wDown: { icon: 'minus', sub: 'scale' },
  wUp: { icon: 'plus', sub: 'scale' },
  rDown: { icon: 'minus', sub: 'repeat' },
  rUp: { icon: 'plus', sub: 'repeat' },
  effort: { icon: 'gauge' },
  pause: { icon: 'pause' },
  warm: { icon: 'sunrise' },
  addSet: { icon: 'plusCircle' },
  stopAuto: { icon: 'stop' },
  finish: { icon: 'flag' }
}
const btnLabel = (k: string, tl: Words | undefined, labels: Words | undefined) =>
  k === 'log'
    ? labels?.done || t('Log set')
    : k === 'stopAuto'
      ? labels?.stopAuto || t('Stop auto')
      : tl?.['a.' + k] || ''

interface ButtonsProps {
  list: string[]
  tl?: Words | undefined
  labels?: Words | undefined
  paused?: boolean
  effort?: string
  logWords?: boolean
  primaryLast?: boolean
  className?: string
}
function Buttons({
  list,
  tl,
  labels,
  paused,
  effort = '',
  logWords = true,
  primaryLast = true,
  className = 'gl-btns'
}: ButtonsProps) {
  if (!list.length) return null
  const order = primaryLast
    ? [...list.filter(k => k !== 'log' && k !== 'finish'), ...list.filter(k => k === 'log' || k === 'finish')]
    : list
  return (
    <div className={className}>
      {order.map(k => {
        const d = BTN[k] ?? {}
        const primary = k === 'log' || k === 'finish'
        const label = k === 'pause' && paused ? tl?.['a.resume'] || t('Resume') : btnLabel(k, tl, labels)
        // Log set says its words only when it is the only button (glanceView logWords); the effort
        // button says where the set stands ("RIR 2"), as on the phone.
        const words = primary && (k !== 'log' || logWords)
        return (
          <span
            key={k}
            className={'gl-btn' + (primary ? ' gl-primary' : '') + (primary && !words ? ' gl-icon-only' : '')}
            role="img"
            aria-label={label}
          >
            {k === 'effort' && effort ? (
              <bdi>{effort}</bdi>
            ) : (
              d.icon && <Icon name={k === 'pause' && paused ? 'play' : d.icon} />
            )}
            {d.sub && <Icon name={d.sub} className="gl-btn-sub" />}
            {d.text && <span>{d.text}</span>}
            {words && <span>{label}</span>}
          </span>
        )
      })}
    </div>
  )
}

/** iOS's − and + beside the numbers they change: "− 80 kg + × − 8 +". */
function Steps({ steps, tl, sub }: { steps: GlanceStep[]; tl?: Words | undefined; sub?: string }) {
  if (!steps?.length) return null
  return (
    <div className="gl-steps">
      {steps.map((x, i) => (
        <span key={x.f} className="gl-step">
          {i > 0 && <span className="gl-step-x">×</span>}
          <span className="gl-btn gl-step-btn" role="img" aria-label={tl?.['a.' + x.f + 'Down'] || ''}>
            <Icon name="minus" />
          </span>
          <span className="gl-step-v">{x.t}</span>
          <span className="gl-btn gl-step-btn" role="img" aria-label={tl?.['a.' + x.f + 'Up'] || ''}>
            <Icon name="plus" />
          </span>
        </span>
      ))}
      {sub && <span className="gl-sub gl-step-sub">{sub}</span>}
    </div>
  )
}

/** The time since the start, small, under a rest's or a hold's clock. */
const Since = ({ start, now }: { start: number | null; now: number }) =>
  start ? (
    <span className="gl-since">
      <Icon name="stopwatch" />
      {clockValue({ kind: 'elapsed', start }, now)}
    </span>
  ) : null

// The details in one line, as WidgetViews.swift GlanceChips draws them: the chips, then on the Lock
// Screen the record hint after them (`note`), which gives way with an ellipsis when the line is full.
function Chips({ chips, hs, note = '' }: { chips: GlanceChip[]; hs?: string | undefined; note?: string }) {
  if (!chips.length && !note) return null
  return (
    <div className="gl-chips">
      {chips.map(c => (
        <span key={c.k} className="gl-chip">
          {c.k === 'hr' && <Icon name={hs === 'watch' ? 'watch' : 'heart'} className="gl-heart" />}
          {c.t}
        </span>
      ))}
      {note && (
        <span className="gl-note">
          <Icon name="trophy" />
          <span>{note}</span>
        </span>
      )}
    </div>
  )
}

// A still that did not load (a web build without the media, a pack not downloaded yet) leaves a
// quiet grey tile with the picture glyph, not a white square: the place is still spoken for.
function Still({
  src,
  size = 44,
  className = 'gl-still'
}: {
  src?: string | null | undefined
  size?: number
  className?: string
}) {
  const [bad, setBad] = useState<string | null>(null)
  if (!src) return null
  const missing = bad === src
  return (
    <span
      className={className + (missing ? ' gl-still-none' : '')}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}
    >
      {missing ? (
        <Icon name="image" />
      ) : (
        <img src={src} alt="" width="180" height="180" loading="lazy" decoding="async" onError={() => setBad(src)} />
      )}
    </span>
  )
}

/** The iPhone's Lock Screen (and the Smart Stack of a paired Apple Watch). */
interface SurfaceProps {
  view: GlanceView
  live: LiveGlanceData
  now?: number
  stillSrc?: string | null | undefined
}
export function GlanceLock({ view, live, now = Date.now(), stillSrc }: SurfaceProps) {
  const st = live.state
  const timed = view.clock && view.clock.kind !== 'elapsed'
  const effort = live.state.cur?.tv?.effort || ''
  const stepped = view.steps?.length > 0
  return (
    <div className={'gl-lock gl-' + view.phase} aria-hidden="true">
      {timed ? (
        <div className="gl-top gl-split">
          <div className="gl-timer">
            <span className="gl-kicker">{view.heading}</span>
            <span className="gl-countdown">{clockValue(view.clock, now)}</span>
            <Since start={view.since} now={now} />
          </div>
          <div className="gl-head">
            {view.next && <span className="gl-kicker">{view.next}</span>}
            <span className="gl-title">{view.title}</span>
            {view.big && <span className="gl-sub gl-strong">{view.big}</span>}
            {view.sub && <span className="gl-sub">{view.sub}</span>}
          </div>
        </div>
      ) : stepped ? (
        // − + beside the numbers: the title on one line (a small still before it), the steppers
        // in place of the big line, the set's line after them while it fits.
        <div className="gl-top gl-top-line">
          <Still src={stillSrc} size={28} />
          <span className="gl-title">{view.title}</span>
          {view.clock && (
            <div className="gl-elapsed">
              <Icon name="stopwatch" />
              {clockValue(view.clock, now)}
            </div>
          )}
        </div>
      ) : (
        <div className="gl-top">
          <Still src={stillSrc} />
          <div className="gl-head">
            <span className="gl-title">{view.title}</span>
            {/* With the still, the numbers sit beside it under the title, so nothing is squeezed. */}
            {stillSrc && view.big ? (
              <span className="gl-bigline">
                <span className={'gl-big' + (view.big.length > 14 ? ' gl-big-long' : '')}>{view.big}</span>
                {view.sub && <span className="gl-sub">{view.sub}</span>}
              </span>
            ) : (
              !view.big && view.sub && <span className="gl-sub">{view.sub}</span>
            )}
          </div>
          {view.clock && (
            <div className="gl-elapsed">
              <Icon name="stopwatch" />
              {clockValue(view.clock, now)}
            </div>
          )}
        </div>
      )}
      {stepped && <Steps steps={view.steps} tl={st.tl} sub={view.sub} />}
      {!timed && !stepped && !stillSrc && view.big && (
        <div className="gl-bigrow">
          <span className={'gl-big' + (view.big.length > 14 ? ' gl-big-long' : '')}>{view.big}</span>
          {view.sub && <span className="gl-sub">{view.sub}</span>}
        </div>
      )}
      <Chips chips={view.chips} hs={st.hs} note={view.note} />
      <div className="gl-foot">
        {view.progress != null ? (
          <span className="gl-bar">
            <i style={{ width: Math.round(view.progress * 100) + '%' }} />
          </span>
        ) : (
          <span className="gl-fill" />
        )}
        <Buttons
          list={view.buttons}
          tl={st.tl}
          labels={live.attributes.labels}
          paused={view.paused}
          effort={effort}
          logWords={view.logWords}
        />
      </div>
    </div>
  )
}

/** The Dynamic Island: the pill beside the camera, then the view a long press opens. */
export function GlanceIsland({ view, pill, live, now = Date.now(), stillSrc }: SurfaceProps & { pill?: string }) {
  const st = live.state
  const timed = view.clock && view.clock.kind !== 'elapsed'
  const elapsed = view.clock?.kind === 'elapsed'
  const stepped = view.steps?.length > 0
  const effort = live.state.cur?.tv?.effort || ''
  // As WidgetViews.swift GlanceIslandTrailing/Bottom: the clock on the right (the rest's, else the
  // time since the start when it is on, else the set's numbers), the numbers under it otherwise.
  return (
    <div className="gl-island-wrap" aria-hidden="true">
      <span className="gl-cap">{t('While you use other apps')}</span>
      <div className="gl-pill">
        <span className="gl-pill-side">
          {stillSrc ? <Still src={stillSrc} size={24} /> : <BrandMark height={11} />}
        </span>
        <span className="gl-cam" />
        <span className="gl-pill-side end">
          <bdi>{timed ? clockValue(view.clock, now) : pill}</bdi>
        </span>
      </div>
      <span className="gl-cap">{t('When you touch and hold it')}</span>
      <div className="gl-island">
        <div className="gl-isl-row">
          <div className="gl-head">
            {view.next && <span className="gl-kicker">{view.next}</span>}
            <span className="gl-title">{view.title}</span>
            {view.sub && <span className="gl-sub">{view.sub}</span>}
          </div>
          {timed ? (
            <div className="gl-timer end">
              <span className="gl-kicker">{view.heading}</span>
              <span className="gl-countdown sm">{clockValue(view.clock, now)}</span>
            </div>
          ) : elapsed ? (
            <div className="gl-elapsed">
              <Icon name="stopwatch" />
              {clockValue(view.clock, now)}
            </div>
          ) : (
            !stepped && view.big && <div className="gl-isl-big">{view.big}</div>
          )}
        </div>
        {stepped ? (
          <Steps steps={view.steps} tl={st.tl} />
        ) : (
          (timed || elapsed) && view.big && <div className="gl-sub gl-strong">{view.big}</div>
        )}
        <div className="gl-foot">
          <Chips chips={islandChips(view)} hs={st.hs} />
          <Buttons
            list={view.buttons}
            tl={st.tl}
            labels={live.attributes.labels}
            paused={view.paused}
            effort={effort}
            logWords={view.logWords}
          />
        </div>
      </div>
    </div>
  )
}

/** Android's notification, as a Live Update: text, one clock, a bar, up to three actions. */
export function GlanceNotification({ view, live, now = Date.now(), stillSrc }: SurfaceProps) {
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
        <Still src={stillSrc} className="gl-and-img" />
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

/** The buttons of a surface as words, in the order it draws them (the preview's spoken label). */
export function buttonWords(view: GlanceView, live: LiveGlanceData, surface: string) {
  const st = live.state
  if (surface === 'android' && (view.phase === 'rest' || view.phase === 'switch'))
    return [t('Pause'), '+ 15s', t('Skip')]
  const steps = (view.steps || []).flatMap(x => [st.tl?.['a.' + x.f + 'Down'], st.tl?.['a.' + x.f + 'Up']])
  const list = view.buttons
    .filter(k => k !== 'log' && k !== 'finish')
    .concat(view.buttons.filter(k => k === 'log' || k === 'finish'))
  return [
    ...steps,
    ...list.map(k =>
      k === 'restAdd'
        ? '+15 s'
        : k === 'pause' && view.paused
          ? st.tl?.['a.resume'] || t('Resume')
          : btnLabel(k, st.tl, live.attributes.labels)
    )
  ].filter(Boolean)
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
