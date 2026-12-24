import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import {
  fromMeasurementDisplay,
  lengthUnitOf,
  measurementUnit,
  toMeasurementDisplay
} from '@forklift/core/measurements'
import {
  dueSpots,
  inTapeRange,
  isRoundOver,
  isScheduled,
  lastBefore,
  nextOpen,
  pickSpots,
  resultOf,
  roundSpots,
  saveTries,
  skipSpot,
  SPOT_GROUPS,
  SPOT_KEYS,
  spotLabel,
  spotsOf,
  spread,
  triesOf,
  wantsMore,
  withSchedule,
  type RoundSpotView
} from '@forklift/core/measure-round'
import { keptPlace } from '@forklift/core/measure-place'
import { checkinNames, reminderOf } from '@forklift/core/checkin-reminder'
import { newReadingId } from '@forklift/core/weigh-ins'
import type { State } from '@forklift/core/model'
import { everyLabel, saveCheckinReminder } from '../components/CheckinReminder.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { useKeepsPlaces, useSpotPhoto } from '../components/spot-photo.ts'
import { SpotPhoto } from '../components/SpotPlace.tsx'
import { SpotTape, TapeButtons, TapeDetails } from '../components/SpotTape.tsx'
import TapeSpot from '../components/TapeSpot.tsx'
import { Button, NumberField, Row, Section, Switch } from '../components/ui.tsx'
import { nameIn } from '../lib/a11y-name.ts'
import { forgetScan, keptScan } from '../lib/label-scan.ts'
import { revealAboveKeyboard } from '../lib/native-keyboard.ts'
import { useToday } from '../lib/today.ts'
import { useWakeLock } from '../lib/wakelock.ts'
import { spotPlaceSheet } from '../sheets.tsx'
import { editGymRecords } from '../store/gym-records.ts'
import { useStore } from '../store/useStore.ts'
import {
  onTapePress,
  startTape,
  stopTape,
  tapeAgain,
  tapeGoesOn,
  tapeStays,
  useTape,
  type Refused
} from '../store/useTape.ts'
import { useUI } from '../store/useUI.ts'
import './measure-round.css'

// The guided round of measurements (#552): what to measure, one spot per screen, and what it came to. Every try is saved
// as it is made, so there is nothing to lose: whoever leaves goes on later the same day. The rules are core's
// (measure-round.ts); docs/design/MEASURING.md says why they are what they are.
//
// A number comes in through Spot's `take`, in cm: from the field, or from a tape with a button (store/useTape.ts).

/** Where the tape goes: the picture's name (components/TapeSpot.tsx) and the words, by group. */
const HOW: Record<string, { picture: string; where: () => string } | undefined> = {
  neck: { picture: 'neck', where: () => t('Just below the larynx, level all the way round.') },
  chest: {
    picture: 'chest',
    where: () => t('Across the nipples. Chest relaxed, arms hanging, breathed out normally.')
  },
  waist: { picture: 'waist', where: () => t('Around the navel. Belly relaxed, breathed out normally.') },
  hips: { picture: 'hips', where: () => t('Around the widest part of the backside. Feet together.') },
  forearms: { picture: 'forearm', where: () => t('Around the thickest part. Arm hanging, hand relaxed.') },
  arms: { picture: 'upperArm', where: () => t('Around the thickest part. Arm hanging and relaxed.') },
  flexed: { picture: 'flexed', where: () => t('Around the highest point. Elbow bent, muscles tensed.') },
  thighs: { picture: 'thigh', where: () => t('Around the thickest part. Leg relaxed, weight on both feet.') },
  calves: { picture: 'calf', where: () => t('Around the thickest part. Leg relaxed, weight on both feet.') }
}
const howOf = (key: string) => HOW[SPOT_GROUPS.find(g => g.keys.includes(key))?.id ?? '']
const sideOf = (key: string) => (key.endsWith('Left') ? 'left' : key.endsWith('Right') ? 'right' : null)

const edit = (change: (S: State) => void) => editGymRecords(change)
/** A length in cm as it is shown: the number, and with its unit. */
const shown = (S: State, cm: number) => fmtNum(toMeasurementDisplay(cm, lengthUnitOf(S), null))
const withUnit = (S: State, cm: number) => shown(S, cm) + ' ' + lengthUnitOf(S)

const saveSpot = (day: string, spot: string, tries: readonly number[]) =>
  edit(s => saveTries(s, day, spot, tries, { now: Date.now(), newId: newReadingId }))

type Step = { at: 'pick' } | { at: 'done' } | { at: 'spot'; key: string; again?: { before: readonly number[] } }
/** A spot without its last try: the tries it had, and those that count until there is one, when it was measured again. */
interface Undone {
  tries: readonly number[]
  before: readonly number[]
}
/** What was just saved, said on the screen that comes after it. `undo`: it came from the tape, with nobody looking, and
    these are the tries before it. */
interface Said {
  text: string
  undo?: Undone & { key: string }
}
const NOTHING: Said = { text: '' }

export default function MeasureRound() {
  const S = useStore(s => s.S)
  const today = useToday()
  // A round keeps the day it was started on, also when midnight comes in between.
  const [day, setDay] = useState(today)
  const spots = roundSpots(S, day)
  // Taken while Android had closed the app behind its camera: the round goes on at the spot it was for.
  const [asked] = useSearchParams()
  const [back] = useState(() => {
    const { photo } = keptScan()
    const spot = SPOT_KEYS.find(k => k === asked.get('spot'))
    const typed = Number(asked.get('typed'))
    return keptScan().to !== null && spot ? { spot, photo, typed: typed > 0 ? typed : null } : null
  })
  const taken = useSpotPhoto()
  const [step, setStep] = useState<Step>(() => {
    const at = back?.spot
    const open = spots.find(s => s.key === at)?.key ?? nextOpen(spots)
    return open ? { at: 'spot', key: open } : { at: spots.length ? 'done' : 'pick' }
  })
  const pickUp = useEffectEvent(() => {
    if (!back) return
    forgetScan()
    if (back.photo) void taken.keep(back.spot, back.photo)
  })
  useEffect(() => pickUp(), [])
  const [said, setSaid] = useState(NOTHING)
  // Left open and looked at again the next morning: that is another round.
  useEffect(() => {
    const look = () => {
      if (!document.hidden && isRoundOver(useStore.getState().S, day, todayISO(), Date.now())) setStep({ at: 'pick' })
    }
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [day])
  useWakeLock(step.at === 'spot' && S.keepAwake !== false)
  // The tape is for the spots alone: with none on the screen the scale has its turn again.
  const measuring = step.at === 'spot'
  useEffect(() => {
    return measuring ? stopTape : undefined
  }, [measuring])

  const goOn = (after: string | null) => {
    const key = nextOpen(roundSpots(useStore.getState().S, day), after)
    setStep(key ? { at: 'spot', key } : { at: 'done' })
  }
  /** The tape's last value was a mistake: back to its spot, with the tries before it. */
  const takeBack = ({ key, tries, before }: Undone & { key: string }) => {
    saveSpot(day, key, tries)
    tapeAgain()
    setSaid(NOTHING)
    setStep({ at: 'spot', key, again: { before } })
    // From the last screen the tape is off already.
    if (!measuring) void startTape()
  }
  const was = said.undo
  const undo = was && (() => takeBack(was))
  const screen = () => {
    if (step.at === 'pick')
      return (
        <Pick
          key={today}
          S={S}
          day={today}
          start={keys => {
            edit(s => pickSpots(s, today, keys, Date.now()))
            setDay(today)
            setSaid(NOTHING)
            const key = nextOpen(roundSpots(useStore.getState().S, today))
            setStep(key ? { at: 'spot', key } : { at: 'done' })
          }}
        />
      )
    if (step.at === 'done')
      return (
        <Done
          S={S}
          day={day}
          spots={spots}
          said={said.text}
          undo={undo}
          open={key => (setSaid(NOTHING), setStep({ at: 'spot', key }))}
          more={() => (setSaid(NOTHING), setStep({ at: 'pick' }))}
        />
      )
    const i = spots.findIndex(s => s.key === step.key)
    const before = spots[i - 1]
    return (
      <Spot
        key={step.key}
        S={S}
        day={day}
        spot={step.key}
        place={i + 1}
        of={spots.length}
        said={said.text}
        undo={undo}
        again={step.again}
        left={back?.spot === step.key ? back.typed : null}
        back={before ? () => (setSaid(NOTHING), setStep({ at: 'spot', key: before.key })) : null}
        skip={() => {
          edit(s => skipSpot(s, day, step.key, Date.now()))
          setSaid({ text: t('{0}: skipped', t(spotLabel(step.key))) })
          goOn(step.key)
        }}
        done={(cm, undone) => {
          const text = cm == null ? '' : `${t(spotLabel(step.key))}: ${withUnit(useStore.getState().S, cm)}`
          setSaid(undone ? { text, undo: { key: step.key, ...undone } } : { text })
          goOn(step.key)
        }}
      />
    )
  }
  return (
    <>
      {/* Stays while the screens change, or a screen reader would not say what comes into it. */}
      <output className="vh">{said.text}</output>
      {screen()}
    </>
  )
}

const Head = ({ title, sub }: { title: string; sub?: string }) => (
  <PageHeader back="/measurements" from={t('Body measurements')} title={title} sub={sub} />
)

type Undo = (() => void) | undefined
/** What the screen before this one saved. */
const Before = ({ said, undo }: { said: string; undo: Undo }) => (
  <div className="mround-said">
    <span aria-hidden="true">{said}</span>
    {undo && (
      <Button size="sm" variant="tinted" icon="undo" onClick={() => undo()} aria-label={nameIn(said, t('Undo'))}>
        {t('Undo')}
      </Button>
    )}
  </div>
)

/** Another spot is another screen, though not another page: it starts at its top, and a screen reader reads its name. */
function NewScreen({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    window.scrollTo(0, 0)
    const title = box.current?.querySelector('h1')
    title?.setAttribute('tabindex', '-1')
    title?.focus({ preventScroll: true })
  }, [])
  return <div ref={box}>{children}</div>
}

/** What to measure today: what is due is on, or what was picked before. */
function Pick({ S, day, start }: { S: State; day: string; start: (keys: readonly string[]) => void }) {
  const [on, setOn] = useState<readonly string[]>(() => {
    const picked = roundSpots(S, day).map(s => s.key)
    return picked.length ? picked : dueSpots(S, day)
  })
  const sides = (keys: readonly string[]) => {
    if (keys.length < 2) return null
    const mine = keys.filter(k => on.includes(k))
    if (mine.length !== 1) return t('Left and right')
    return sideOf(mine[0] ?? '') === 'left' ? t('Only the left') : t('Only the right')
  }
  const lastOf = (group: readonly string[]) =>
    group.flatMap(k => lastBefore(S, k, day)?.d ?? []).sort((a, b) => b.localeCompare(a))[0]
  return (
    <div className="narrow mround">
      <NewScreen>
        <Head title={t('Measure step by step')} />
      </NewScreen>
      <ul className="mround-tips">
        <li>{t('Each time under the same conditions: in the morning, before eating, not after training.')}</li>
        <li>{t('The tape lies flat on the skin and does not press in.')}</li>
        <li>{t('Each spot is measured twice. You can stop at any time and go on later today.')}</li>
      </ul>
      <div className="mround-all">
        <Button size="sm" variant="tinted" onClick={() => setOn(SPOT_KEYS)}>
          {t('All {0} spots', SPOT_KEYS.length)}
        </Button>
        <Button size="sm" variant="tinted" onClick={() => setOn(['waist'])}>
          {t('Only the waist')}
        </Button>
      </div>
      <Section title={t('What to measure')}>
        {SPOT_GROUPS.map(g => {
          const last = lastOf(g.keys)
          return (
            <Row
              key={g.id}
              title={t(g.label)}
              subtitle={
                [sides(g.keys), last && t('last {0}', fmtDate(last, true))].filter(Boolean).join(' · ') || undefined
              }
            >
              <Switch
                checked={g.keys.some(k => on.includes(k))}
                onChange={v => setOn(now => (v ? [...now, ...spotsOf(S, g)] : now.filter(k => !g.keys.includes(k))))}
              />
            </Row>
          )
        })}
      </Section>
      <div style={{ height: 16 }} />
      <Button variant="primary" disabled={!on.length} onClick={() => start(on)}>
        {t('Start')}
      </Button>
    </div>
  )
}

/** Where the tape goes: the drawing and the words, and what somebody kept of the exact place. */
function Where({ S, spot, typed }: { S: State; spot: string; typed: number | null }) {
  const how = howOf(spot)
  const { photo, note } = keptPlace(S, spot)
  const kept = !!photo || !!note
  const offered = useKeepsPlaces()
  return (
    <>
      <div className="mround-pics">
        {how && <TapeSpot spot={how.picture} side={sideOf(spot)} body={S.body} />}
        {photo && <SpotPhoto spot={spot} photo={photo} />}
      </div>
      <p className="mround-where">{how?.where()}</p>
      {note && <p className="mround-note own-place">{note}</p>}
      {offered && (
        <Button
          size="sm"
          variant="ghost"
          className="mround-place"
          icon={kept ? 'pencil' : 'camera'}
          onClick={() => spotPlaceSheet(spot, typed)}
        >
          {kept ? t('Change picture or note') : t('Remember the exact place')}
        </Button>
      )}
    </>
  )
}

/** One spot: where the tape goes, the last value when there is one, and the tries. */
function Spot({
  S,
  day,
  spot,
  place,
  of,
  said,
  undo,
  again: reopened,
  left,
  back,
  skip,
  done
}: {
  S: State
  day: string
  spot: string
  place: number
  of: number
  said: string
  undo: Undo
  /** Opened to measure on after Undo, with the tries that are left, and not to show its value. */
  again: { before: readonly number[] } | undefined
  /** Typed before Android closed the app, and not saved. */
  left: number | null
  back: (() => void) | null
  skip: () => void
  /** Goes to the next spot, with what this one came to when it was measured just now. `undone`: how to take
      the last try back, when it came from the tape. */
  done: (cm: number | null, undone?: Undone) => void
}) {
  const saved = triesOf(S, day, spot)
  // Measured before this screen was opened: shown, until somebody measures again.
  const [kept, setKept] = useState(saved.length > 0 && !reopened)
  // Measuring again: what was there before stays the value until there is a new one.
  const [again, setAgain] = useState(false)
  const [before, setBefore] = useState<readonly number[]>(reopened?.before ?? [])
  const tries = again ? [] : saved
  const [typed, setTyped] = useState(left)
  const field = useRef<HTMLDivElement>(null)
  const taping = useTape(s => s.on)
  // With the tape the field would only bring up the keyboard, over what the tape says.
  const focusField = () => (taping ? tapeBox.current : field.current?.querySelector('input'))?.focus()
  const tapeBox = useRef<HTMLDivElement>(null)
  // The words that come with the first try push the field down, behind the phone's keyboard.
  const entering = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries.length && entering.current?.contains(document.activeElement)) revealAboveKeyboard(entering.current)
  }, [tries.length])
  // The button that was tapped is gone, and the field is there instead.
  const opening = useRef(false)
  useEffect(() => {
    if (opening.current) focusField()
    opening.current = false
  })
  const open = () => {
    opening.current = true
    tapeGoesOn()
    setKept(false)
  }

  const name = t(spotLabel(spot))
  const unit = lengthUnitOf(S)
  const last = lastBefore(S, spot, day)
  const keep = (next: readonly number[]) => saveSpot(day, spot, next)
  const take = (cm: number, fromTape: boolean) => {
    const next = [...tries, cm]
    keep(next)
    setAgain(false)
    setTyped(null)
    if (!wantsMore(next)) done(resultOf(next), fromTape ? { tries, before } : undefined)
  }
  const takeTyped = () => {
    const cm = fromMeasurementDisplay(typed, unit, null)
    if (cm == null || !inTapeRange(cm)) {
      useUI.getState().toast(cm == null ? t('Type what the tape says.') : t('That number looks off. Check it again?'))
      return
    }
    tapeStays()
    take(cm, false)
  }
  const pressed = useEffectEvent((cm: number): Refused | null => {
    if (kept) return 'measured'
    if (typed != null) return 'typed'
    take(cm, true)
    return null
  })
  useEffect(() => onTapePress(cm => pressed(cm)), [])
  const takeBack = (at: number) => {
    const next = tries.filter((_, i) => i !== at)
    keep(next.length ? next : before)
    setAgain(!next.length && before.length > 0)
    tapeAgain()
    focusField()
  }
  const result = resultOf(tries)
  // Beside the tape's number when there is one, so that all of it is seen from where one stands.
  const asks = <Asks S={S} tries={tries} takeBack={takeBack} />

  return (
    <div className={'narrow mround' + (taping ? ' taping' : '')}>
      <NewScreen>
        <Head title={name} sub={place ? t('{0} of {1}', place, of) : undefined} />
      </NewScreen>
      <span className="pbar" aria-hidden="true">
        <i style={{ '--p': place / of } as CSSProperties} />
      </span>
      <Before said={said} undo={tries.length ? undefined : undo} />
      <div ref={tapeBox} tabIndex={-1} className="mround-tapebox">
        <SpotTape unit={unit} />
        {taping && !kept && asks}
      </div>
      <Where S={S} spot={spot} typed={typed} />
      {last && (
        <p className="mround-last">{t('Last time {0}, on {1}', withUnit(S, last.value), fmtDate(last.d, true))}</p>
      )}

      {kept && result != null ? (
        <Kept
          S={S}
          tries={tries}
          open={open}
          measureAgain={() => {
            setBefore(saved)
            setAgain(true)
            tapeAgain()
            open()
          }}
          next={() => done(null)}
        />
      ) : (
        <>
          {!taping && asks}
          <div ref={entering} className="mround-enter">
            <form
              className="mround-in"
              onSubmit={e => {
                e.preventDefault()
                takeTyped()
                // The keyboard stays for the second try of the same spot.
                focusField()
              }}
            >
              <label>
                <div ref={field} style={{ display: 'contents' }}>
                  <NumberField
                    nullable
                    value={typed}
                    onChange={setTyped}
                    aria-label={nameIn(name, measurementUnit(unit, null))}
                    enterKeyHint="next"
                    autoComplete="off"
                  />
                </div>
                <i aria-hidden="true">{unit}</i>
              </label>
              <Button type="submit" variant="primary">
                {t('Save')}
              </Button>
            </form>
            {result != null && (
              <div className="mround-acts">
                <Button variant="tinted" onClick={() => done(result)}>
                  {tries.length === 1 ? t('Once is enough') : t('Keep the average, {0}', withUnit(S, result))}
                </Button>
              </div>
            )}
          </div>
        </>
      )}
      <TapeButtons />
      <div className="mround-acts">
        {back && (
          <Button variant="ghost" className="dim" icon="chevronLeft" onClick={back}>
            {t('Back')}
          </Button>
        )}
        {again ? (
          <Button variant="ghost" className="dim" onClick={() => done(null)}>
            {t('Keep {0}', withUnit(S, resultOf(before) ?? 0))}
          </Button>
        ) : (
          result == null && (
            <Button variant="ghost" className="dim" onClick={skip}>
              {t('Skip')}
            </Button>
          )
        )}
      </div>
    </div>
  )
}

/** A spot that has its value already, until somebody measures again. */
function Kept({
  S,
  tries,
  open,
  measureAgain,
  next
}: {
  S: State
  tries: readonly number[]
  open: () => void
  measureAgain: () => void
  next: () => void
}) {
  return (
    <>
      <p className="mround-value">
        {shown(S, resultOf(tries) ?? 0)} <i>{lengthUnitOf(S)}</i>
      </p>
      {tries.length > 1 && <p className="mround-last">{madeOf(S, tries)}</p>}
      <div className="mround-acts">
        {wantsMore(tries) ? (
          <Button variant="tinted" onClick={open}>
            {t('Measure once more')}
          </Button>
        ) : (
          <Button variant="tinted" onClick={measureAgain}>
            {t('Measure again')}
          </Button>
        )}
        <Button variant="primary" onClick={next}>
          {t('Next')}
        </Button>
      </div>
    </>
  )
}

/** The tries so far, each to be taken back, and what comes next. */
function Asks({ S, tries, takeBack }: { S: State; tries: readonly number[]; takeBack: (at: number) => void }) {
  return (
    <>
      {tries.length > 0 && (
        <ul className="mround-tries">
          {tries.map((cm, i) => (
            <li key={i}>
              <Button
                size="sm"
                variant="tinted"
                trailingIcon="xmark"
                onClick={() => takeBack(i)}
                aria-label={nameIn(withUnit(S, cm), t('Take back'))}
              >
                {withUnit(S, cm)}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <output className="mround-ask">
        {tries.length === 1
          ? t('Take the tape off, put it on again and measure once more.')
          : tries.length > 1
            ? t('These two are {0} apart. Measure once more: the middle one counts.', withUnit(S, spread(tries)))
            : ''}
      </output>
    </>
  )
}

const madeOf = (S: State, tries: readonly number[]) =>
  tries.length === 2
    ? t('The average of {0} and {1}', shown(S, tries[0] ?? 0), withUnit(S, tries[1] ?? 0))
    : t('The middle one of {0}', tries.map(cm => shown(S, cm)).join(', '))

/** What was measured, and what was left out. A row opens its spot again. */
function Done({
  S,
  day,
  spots,
  said,
  undo,
  open,
  more
}: {
  S: State
  day: string
  spots: readonly RoundSpotView[]
  said: string
  undo: Undo
  open: (key: string) => void
  more: () => void
}) {
  const nav = useNavigate()
  const measured = spots.filter(s => s.state === 'done').map(s => s.key)
  return (
    <div className="narrow mround">
      <NewScreen>
        <Head title={t('Measured')} sub={fmtDate(day, true)} />
      </NewScreen>
      <Before said={said} undo={undo} />
      <Section>
        {spots.map(s => (
          <Row
            key={s.key}
            title={t(spotLabel(s.key))}
            value={s.value == null ? (s.state === 'skipped' ? t('Skipped') : t('Not measured')) : withUnit(S, s.value)}
            accessory="chevron"
            onClick={() => open(s.key)}
          />
        ))}
      </Section>
      {spots.length < SPOT_KEYS.length && (
        <Button variant="ghost" icon="plus" onClick={more}>
          {t('Measure more spots')}
        </Button>
      )}
      <div className="mround-tape-acts">
        <TapeDetails />
      </div>
      <Schedule S={S} keys={measured} />
      <div style={{ height: 16 }} />
      <Button variant="primary" onClick={() => void nav('/measurements')}>
        {t('Done')}
      </Button>
    </div>
  )
}

/** Offers to be reminded of the next round, and says so once it is on. Nothing is switched on without the button. */
function Schedule({ S, keys }: { S: State; keys: readonly string[] }) {
  const [set, setSet] = useState<'no' | 'yes' | 'refused'>('no')
  const on = isScheduled(S, keys)
  if (!keys.length || (on && set === 'no')) return null
  const items = withSchedule(S, keys, todayISO())
  const names = (of: readonly string[]) => checkinNames(S, of, t)
  const remind = async () => {
    setSet('yes')
    if (!(await saveCheckinReminder({ on: true, items }))) setSet('refused')
  }
  // What was set up before the reminders were switched off comes on with them.
  const others = reminderOf(S).on ? '' : names(Object.keys(items).filter(k => !keys.includes(k)))
  return (
    <div className="card mround-plan">
      <b>{t('Reminders')}</b>
      <div className="small muted">
        {on ? (
          t('The reminders are set. Change them under Check-in reminders.')
        ) : (
          <>
            {[...new Set(keys.map(k => items[k]?.every ?? 0))]
              .sort((a, b) => a - b)
              .map(every => (
                <div key={every}>
                  {t('{0}: {1}', everyLabel(every), names(keys.filter(k => items[k]?.every === every)))}
                </div>
              ))}
            {others && <div>{t('Set up before, and on again with them: {0}', others)}</div>}
          </>
        )}
      </div>
      {on && set === 'refused' && (
        <div className="small">
          {t('Notifications are off for ForkLift in the phone’s settings, so none will show.')}
        </div>
      )}
      {!on && (
        <Button variant="tinted" icon="bell" onClick={() => void remind()}>
          {t('Remind me')}
        </Button>
      )}
    </div>
  )
}
