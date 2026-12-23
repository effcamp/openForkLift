// Settings → Your scale: the switch, finding the scale once, and what it did. The Android app on
// Android 12 and later only (settings-pages.ts). And openScale's history. While weigh-ins have no place
// to go (lib/weigh-in-place.ts), it is a try-out: what the scale measures is shown and not kept.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { fmtAgo } from '@forklift/core/format'
import type { ScaleWhere } from '../lib/scale.ts'
import { openAppSettings } from '../lib/app-settings.ts'
import { copyText } from '../lib/clipboard.ts'
import { openScaleStatus } from '../lib/openscale.ts'
import { weighInPlace } from '../lib/weigh-in-place.ts'
import { useScalePerson } from '../lib/scale-person.ts'
import { aboutYouSheet } from '../components/StrengthLevel.tsx'
import { ScaleFate, scaleNote, ScaleValues, scaleWeight } from '../components/ScaleValues.tsx'
import { Button, Row, Section, Segmented, Switch } from '../components/ui.tsx'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { openScaleSheet } from '../sheets.tsx'
import {
  allowScale,
  chooseScale,
  enableBluetooth,
  endSearch,
  forgetScale,
  refreshScale,
  scaleDetails,
  searchScale,
  setScaleDisplay,
  turnScale,
  useScale
} from '../store/useScale.ts'
import '../components/scale.css'

const DOES: Partial<Record<ScaleWhere, () => string>> = {
  listening: () => t('Waiting for someone to step on it'),
  waiting: () => t('Waiting for someone to step on it'),
  connecting: () => t('Connecting'),
  connected: () => t('Connected')
}

export default function ScaleSettings() {
  const { on, scale, supported, saving } = useScale()
  useEffect(() => {
    void refreshScale()
    return () => void endSearch()
  }, [])
  return (
    <>
      <Section
        footer={
          (saving === 'no'
            ? t('A try-out: ForkLift shows what your scale measures and saves nothing.')
            : t(
                'A weigh-in close to your last one is saved by itself. When it is far off, ForkLift asks first whether it is you.'
              )) +
          ' ' +
          t(
            'For Renpho and other scales that call themselves “QN-Scale”. It listens only while ForkLift is on the screen, and not during a workout.'
          )
        }
      >
        <Row
          icon="scale"
          iconTint="var(--teal)"
          title={t('Read my scale')}
          subtitle={t('Open ForkLift, step on, and your weight appears.')}
        >
          <Switch checked={on} onChange={v => void turnScale(v)} />
        </Row>
      </Section>
      {on && supported && <InTheWay />}
      {on && supported && (scale ? <Mine /> : <Search />)}
      {on && <LastReading />}
      {saving !== 'no' && <History />}
      {on && <Details />}
    </>
  )
}

/** What keeps it from working, each with the one button that helps. */
function InTheWay() {
  const permission = useScale(s => s.permission)
  const bluetooth = useScale(s => s.bluetooth)
  const training = useStore(s => !!s.S.active)
  if (permission !== 'granted')
    return (
      <Section>
        <Row
          icon="warning"
          iconTint="var(--orange)"
          title={t('ForkLift may not look for nearby devices')}
          subtitle={
            permission === 'blocked'
              ? t('Allow “Nearby devices” under Permissions. ForkLift does not ask for your location.')
              : t('Android asks once more. ForkLift does not ask for your location.')
          }
        >
          {permission === 'blocked' ? (
            <Button size="sm" onClick={() => void openAppSettings()}>
              {t('Open settings')}
            </Button>
          ) : (
            <Button size="sm" onClick={() => void allowScale()}>
              {t('Allow')}
            </Button>
          )}
        </Row>
      </Section>
    )
  if (!bluetooth)
    return (
      <Section>
        <Row icon="warning" iconTint="var(--orange)" title={t('Bluetooth is off')}>
          <Button size="sm" onClick={() => void enableBluetooth()}>
            {t('Turn on')}
          </Button>
        </Row>
      </Section>
    )
  if (training)
    return (
      <Section>
        <Row icon="pause" iconTint="var(--grey)" title={t('Paused while your workout runs')} />
      </Section>
    )
  return null
}

const useClear = () => {
  const training = useStore(s => !!s.S.active)
  return useScale(s => s.permission === 'granted' && s.bluetooth && s.where !== 'away') && !training
}

function Search() {
  const found = useScale(s => s.found)
  const searching = useScale(s => s.where === 'searching')
  const searched = useScale(s => s.searched)
  const clear = useClear()
  // By itself, as soon as nothing is in the way: the switch, a permission given, Bluetooth on again, the
  // app back on the screen.
  useEffect(() => {
    if (clear) void searchScale()
  }, [clear])
  if (!clear) return null
  return (
    <Section
      title={t('Find your scale')}
      footer={
        searched && !found.length
          ? t('Close other scale apps, since a scale talks to one app at a time, and keep the phone near it.')
          : undefined
      }
    >
      {found.map(f => (
        <Row
          key={f.address}
          icon="scale"
          iconTint="var(--teal)"
          title={f.name}
          subtitle={t('Tap to make it yours')}
          accessory="chevron"
          onClick={() => void chooseScale(f)}
        />
      ))}
      {searching ? (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a list row says it, not a form result
        <div role="status">
          <Row
            icon="magnifier"
            iconTint="var(--blue)"
            title={t('Step on the scale to wake it')}
            subtitle={found.length ? t('Still looking') : t('Looking for it')}
          />
        </div>
      ) : (
        <Row
          icon="magnifier"
          iconTint="var(--blue)"
          title={searched && !found.length ? t('No scale found') : t('Not looking')}
        >
          <Button size="sm" onClick={() => void searchScale()}>
            {t(searched ? 'Search again' : 'Search')}
          </Button>
        </Row>
      )}
    </Section>
  )
}

function Mine() {
  const scale = useScale(s => s.scale)
  const display = useScale(s => s.display)
  const where = useScale(s => s.where)
  const clear = useClear()
  if (!scale) return null
  return (
    <>
      <Section footer={t('Remembered on this phone only.')}>
        <Row icon="scale" iconTint="var(--teal)" title={scale.name} subtitle={clear ? DOES[where]?.() : undefined}>
          <Button size="sm" onClick={() => void forgetScale()}>
            {t('Forget')}
          </Button>
        </Row>
      </Section>
      <Section footer={t('ForkLift tells the scale this each time it connects.')}>
        <Row icon="gauge" iconTint="var(--indigo)" title={t('Scale’s display')}>
          <Segmented
            className="seg-inline"
            options={[
              { value: 'kg', label: 'kg' },
              { value: 'lb', label: 'lb' }
            ]}
            value={display}
            onChange={v => void setScaleDisplay(v)}
          />
        </Row>
      </Section>
    </>
  )
}

const LASTS = {
  no: () => t('Try-out: nothing is saved. This is gone when ForkLift closes.'),
  pretend: () => t('Test build: what it saves is not in your log, and gone when ForkLift closes.'),
  yes: () => t('What it measured is in Stats, under Body measurements.')
}

function LastReading() {
  const last = useScale(s => s.last)
  const unit = useStore(s => s.S.unit) ?? 'kg'
  const signedIn = useStore(s => !!s.user)
  const saving = useScale(s => s.saving)
  const { missing } = useScalePerson()
  const nav = useNavigate()
  const note = last && scaleNote(last, missing, unit)
  // The food setup has all three, and needs the server; the other sheet has no height.
  const fillIn = () => (signedIn ? nav('/food/targets/setup') : aboutYouSheet())
  return (
    <>
      {missing.length > 0 && (
        <Section
          footer={t('Body fat, water, muscle and bone are worked out from these. Without them you see the weight.')}
        >
          <Row
            icon="person"
            iconTint="var(--indigo)"
            title={t('Fill in your height, year of birth and sex')}
            accessory="chevron"
            onClick={() => void fillIn()}
          />
        </Section>
      )}
      {last && (
        <Section title={t('Last weigh-in')} footer={LASTS[saving]()}>
          <div className="scale-last">
            <span className="row between">
              <b>
                {scaleWeight(last.kg, unit)} {unit}
              </b>
              <span className="small muted">{fmtAgo(last.at)}</span>
            </span>
            <ScaleValues reading={last} unit={unit} />
            {note && <span className="scale-note">{note}</span>}
            <ScaleFate reading={last} />
          </div>
        </Section>
      )}
    </>
  )
}

/** openScale's history, where openScale is on the phone. */
function History() {
  const [there, setThere] = useState(false)
  useEffect(() => {
    void openScaleStatus().then(s => setThere(s.there))
  }, [])
  if (!there) return null
  return (
    <Section footer={t('ForkLift only reads it: openScale keeps everything. You see what would come before it does.')}>
      <Row
        icon="download"
        iconTint="var(--blue)"
        title={t('Bring in openScale’s history')}
        accessory="chevron"
        onClick={() => void weighInPlace().then(place => place && openScaleSheet(place))}
      />
    </Section>
  )
}

function Details() {
  const toast = useUI(s => s.toast)
  const [busy, setBusy] = useState(false)
  const copy = async () => {
    setBusy(true)
    const text = await scaleDetails().catch(() => null)
    if (!text) toast(t('Nothing to copy yet. Step on the scale first.'))
    else toast((await copyText(text)) ? t('Copied') : t('Could not copy'))
    setBusy(false)
  }
  return (
    <Section
      title={t('If it does not work')}
      footer={t(
        'The steps and the raw messages of the last connection. They contain weights. ForkLift keeps them until it closes, and they are not part of a problem report.'
      )}
    >
      <Row icon="copy" iconTint="var(--grey)" title={t('Details of the last connection')}>
        <Button size="sm" disabled={busy} onClick={() => void copy()}>
          {t('Copy details')}
        </Button>
      </Row>
    </Section>
  )
}
