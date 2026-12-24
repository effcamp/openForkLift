import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import {
  fromMeasurementDisplay,
  lengthUnitOf,
  measurementUnit,
  toMeasurementDisplay
} from '@forklift/core/measurements'
import {
  dueGroups,
  inTapeRange,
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
  spread,
  triesOf,
  wantsMore,
  withSchedule,
  type RoundSpotView
} from '@forklift/core/measure-round'
import { newReadingId } from '@forklift/core/weigh-ins'
import type { State } from '@forklift/core/model'
import { saveCheckinReminder } from '../components/CheckinReminder.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import TapeSpot from '../components/TapeSpot.tsx'
import { Button, NumberField, Row, Section, Switch } from '../components/ui.tsx'
import { nameIn } from '../lib/a11y-name.ts'
import { revealAboveKeyboard } from '../lib/native-keyboard.ts'
import { useWakeLock } from '../lib/wakelock.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import './measure-round.css'

// The guided round of measurements (#552): what to measure, one spot per screen, and what it came to. Every try is saved
// as it is made, so there is nothing to lose: whoever leaves goes on later the same day. The rules are core's
// (measure-round.ts); docs/design/MEASURING.md says why they are what they are.
//
// A number comes in through Spot's `take`, in cm. Today only the field calls it.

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

type Step = { at: 'pick' } | { at: 'done' } | { at: 'spot'; key: string }

export default function MeasureRound() {
  const S = useStore(s => s.S)
  // The day it was opened on, also when midnight comes in between.
  const [day] = useState(todayISO)
  const spots = roundSpots(S, day)
  const [step, setStep] = useState<Step>(() => {
    const open = nextOpen(spots)
    return open ? { at: 'spot', key: open } : { at: spots.length ? 'done' : 'pick' }
  })
  // What was just saved, said on the screen that comes after it.
  const [said, setSaid] = useState('')
  useWakeLock(step.at === 'spot' && S.keepAwake !== false)

  const goOn = (after: string | null) => {
    const key = nextOpen(roundSpots(useStore.getState().S, day), after)
    setStep(key ? { at: 'spot', key } : { at: 'done' })
  }
  if (step.at === 'pick')
    return (
      <Pick
        S={S}
        day={day}
        picked={spots.map(s => s.key)}
        start={keys => {
          edit(s => pickSpots(s, day, keys, Date.now()))
          setSaid('')
          goOn(null)
        }}
      />
    )
  if (step.at === 'done')
    return (
      <Done
        S={S}
        day={day}
        spots={spots}
        open={key => setStep({ at: 'spot', key })}
        more={() => setStep({ at: 'pick' })}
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
      said={said}
      back={before ? () => (setSaid(''), setStep({ at: 'spot', key: before.key })) : null}
      skip={() => {
        edit(s => skipSpot(s, day, step.key, Date.now()))
        setSaid(t('{0}: skipped', t(spotLabel(step.key))))
        goOn(step.key)
      }}
      done={cm => {
        setSaid(cm == null ? '' : `${t(spotLabel(step.key))}: ${withUnit(useStore.getState().S, cm)}`)
        goOn(step.key)
      }}
    />
  )
}

const Head = ({ title, sub }: { title: string; sub?: string }) => (
  <PageHeader back="/measurements" from={t('Body measurements')} title={title} sub={sub} />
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

/** What to measure today: what is due is on. */
function Pick({
  S,
  day,
  picked,
  start
}: {
  S: State
  day: string
  picked: readonly string[]
  start: (keys: readonly string[]) => void
}) {
  const [on, setOn] = useState<readonly string[]>(() =>
    picked.length ? SPOT_GROUPS.filter(g => g.keys.some(k => picked.includes(k))).map(g => g.id) : dueGroups(S, day)
  )
  const keys = SPOT_GROUPS.filter(g => on.includes(g.id)).flatMap(g => g.keys)
  const lastOf = (group: readonly string[]) =>
    group.flatMap(k => lastBefore(S, k, day)?.d ?? []).sort((a, b) => b.localeCompare(a))[0]
  return (
    <div className="narrow mround">
      <Head title={t('Measure step by step')} />
      <ul className="mround-tips">
        <li>{t('Each time under the same conditions: in the morning, before eating, not after training.')}</li>
        <li>{t('The tape lies flat on the skin and does not press in.')}</li>
        <li>{t('Each spot is measured twice. You can stop at any time and go on later today.')}</li>
      </ul>
      <div className="mround-all">
        <Button size="sm" variant="tinted" onClick={() => setOn(SPOT_GROUPS.map(g => g.id))}>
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
                [g.keys.length > 1 && t('Left and right'), last && t('last {0}', fmtDate(last, true))]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
            >
              <Switch
                checked={on.includes(g.id)}
                onChange={v => setOn(now => (v ? [...now, g.id] : now.filter(id => id !== g.id)))}
              />
            </Row>
          )
        })}
      </Section>
      <div style={{ height: 16 }} />
      <Button variant="primary" disabled={!keys.length} onClick={() => start(keys)}>
        {t('Start')}
      </Button>
    </div>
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
  back: (() => void) | null
  skip: () => void
  /** Goes to the next spot, with what this one came to when it was measured just now. */
  done: (cm: number | null) => void
}) {
  const tries = triesOf(S, day, spot)
  // Measured before this screen was opened: shown, until somebody measures again.
  const [kept, setKept] = useState(tries.length > 0)
  const [typed, setTyped] = useState<number | null>(null)
  const field = useRef<HTMLDivElement>(null)
  // The words that come with the first try push the field down, behind the phone's keyboard.
  const entering = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (entering.current?.contains(document.activeElement)) revealAboveKeyboard(entering.current)
  }, [tries.length])

  const name = t(spotLabel(spot))
  const how = howOf(spot)
  const unit = lengthUnitOf(S)
  const last = lastBefore(S, spot, day)
  const keep = (next: readonly number[]) =>
    edit(s => saveTries(s, day, spot, next, { now: Date.now(), newId: newReadingId }))
  const take = (cm: number | null) => {
    if (cm == null || !inTapeRange(cm)) {
      useUI.getState().toast(cm == null ? t('Type what the tape says.') : t('That number looks off. Check it again?'))
      return
    }
    const next = [...tries, cm]
    keep(next)
    setTyped(null)
    if (!wantsMore(next)) done(resultOf(next))
  }
  const again = () => {
    keep([])
    setKept(false)
  }
  const result = resultOf(tries)

  return (
    <div className="narrow mround">
      <NewScreen>
        <Head title={name} sub={t('{0} of {1}', place, of)} />
      </NewScreen>
      <span className="pbar" aria-hidden="true">
        <i style={{ '--p': place / of } as CSSProperties} />
      </span>
      <output className="mround-said">{said}</output>
      {how && <TapeSpot spot={how.picture} side={sideOf(spot)} body={S.body} />}
      <p className="mround-where">{how?.where()}</p>
      {last && (
        <p className="mround-last">{t('Last time {0}, on {1}', withUnit(S, last.value), fmtDate(last.d, true))}</p>
      )}

      {kept && result != null ? (
        <>
          <p className="mround-value">
            {shown(S, result)} <i>{unit}</i>
          </p>
          {tries.length > 1 && <p className="mround-last">{madeOf(S, tries)}</p>}
          <div className="mround-acts">
            <Button variant="tinted" onClick={again}>
              {t('Measure again')}
            </Button>
            <Button variant="primary" onClick={() => done(null)}>
              {t('Next')}
            </Button>
          </div>
        </>
      ) : (
        <>
          {tries.length > 0 && (
            <ul className="mround-tries">
              {tries.map((cm, i) => (
                <li key={i}>
                  <Button
                    size="sm"
                    variant="tinted"
                    trailingIcon="xmark"
                    onClick={() => keep(tries.filter((_, at) => at !== i))}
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
          <div ref={entering} className="mround-enter">
            <form
              className="mround-in"
              onSubmit={e => {
                e.preventDefault()
                take(fromMeasurementDisplay(typed, unit, null))
                // The keyboard stays for the second try of the same spot.
                field.current?.querySelector('input')?.focus()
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
      <div className="mround-acts">
        {back && (
          <Button variant="ghost" className="dim" icon="chevronLeft" onClick={back}>
            {t('Back')}
          </Button>
        )}
        {result == null && (
          <Button variant="ghost" className="dim" onClick={skip}>
            {t('Skip')}
          </Button>
        )}
      </div>
    </div>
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
  open,
  more
}: {
  S: State
  day: string
  spots: readonly RoundSpotView[]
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
  const [now, setNow] = useState(false)
  const on = isScheduled(S, keys)
  if (!keys.length || (on && !now)) return null
  return (
    <div className="card mround-plan">
      <b>{t('Reminders')}</b>
      <div className="small muted">
        {on
          ? t('You will be reminded. Change it under Check-in reminders.')
          : keys.length > 1
            ? t('The waist every 2 weeks, the rest every 4.')
            : keys[0] === 'waist'
              ? t('The waist every 2 weeks.')
              : t('Every 4 weeks.')}
      </div>
      {!on && (
        <Button
          variant="tinted"
          icon="bell"
          onClick={() => {
            saveCheckinReminder({ on: true, items: withSchedule(S, keys, todayISO()) })
            setNow(true)
          }}
        >
          {t('Remind me')}
        </Button>
      )}
    </div>
  )
}
