import { useRef, useState } from 'react'
import { highestAt, isLimits, LIMIT_MAX, LIMIT_MIN, zonesFor, type ZoneLimits } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { Button, Segmented, Stepper } from '../components/ui.tsx'
import { limitsText, useHeartZones, zoneName } from '../lib/heart-zones.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { useStore } from '../store/useStore.ts'
import { useToday } from '../lib/today.ts'
import { toast, ui, update } from './shared.ts'
import '../views/heart-rate.css'

// What the steppers stand at while nobody has said anything: shown as not set, and never saved by itself.
const START = { limits: [110, 130, 160] as ZoneLimits, age: 40 }

function Typed({ limits, setLimits }: { limits: ZoneLimits; setLimits: (l: ZoneLimits) => void }) {
  return (
    <>
      <p className="hz-says">{t('Take the numbers from your watch app to have the same minutes as there.')}</p>
      {(['moderate', 'vigorous', 'peak'] as const).map((zone, i) => (
        <div key={zone}>
          <div className="hz-lbl">{t('{0} from', zoneName(zone))}</div>
          <Stepper
            ariaLabel={t('{0} from', zoneName(zone))}
            value={limits[i] ?? 0}
            min={LIMIT_MIN}
            max={LIMIT_MAX}
            decimal={false}
            unit="bpm"
            onChange={v => setLimits(limits.map((l, k) => (k === i ? Math.round(v) : l)) as ZoneLimits)}
          />
        </div>
      ))}
    </>
  )
}

/** What would be saved, or what is missing. */
function Result({ limits, typed, resting }: { limits: ZoneLimits | null; typed: boolean; resting: number | null }) {
  const missing = typed
    ? t('Each one has to be higher than the one before.')
    : resting !== null && t('Set your year of birth or your highest heart rate.')
  return (
    <output className="hz-says">
      {limits ? (
        <>
          <b>{t('Moderate, vigorous and peak from {0}', limitsText(limits))}</b>{' '}
          {t('Every week is counted with them, also those that are over.')}
        </>
      ) : (
        missing
      )}
    </output>
  )
}

/** Where the heart rate zones begin (core/heart-zones.ts): worked out, or typed in as the watch app has them. */
function HeartZonesSheet({ close }: { close: () => void }) {
  const fields = useRef<HTMLDivElement>(null)
  const syncKeyboard = useSheetKeyboard(fields, true, { reveal: true })
  const { zones, birthYear } = useHeartZones()
  const year = Number(useToday().slice(0, 4))
  const [typed, setTyped] = useState(zones.typed || zones.resting === null)
  const [limits, setLimits] = useState<ZoneLimits>(zones.limits ?? START.limits)
  const own = useStore(s => s.S.birthYear)
  const [typedBorn, setBorn] = useState<number | null>(null)
  // Until one is typed the one that is known, which the server may still be asked for.
  const born = typedBorn ?? birthYear
  const [highest, setHighest] = useState(zones.highestTyped ? zones.highest : null)
  const worked = zonesFor(highest === null ? null : { highest }, { birthYear: born, year, resting: zones.resting })
  const result = typed ? (isLimits(limits) ? limits : null) : worked.limits

  const save = () => {
    if (!result) return
    update(s => {
      s.heartZones = typed ? { limits: result } : highest === null ? null : { highest }
      if (!typed && born !== null && born !== own) s.birthYear = born
    })
    close()
    toast(t('Zones saved. Every week is counted with them.'))
  }
  return (
    <>
      <h3>{t('Where your zones begin')}</h3>
      <Segmented
        value={typed}
        onChange={setTyped}
        options={[
          { value: false, label: t('Work them out') },
          { value: true, label: t('Type them in') }
        ]}
      />
      <div ref={fields} className="kb-lift" onFocus={syncKeyboard}>
        {typed ? (
          <Typed limits={limits} setLimits={setLimits} />
        ) : zones.resting === null ? (
          <p className="hz-says">
            {t(
              'Your watch sent no resting heart rate, and the zones can’t be worked out without one. Type them in instead.'
            )}
          </p>
        ) : (
          <>
            <p className="hz-says">
              {t(
                'They begin at 40, 60 and 85 % of the way from your resting heart rate to your highest. Your resting heart rate is {0}, the middle of what your watch measured in a year.',
                zones.resting
              )}
            </p>
            <div className="hz-lbl">{t('Year of birth')}</div>
            <Stepper
              ariaLabel={t('Year of birth')}
              className={born === null ? 'unset' : ''}
              value={born ?? year - START.age}
              min={1920}
              max={year - 10}
              decimal={false}
              onChange={v => setBorn(Math.round(v))}
            />
            <div className="hz-lbl">{t('Highest heart rate')}</div>
            <div className="row">
              <Stepper
                ariaLabel={t('Highest heart rate')}
                className={worked.highest === null ? 'unset' : ''}
                value={worked.highest ?? highestAt(START.age)}
                min={100}
                max={LIMIT_MAX}
                decimal={false}
                unit="bpm"
                onChange={v => setHighest(Math.round(v))}
              />
              {highest !== null && born !== null && (
                <Button size="sm" variant="ghost" onClick={() => setHighest(null)}>
                  {t('From your age')}
                </Button>
              )}
            </div>
            <p className="hz-says">
              {highest === null
                ? t('220 less your age is a rule of thumb. If you know your own, type it in.')
                : t('Typed in, so your age doesn’t count.')}
            </p>
          </>
        )}
      </div>
      <Result limits={result} typed={typed} resting={zones.resting} />
      <Button variant="primary" onClick={save} disabled={!result}>
        {t('Save')}
      </Button>
    </>
  )
}
export const heartZonesSheet = () => ui().openSheet(close => <HeartZonesSheet close={close} />)
