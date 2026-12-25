import { useNavigate } from 'react-router-dom'
import { HEART_PARTS, HEART_ZONES, totalOf } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import CardHead from '../../components/CardHead.tsx'
import Icon from '../../components/Icon.tsx'
import { ChartLegend } from '../../components/StatBars.tsx'
import { Button } from '../../components/ui.tsx'
import ZoneBars, { topOf } from '../../components/ZoneBars.tsx'
import {
  measuredIn,
  minutesText,
  partName,
  periodName,
  useHeartPeriods,
  useHeartZones,
  zoneColor,
  zoneName,
  zonesText
} from '../../lib/heart-zones.ts'
import { forgetHeartView } from '../../lib/heart-view.ts'
import { useToday } from '../../lib/today.ts'
import { useHealthFile } from '../../lib/use-health-file.ts'
import { useHealthUpload } from '../../lib/use-health-upload.ts'
import { heartZonesSheet } from '../../sheets.tsx'
import '../heart-rate.css'

const WEEKS = 8

/** Stats, Overview: this week's minutes in the heart rate zones and the weeks before it, lifting apart from the rest. */
export function HeartZonesCard() {
  const nav = useNavigate()
  const today = useToday()
  const { about, zones, finding } = useHeartZones()
  const first = about.data?.first ?? null
  const { periods, waiting } = useHeartPeriods(zones.limits, about.data, 'week', WEEKS)
  const file = useHealthFile()
  const upload = useHealthUpload()
  const head = { icon: 'heart', tint: 'var(--pink)', eyebrow: t('Heart rate zones') }

  if (!first) {
    // Only for somebody whose watch is known to be there: Health Connect is read here, and not sent.
    const reads = !!file && (file.readHr || file.readVitals)
    if (!about.data || !reads || upload !== false) return null
    return (
      <div className="card">
        <CardHead
          {...head}
          title={t('See your minutes in each zone')}
          sub={t('Your server adds them up. Turn on sending your health data to it first.')}
        />
        <div className="card-head-indent hz-ask">
          <Button size="sm" variant="tinted" onClick={() => void nav('/settings/health-connect')}>
            {t('Open Health Connect settings')}
          </Button>
        </div>
      </div>
    )
  }
  if (finding) return null
  if (!zones.limits)
    return (
      <div className="card">
        <CardHead
          {...head}
          title={t('Where do your zones begin?')}
          sub={
            zones.resting === null
              ? t('There is no resting heart rate from your watch, so type them in.')
              : t('Tell ForkLift your year of birth, or type them in as your watch app has them.')
          }
        />
        <div className="card-head-indent hz-ask">
          <Button size="sm" variant="tinted" onClick={heartZonesSheet}>
            {t('Set your zones')}
          </Button>
        </div>
      </div>
    )
  const now = periods.at(-1)
  if (!now) return null
  const top = topOf(periods)
  return (
    <div className="card tap-host" data-heart-zones>
      <CardHead
        {...head}
        title={t('This week')}
        sub={now.unread && waiting ? t('Adding up…') : measuredIn(now)}
        open={{
          onClick: () => {
            forgetHeartView()
            void nav('/stats/heart')
          }
        }}
        action={<Icon name="chevronRight" className="chev" />}
      />
      <div className="hz-parts">
        {HEART_PARTS.map(part => (
          <div className="hz-part" key={part}>
            <div className="hz-part-m">
              <span>{partName(part)}</span>
              <b>{now.measured ? minutesText(totalOf(now.minutes[part])) : '–'}</b>
              <span className="hz-part-s">{zonesText(now.minutes[part])}</span>
            </div>
            <ZoneBars
              periods={periods}
              part={part}
              top={top}
              name={p => periodName(p, 'week', today)}
              ariaLabel={t(
                '{0}, week by week: {1}',
                partName(part),
                periods.map(p => (p.measured ? minutesText(totalOf(p.minutes[part])) : measuredIn(p))).join(', ')
              )}
            />
          </div>
        ))}
      </div>
      <ChartLegend items={HEART_ZONES.map(z => ({ color: zoneColor(z), label: zoneName(z) }))} />
    </div>
  )
}
