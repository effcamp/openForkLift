import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Section, Row, Switch, Segmented, Button } from './ui.tsx'
import { GlanceNotification, GlanceStrip, buttonWords, type LiveGlanceData } from './LiveGlance.tsx'
import { t } from '@forklift/core/i18n'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { MOBILE } from '../lib/mobile.ts'
import { ACTIONS } from '../lib/live-layout.ts'
import * as liveActivityJs from '../lib/live-activity.ts'
import type { LiveStatus } from '../lib/live-activity.ts'
import { openAppSettings } from '../lib/app-settings.ts'
import { recordHintsOn } from '../lib/set-records.ts'
import {
  glanceOf,
  glanceView,
  isDefaultGlance,
  normalizeGlance,
  KINDS,
  KIND_DETAILS,
  KIND_BUTTONS,
  detailsFor,
  workButtons,
  type Glance,
  type GlanceKind,
  type KindPicks
} from '../lib/live-glance.ts'
import { sampleLive, sampleIds, sampleLabel, sampleBase } from '../lib/live-samples.ts'
import { optionNotes, jumpFor, kindButtonNotes, KIND_SAMPLE } from '../lib/live-notes.ts'
import { EFFORT, effortOf } from '@forklift/core/history'
import type { State } from '@forklift/core/model'

// lib/live-activity.ts is looked up on each call: tests mock it with only the calls they need.
const liveStatus = (): Promise<LiveStatus> => liveActivityJs.liveStatus()
const tryLive = (live: LiveGlanceData | null, S: State): Promise<boolean> => liveActivityJs.tryLive(live, S)
const endTryLive = (): Promise<void> => liveActivityJs.endTryLive()
const liveOff = (): boolean => liveActivityJs.liveOff()
const setLiveOff = (v: boolean) => {
  liveActivityJs.setLiveOff(v)
}
const askLiveNotifications = (): Promise<boolean> => liveActivityJs.askLiveNotifications()

// Settings > Workout > Live widget. Three parts, top to bottom: a status card that says whether
// the widget works on this phone (and a switch to turn it off here), the real notification for a
// moment you pick, pinned while you scroll, and switches grouped by
// the moment they belong to. A switch either changes the preview at once (the preview goes to a
// moment that shows it) or says in its own subtitle why not (lib/live-notes.ts); a row that can do
// nothing on this phone or profile is not there at all. Per exercise type control lives one level
// down (LiveWidgetCustomise), for the people who want it.

const kindName = (k: string) =>
  (
    ({ lift: t('Strength'), band: t('Bands'), hold: t('Holds'), cardio: t('Cardio'), carry: t('Carries') }) as Record<
      string,
      string | undefined
    >
  )[k]
const detailName = (k: string) =>
  (
    ({
      effort: t('Effort'),
      record: t('Record hint'),
      partner: t('Superset partner'),
      equip: t('Equipment'),
      notes: t('Notes')
    }) as Record<string, string | undefined>
  )[k]
// The three moments of the main page. The kinds (a hold, cardio, a carry, a band, a superset) are
// previewed where they are set up, on Per exercise type.
const MOMENTS = ['strength', 'rest', 'done']

function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return undefined
    const iv = setInterval(() => {
      if (!document.hidden) setNow(Date.now())
    }, 1000)
    return () => clearInterval(iv)
  }, [on])
  return now
}

/**
 * The notification's preview of `sample` with the setting `G` (the stored one, or Customise's).
 * `off`: the widget is switched off on this phone, so the drawing steps back behind the word.
 */
function GlancePreview({ S, sample, G, off = false }: { S: State; sample: string; G: Glance; off?: boolean }) {
  const timer = useUI(s => s.timer)
  // The samples keep their own clocks, counting down from when the preview opened and starting
  // again just before 0: a rest that ran out drew the set it rests before (TestFlight 67).
  const [base] = useState(() => Date.now())
  const now = useNow(true)
  const at = sampleBase(sample, base, now)
  const live = useMemo(() => {
    try {
      return sampleLive(S, sample, { glance: G, timer, now: at })
    } catch {
      return null
    }
  }, [S, sample, G, timer, at])
  // The stage keeps the tallest card it drew during the visit, so a switch that
  // takes a line away (or a moment with less on it) never moves the list under the preview.
  const fit = useRef<HTMLDivElement>(null)
  const [minH, setMinH] = useState(0)
  useLayoutEffect(() => {
    const h = (fit.current?.firstElementChild as HTMLElement | null | undefined)?.offsetHeight || 0
    if (h > minH) setMinH(h)
  })
  // Parts that join the card later fade in; a card drawn fresh (another moment)
  // fades as a whole instead, so its parts must not each do their own entrance on top.
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    const id = requestAnimationFrame(() => setSettled(sample))
    return () => cancelAnimationFrame(id)
  }, [sample])
  if (!live) return null
  const view = glanceView(live.attributes, live.state, 'android', now)
  // What the preview shows, for a screen reader: one image with the words on it and its buttons.
  // No clock: it ticks.
  const words = [view.heading, view.next, view.title, view.big, view.sub, ...view.chips.map(c => c.t)]
    .filter(Boolean)
    .join(', ')
  const btns = buttonWords(view, live)
  const said =
    `${t('Notification')}, ${sampleLabel(sample)}: ${words}.` +
    (btns.length ? ` ${t('Buttons')}: ${btns.join(', ')}.` : '')
  return (
    <div className={'gl-stage' + (off ? ' off' : '')} role="img" aria-label={off ? `${said} ${t('Off')}.` : said}>
      <div
        ref={fit}
        key={sample}
        className={'gl-fit' + (settled === sample ? ' gl-settled' : '')}
        style={minH ? { minHeight: minH } : undefined}
      >
        <GlanceNotification view={view} live={live} now={now} />
      </div>
      {off && (
        <span className="gl-off" aria-hidden="true">
          {t('Off')}
        </span>
      )}
    </div>
  )
}

/**
 * What the phone says about itself (lib/live-activity.ts liveStatus): null until it answered.
 * Asked again whenever the app comes back to the front, since the way to fix a "no" leads out to
 * the system's settings and back.
 */
function useLiveStatusFresh(): [LiveStatus | null, () => void] {
  const [st, setSt] = useState<LiveStatus | null>(null)
  const alive = useRef(true)
  const ask = useRef<() => void>(() => {})
  ask.current = () =>
    void liveStatus()
      .then(x => {
        if (alive.current) setSt(x)
      })
      .catch(() => {
        if (alive.current) setSt({ allowed: true })
      })
  useEffect(() => {
    alive.current = true
    ask.current()
    const onVisible = () => {
      if (document.visibilityState === 'visible') ask.current()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive.current = false
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return [st, () => ask.current()]
}

/**
 * The preview stays in view while the switches scroll under it (owner: flip a switch, watch the
 * widget change). Pinned under the status bar. Its height goes to --gl-stuck, so a row
 * scrolled into view by the keyboard never lands under it.
 */
function StickyPreview({ children }: { children: ReactNode }) {
  const mark = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const el = mark.current
    if (!el || !box.current || typeof IntersectionObserver === 'undefined') return undefined
    const top = parseFloat(getComputedStyle(box.current).top) || 0
    const io = new IntersectionObserver(
      ([e]) => setStuck(!!e && !e.isIntersecting && e.boundingClientRect.top < top + 1),
      { rootMargin: `-${Math.ceil(top) + 1}px 0px 0px 0px`, threshold: 0 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => {
      el.parentElement?.style.setProperty(
        '--gl-stuck',
        Math.round(el.offsetHeight + (parseFloat(getComputedStyle(el).top) || 0)) + 'px'
      )
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <>
      <div ref={mark} className="gl-sticky-mark" aria-hidden="true" />
      <div ref={box} className={'gl-sticky' + (stuck ? ' stuck' : '')}>
        {children}
      </div>
    </>
  )
}

/**
 * "Try it": the real notification with the moment previewed and the settings as they are. Marked a
 * preview, so its buttons log nothing (WorkoutCardReceiver). Never over a running workout. Ends after TRY_SECONDS, on Stop, or when the page closes; follows the moment
 * and the switches while it runs. When the phone answers that it showed nothing, the row says so
 * and the status is asked again.
 */
function TryIt({
  S,
  G,
  sample,
  status,
  recheck
}: {
  S: State
  G: Glance
  sample: string
  status: LiveStatus | null
  recheck?: () => void
}) {
  const timer = useUI(s => s.timer)
  const [on, setOn] = useState(false)
  const [failed, setFailed] = useState(false)
  const busy = !!S.active
  const ready = !!status
  const build = () => {
    try {
      return sampleLive(S, sample === 'live' ? 'strength' : sample, { glance: G, timer, now: Date.now() })
    } catch {
      return null
    }
  }
  const start = () => {
    setFailed(false)
    return tryLive(build(), S).then(ok => {
      setOn(ok)
      if (!ok) {
        setFailed(true)
        recheck?.()
      }
    })
  }
  const stop = () => {
    setOn(false)
    void endTryLive()
  }
  // Follows the moment and the switches while it runs.
  useEffect(() => {
    if (on && !busy) void tryLive(build(), S)
  }, [sample, G]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!on) return undefined
    const tm = setTimeout(() => setOn(false), (liveActivityJs.TRY_SECONDS as number) * 1000)
    return () => clearTimeout(tm)
  }, [on])
  // A workout that starts takes the card over (its own update replaces the preview).
  useEffect(() => {
    if (busy && on) {
      setOn(false)
      void endTryLive()
    }
  }, [busy]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      void endTryLive()
    },
    []
  )
  const where = t('Pull down from the top to see it with your notifications.')
  const hint = busy ? (
    t('Not while a workout is running. It shows your workout already.')
  ) : failed && !on ? (
    t('Your phone did not show it. “Not showing up?” at the bottom has the usual reasons.')
  ) : on ? (
    <>
      {where} {t('Ends by itself after 2 minutes.')}
    </>
  ) : (
    where
  )
  return (
    <Row
      className="gl-try"
      icon={on ? 'stop' : 'play'}
      iconTint="var(--green)"
      title={on && !busy ? t('Stop') : t('Try it on this phone')}
      subtitle={<span className="gl-try-hint">{hint}</span>}
      onClick={busy || !ready ? undefined : on ? stop : start}
    />
  )
}

/** The kinds whose picks come from Per exercise type, so the main page's switches leave them alone. */
const ownKinds = (G: Glance) => KINDS.filter(k => G.kinds[k])

const NOTE = () =>
  t(
    'A Live Update by the clock on Android 16, a regular notification before that. While a rest runs, it shows the rest’s own buttons.'
  )

// Android's own question first (it can still be answered in place); a "no" that stays a no can
// only be changed in the system's settings.
const allowNotifications = async (recheck?: () => void) => {
  const ok = await askLiveNotifications()
  if (!ok) await openAppSettings()
  recheck?.()
}

/**
 * "Not showing up?": the few reasons the widget stays away that the app can name for certain, the
 * first with the phone's own answer beside it and a way to the setting. (Low Power Mode, Focus and
 * silenced channels are left out: not verified.)
 */
function LiveHelpSheet({ close }: { close: () => void }) {
  const [status] = useLiveStatusFresh()
  return (
    <>
      <h3>{t('Not showing up?')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('It shows up when a workout starts and leaves when you finish.')}
      </div>
      <Section footer={NOTE()}>
        <Row
          icon="bell"
          iconTint="var(--red)"
          title={t('Allow notifications')}
          subtitle={t('Android Settings, Apps, ForkLift, Notifications.')}
          value={status ? (status.allowed ? t('On') : t('Off')) : null}
          accessory="chevron"
          onClick={() => void openAppSettings()}
        />
      </Section>
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
const openLiveHelp = () => useUI.getState().openSheet((close: () => void) => <LiveHelpSheet close={close} />)

/**
 * One switch of the page. Its subtitle is what it does, or, while it is on and the widget cannot
 * show it, why not (`note`); the switch is described by that line, so a screen reader hears it too.
 */
interface OptProps {
  id: string
  icon: string
  tint: string
  title: string
  name?: string
  sub: string
  note?: string | null
  checked: boolean
  onChange: (v: boolean) => void
}
function Opt({ id, icon, tint, title, name = title, sub, note, checked, onChange }: OptProps) {
  const sid = 'gl-o-' + id
  return (
    <Row
      icon={icon}
      iconTint={tint}
      title={title}
      subtitle={
        <span id={sid} className={note ? 'gl-why' : undefined}>
          {note || sub}
        </span>
      }
    >
      <Switch aria-label={name} aria-describedby={sid} checked={checked} onChange={onChange} />
    </Row>
  )
}

type Sw = (group: 'show' | 'buttons', k: string) => (v: boolean) => void
type Notes = ReturnType<typeof optionNotes>
type Status = ReturnType<typeof useLiveStatusFresh>

// The phone's own switch, why Android shows nothing, and the try-it card. A browser only previews.
function StatusSection({
  S,
  G,
  sample,
  status,
  recheck,
  off,
  master
}: {
  S: State
  G: Glance
  sample: string
  status: Status[0]
  recheck: Status[1]
  off: boolean
  master: (v: boolean) => void
}) {
  // Android answered that the app may not show notifications (the status card's second row).
  const blocked = MOBILE && !!status && !status.allowed
  const offFooter =
    MOBILE && !blocked && off ? (
      <>
        {t('Off on this phone. Your choices below still apply to your other devices and the Home Screen widget.')}{' '}
        {t('The rest timer keeps its own notification.')}
      </>
    ) : null
  return (
    <>
      {MOBILE ? (
        <Section className="gl-status" footer={offFooter}>
          <Row icon="layout" iconTint="var(--green)" title={t('Live widget')}>
            <Switch aria-label={t('Live widget')} checked={!off} disabled={!status} onChange={master} />
          </Row>
          {blocked && (
            <Row
              className="gl-warn"
              icon="warning"
              iconTint="var(--orange)"
              title={t('Notifications are off for ForkLift, so Android has nowhere to show this.')}
              accessory="chevron"
              onClick={() => void allowNotifications(recheck)}
            />
          )}
          {!off && !blocked && <TryIt S={S} G={G} sample={sample} status={status} recheck={recheck} />}
        </Section>
      ) : (
        <p className="gl-lede">{t('The notification comes with the phone app. This is how it looks there.')}</p>
      )}
    </>
  )
}

// The buttons and extras while a set is up.
function DuringSet({
  S,
  G,
  notes,
  sw,
  ownNote
}: {
  S: State
  G: Glance
  notes: Notes
  sw: Sw
  ownNote: string | null
}) {
  const effort = effortOf(S)
  const effortWord = effort === 'none' ? undefined : EFFORT[effort].hd
  const effortOn = effort !== 'none'
  return (
    <Section
      title={t('During a set')}
      footer={
        <>
          {ownNote && <>{ownNote} </>}
          {t('Log set is always there. These join it when they make sense, as many as the screen has room for.')}
        </>
      }
    >
      <Opt
        id="adjust"
        icon="slider"
        tint="var(--blue)"
        title={t('Weight and reps')}
        sub={t(
          'Less weight and More weight in the notification. They take both free places, so the other buttons step aside.'
        )}
        checked={G.buttons.adjust}
        onChange={sw('buttons', 'adjust')}
      />
      <Opt
        id="nextEx"
        icon="skipForward"
        tint="var(--indigo, var(--blue))"
        title={t('Next exercise')}
        note={notes.nextEx}
        sub={t('For when someone took your machine.')}
        checked={G.buttons.nextEx}
        onChange={sw('buttons', 'nextEx')}
      />
      <Opt
        id="pause"
        icon="pause"
        tint="var(--grey)"
        title={t('Pause')}
        note={notes.pause}
        sub={t('Pauses the whole workout, clock and all.')}
        checked={G.buttons.pause}
        onChange={sw('buttons', 'pause')}
      />
      {effortOn && (
        <Opt
          id="effort"
          icon="gauge"
          tint="var(--purple)"
          title={effortWord ? t('Effort ({0})', effortWord) : t('Effort')}
          name={t('Effort')}
          note={notes.effort}
          sub={t('How hard the last set was, until you rate this one.')}
          checked={G.show.effort}
          onChange={sw('show', 'effort')}
        />
      )}
      {recordHintsOn(S) && (
        <Opt
          id="record"
          icon="trophy"
          tint="var(--yellow)"
          title={t('Record hints')}
          sub={t('“2 more reps for a record”, on the Home Screen widget.')}
          checked={G.show.record}
          onChange={sw('show', 'record')}
        />
      )}
    </Section>
  )
}

// What a rest and the whole workout show.
function RestAndWorkout({ G, notes, sw }: { G: Glance; notes: Notes; sw: Sw }) {
  return (
    <>
      <Section title={t('During a rest')}>
        <Opt
          id="next"
          icon="chevronRight"
          tint="var(--blue)"
          title={t('What’s next')}
          sub={t('During a rest, the set coming up or the next exercise.')}
          checked={G.show.next}
          onChange={sw('show', 'next')}
        />
      </Section>

      <Section title={t('The whole workout')}>
        <Opt
          id="heart"
          icon="heart"
          tint="var(--red)"
          title={t('Heart rate')}
          note={notes.heart}
          sub={t('From your watch or headphones. Stays out of the way without one.')}
          checked={G.show.heart}
          onChange={sw('show', 'heart')}
        />
        <Opt
          id="calories"
          icon="flame"
          tint="var(--orange)"
          title={t('Calories')}
          note={notes.calories}
          sub={t('A rough running total.')}
          checked={G.show.calories}
          onChange={sw('show', 'calories')}
        />
        <Opt
          id="elapsed"
          icon="stopwatch"
          tint="var(--orange)"
          title={t('Time since start')}
          sub={t('A running clock in the corner while a set is up.')}
          checked={G.show.elapsed}
          onChange={sw('show', 'elapsed')}
        />
      </Section>
    </>
  )
}

// The strip on the workout screen.
function InApp({
  G,
  set,
  stripLive
}: {
  G: Glance
  set: (fn: (g: Glance) => void) => void
  stripLive: ReturnType<typeof sampleLive> | null
}) {
  return (
    <Section
      title={t('In the app')}
      footer={t(
        'What comes after this exercise, plus heart rate and calories when they’re on. The rest is on the screen already.'
      )}
    >
      <Row icon="phoneScreen" iconTint="var(--green)" title={t('Show a strip in the workout')}>
        <Switch
          aria-label={t('Show a strip in the workout')}
          checked={G.card}
          onChange={v =>
            set(g => {
              g.card = v
            })
          }
        />
      </Row>
      {stripLive && (
        <div className="gl-strip-demo gl-card">
          <GlanceStrip live={stripLive} />
        </div>
      )}
    </Section>
  )
}

// Per exercise type, help, and back to the defaults.
function MoreRows({
  G,
  own,
  open,
  reset
}: {
  G: Glance
  own: ReturnType<typeof ownKinds>
  open: (id: string) => void | Promise<void>
  reset: () => void
}) {
  return (
    <Section footer={MOBILE ? NOTE() : null}>
      <Row
        icon="slider"
        iconTint="var(--grey)"
        title={t('Per exercise type')}
        subtitle={t('Pick details and buttons for strength, bands, holds, cardio and carries.')}
        value={own.length ? own.map(kindName).join(', ') : undefined}
        accessory="chevron"
        onClick={() => void open('live-custom')}
      />
      {MOBILE && (
        <Row
          icon="info"
          iconTint="var(--grey)"
          title={t('Not showing up?')}
          accessory="chevron"
          onClick={openLiveHelp}
        />
      )}
      {!isDefaultGlance(G) && (
        <Row icon="reset" iconTint="var(--grey)" title={t('Back to the defaults')} onClick={reset} />
      )}
    </Section>
  )
}

export default function LiveWidgetSettings() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const G = useMemo(() => glanceOf(S), [S.liveWidget, S.liveLayout])
  const [status, recheck] = useLiveStatusFresh()
  const running = sampleIds(S)[0] === 'live'
  const moments = running ? ['live', ...MOMENTS] : MOMENTS
  const [picked, setSample] = useState(running ? 'live' : 'strength')
  const sample = moments.includes(picked) ? picked : 'strength'
  const [off, setOff] = useState(() => MOBILE && liveOff())
  const [said, setSaid] = useState('')
  const momentId = useId()
  const set = (fn: (g: Glance) => void) =>
    update((s: State) => {
      const next = normalizeGlance(glanceOf(s))
      fn(next)
      s.liveWidget = next
    })
  // Flip, then take the preview to a moment that shows the change (never away from "Your workout").
  const jump = (k: string) => {
    const to = jumpFor(k, sample)
    if (to) {
      setSample(to)
      setSaid(sampleLabel(to))
    }
  }
  const sw = (group: 'show' | 'buttons', k: string) => (v: boolean) => {
    set(g => {
      ;(g[group] as Record<string, boolean>)[k] = v
    })
    jump(k)
  }
  const nav = useNavigate()
  const open = (id: string) => nav('/settings/' + id)
  const reset = () => {
    const before = S.liveWidget ?? null
    update((s: State) => {
      s.liveWidget = normalizeGlance(null)
    })
    useUI.getState().toast(t('Back to the defaults.'), {
      action: t('Undo'),
      onAction: () =>
        update((s: State) => {
          if (before == null) delete s.liveWidget
          else s.liveWidget = before
        })
    })
  }
  const own = ownKinds(G)
  const ownNote = own.length
    ? t(
        '{0} use their own picks from Per exercise type, so these switches leave them alone.',
        own.map(kindName).join(', ')
      )
    : null
  const notes = useMemo(() => optionNotes(S, G), [S, G])
  // The strip of the workout screen, drawn under its own switch from the strength moment (which
  // always has an exercise after it, so the strip never comes up empty here).
  const stripLive = useMemo(() => {
    if (!G.card) return null
    try {
      return sampleLive(S, 'strength', { glance: G })
    } catch {
      return null
    }
  }, [S, G])

  const master = (v: boolean) => {
    setLiveOff(!v)
    setOff(!v)
    if (!v) void endTryLive()
  }

  return (
    <div className="gl-settings">
      <StatusSection S={S} G={G} sample={sample} status={status} recheck={recheck} off={off} master={master} />

      <StickyPreview>
        <GlancePreview S={S} sample={sample} G={G} off={MOBILE && off} />
        <span id={momentId} className="vh">
          {t('Preview a moment')}
        </span>
        <Segmented
          className="gl-moments"
          value={sample}
          onChange={setSample}
          ariaLabelledby={momentId}
          options={moments.map(id => ({ value: id, label: sampleLabel(id) }))}
        />
      </StickyPreview>
      <p className="vh" aria-live="polite">
        {said}
      </p>

      <Section
        title={t('Look')}
        footer={
          G.look === 'clean'
            ? t('The set, the clock and the buttons, with up to two extras.')
            : t('Adds a progress bar and up to four extras.')
        }
      >
        <div className="gl-look">
          <Segmented
            value={G.look}
            onChange={v => {
              set(g => {
                g.look = v
              })
              jump('look')
            }}
            options={[
              { value: 'clean', label: t('Clean') },
              { value: 'detailed', label: t('Detailed') }
            ]}
          />
        </div>
      </Section>

      <DuringSet S={S} G={G} notes={notes} sw={sw} ownNote={ownNote} />

      <RestAndWorkout G={G} notes={notes} sw={sw} />

      <InApp G={G} set={set} stripLive={stripLive} />

      <MoreRows G={G} own={own} open={open} reset={reset} />
    </div>
  )
}

/**
 * Why a pick of Per exercise type shows nowhere right now, or null when it shows: a checkmark that
 * changes nothing on the phone is a dead switch, so the row says what it waits for instead.
 */
function detailNote(S: State, k: string) {
  if (k === 'effort' && effortOf(S) === 'none') return t('Effort tracking is off.')
  if (k === 'partner') return t('Only in a superset.')
  if (k === 'notes') return t('When the exercise has a note.')
  return null
}

/** A switch row of Per exercise type: no icon (a plain list under the kind picker), the note under it. */
function Pick({
  id,
  title,
  note,
  checked,
  onChange
}: {
  id: string
  title: string | undefined
  note: string | null | undefined
  checked: boolean
  onChange: () => void
}) {
  const sid = 'gl-p-' + id
  return (
    <Row title={title} subtitle={note ? <span id={sid}>{note}</span> : null}>
      <Switch aria-label={title} aria-describedby={note ? sid : undefined} checked={checked} onChange={onChange} />
    </Row>
  )
}

/** Settings > Workout > Live widget > Per exercise type. */
export function LiveWidgetCustomise() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const G = useMemo(() => glanceOf(S), [S.liveWidget, S.liveLayout])
  const [kind, setKind] = useState<GlanceKind>('lift')
  const details = detailsFor(G, kind)
  const buttons = workButtons(G, kind).filter(k => k !== 'log')
  const own = !!G.kinds[kind]
  const name = kindName(kind)
  // A superset partner shows only in a superset: the strength preview turns into one when it is picked.
  const sample = own && kind === 'lift' && details.includes('partner') ? 'superset' : (KIND_SAMPLE[kind] ?? 'strength')
  const notes = useMemo(
    (): Record<string, string | null> => (own ? kindButtonNotes(S, G, kind, { sample }) : {}),
    [own, G, kind, S, sample]
  )
  const effortOn = effortOf(S) !== 'none'
  const set = (fn: (x: Required<KindPicks>) => KindPicks) =>
    update((s: State) => {
      const next = normalizeGlance(glanceOf(s))
      const cur: Partial<KindPicks> = next.kinds[kind] ?? {}
      next.kinds[kind] = fn({
        d: [...(cur.d ?? detailsFor(next, kind))],
        b: [...(cur.b ?? workButtons(next, kind).filter(k => k !== 'log'))]
      })
      s.liveWidget = next
    })
  // On: this kind starts from exactly what it shows now, so nothing moves at that moment.
  // Off: back to the main page's switches, with a way back to the picks just dropped.
  const setOwn = (v: boolean) => {
    if (v) {
      set(x => x)
      return
    }
    const before = S.liveWidget ?? null
    update((s: State) => {
      const next = normalizeGlance(glanceOf(s))
      delete next.kinds[kind]
      s.liveWidget = next
    })
    useUI.getState().toast(t('Back to the defaults.'), {
      action: t('Undo'),
      onAction: () =>
        update((s: State) => {
          if (before == null) delete s.liveWidget
          else s.liveWidget = before
        })
    })
  }
  const toggle = (list: string[], k: string) => (list.includes(k) ? list.filter(x => x !== k) : [...list, k])
  const detailKeys = (KIND_DETAILS[kind] ?? []).filter(
    k => (k !== 'effort' || effortOn) && (k !== 'record' || recordHintsOn(S))
  )
  const buttonKeys = (KIND_BUTTONS[kind] ?? []).filter(k => k !== 'effort' || effortOn)
  return (
    <div className="gl-settings">
      <div className="gl-preview-head">
        <Segmented
          className="gl-kinds"
          value={kind}
          onChange={setKind}
          options={KINDS.map(k => ({ value: k, label: kindName(k) }))}
        />
      </div>
      <StickyPreview>
        <GlancePreview S={S} sample={sample} G={G} />
      </StickyPreview>
      <Section
        footer={
          own
            ? t('These picks replace the main page’s switches for {0}.', name)
            : t('Follows the main page. Switch this on to pick the details and buttons for this type yourself.')
        }
      >
        <Row icon="slider" iconTint="var(--grey)" title={t('Own setup for {0}', name)}>
          <Switch aria-label={t('Own setup for {0}', name)} checked={own} onChange={setOwn} />
        </Row>
      </Section>
      {own && (
        <Section
          title={t('Details')}
          footer={t('Short words beside the set. Heart rate and calories come from the main page.')}
        >
          {detailKeys.map(k => {
            const on = details.includes(k)
            const note =
              k === 'record'
                ? t('“2 more reps for a record”, on the Home Screen widget.')
                : on
                  ? detailNote(S, k)
                  : null
            return (
              <Pick
                key={k}
                id={'d-' + k}
                title={detailName(k)}
                note={note}
                checked={on}
                onChange={() => set(x => ({ ...x, d: toggle(x.d, k) }))}
              />
            )
          })}
        </Section>
      )}
      {own && (
        <Section
          title={t('Buttons')}
          footer={t('Log set is always there. These join it when they make sense, as many as the screen has room for.')}
        >
          {buttonKeys.map(k => {
            const on = buttons.includes(k)
            return (
              <Pick
                key={k}
                id={'b-' + k}
                title={t(ACTIONS[k]?.label ?? k)}
                note={on ? notes[k] : null}
                checked={on}
                onChange={() => set(x => ({ ...x, b: toggle(x.b, k) }))}
              />
            )
          })}
        </Section>
      )}
    </div>
  )
}
