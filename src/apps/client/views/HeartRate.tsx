// Minutes in the heart rate zones by week and by month (issue #603, docs/HEALTH_DATA.md): lifting, other activities and the
// rest of the day each with bars of their own, and the days of the one picked, which open as a graph. It counts and says
// how much was measured; it has no goal and no opinion.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { fmtAgo, fmtDate } from '@forklift/core/format'
import { HEART_PARTS, HEART_ZONES, totalOf, type HeartDay, type PeriodKind } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { addDays } from '@forklift/core/time'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { ChartLegend } from '../components/StatBars.tsx'
import { Button, Row, Section, Segmented } from '../components/ui.tsx'
import RestingCard from '../components/RestingCard.tsx'
import ZoneBars, { isThin, topOf } from '../components/ZoneBars.tsx'
import {
  askHeartAgain,
  limitsText,
  measuredIn,
  minutesText,
  openFrom,
  partName,
  periodName,
  useHeartPeriods,
  useHeartZones,
  zoneColor,
  zoneName,
  zonesText,
  type ShownPeriod
} from '../lib/heart-zones.ts'
import type { HeartAbout } from '../lib/heart-kept.ts'
import { heartView, keepHeartView } from '../lib/heart-view.ts'
import { MOBILE } from '../lib/mobile.ts'
import { useToday } from '../lib/today.ts'
import { heartZonesSheet } from '../sheets.tsx'
import './heart-rate.css'

const COUNT = 12

function Bars({
  periods,
  kind,
  picked,
  onPick
}: {
  periods: ShownPeriod[]
  kind: PeriodKind
  picked: ShownPeriod
  onPick: (from: string) => void
}) {
  const today = useToday()
  const top = topOf(periods)
  const name = (p: ShownPeriod) => periodName(p, kind, today)
  const [begin, last] = [periods[0], periods.at(-1)]
  return (
    <div className="card">
      <div className="hz-head">
        <h2>{name(picked)}</h2>
        <span className="muted small">{measuredIn(picked)}</span>
      </div>
      {HEART_PARTS.map(part => (
        <section className="hz-big" key={part} aria-label={partName(part)}>
          <div className="hz-head">
            <h3>{partName(part)}</h3>
            <b>{picked.measured ? minutesText(totalOf(picked.minutes[part])) : '–'}</b>
          </div>
          <p className="muted small">{zonesText(picked.minutes[part]) || '\u00a0'}</p>
          <ZoneBars
            periods={periods}
            part={part}
            top={top}
            picked={picked.from}
            onPick={onPick}
            name={name}
            ariaLabel={partName(part)}
          />
        </section>
      ))}
      {begin && last && begin !== last && (
        <div className="hz-axis muted small" aria-hidden="true">
          <span>{kind === 'week' ? fmtDate(begin.from) : name(begin)}</span>
          <span>{name(last)}</span>
        </div>
      )}
      <ChartLegend
        items={[
          ...HEART_ZONES.map(z => ({ color: zoneColor(z), label: zoneName(z) })),
          ...(periods.some(isThin)
            ? [{ color: zoneColor('vigorous'), opacity: 0.45, label: t('Less than half measured') }]
            : [])
        ]}
      />
    </div>
  )
}

/** What of a day lies in the zones, part by part. */
const dayText = (d: HeartDay): string =>
  HEART_PARTS.flatMap(part => {
    const min = totalOf(d.minutes[part])
    return min ? [`${partName(part)} ${minutesText(min)}`] : []
    // With a value in it, so that a problem report has no words for the row that was tapped (lib/trail.ts).
  }).join(' · ') || t('{0} in the zones', minutesText(0))

function Days({ period, today, about }: { period: ShownPeriod; today: string; about: HeartAbout }) {
  const nav = useNavigate()
  const days = new Map(period.days.map(d => [d.day, d]))
  const all: string[] = []
  const first = about.first && about.first > period.from ? about.first : period.from
  for (let d = period.to < today ? period.to : today; d >= first; d = addDays(d, -1)) all.push(d)
  const open = openFrom(about)
  return (
    <Section title={t('Days')}>
      {all.map(d => {
        const day = days.get(d)
        return (
          <Row
            key={d}
            title={fmtDate(d, true)}
            subtitle={day ? dayText(day) : d >= open ? t('Nothing here yet') : t('Nothing measured')}
            {...(day && { accessory: 'chevron' as const, onClick: () => void nav('/stats/heart/' + d) })}
          />
        )
      })}
    </Section>
  )
}

function Nothing({ signedIn }: { signedIn: boolean }) {
  const nav = useNavigate()
  return (
    <div className="card">
      <h2>{t('No heart rate on your server yet')}</h2>
      <p className="muted hz-ask-text">
        {signedIn
          ? t(
              'Your watch app saves it to Health Connect on your phone. ForkLift sends it to your own server when you turn on "Send all Health Connect data to my server", and the server adds up the minutes.'
            )
          : t('The minutes are added up on your own server. Connect ForkLift to it and sign in first.')}
      </p>
      {MOBILE && signedIn && (
        <Button variant="tinted" onClick={() => void nav('/settings/health-connect')}>
          {t('Open Health Connect settings')}
        </Button>
      )}
    </div>
  )
}

function How() {
  return (
    <details className="hz-how">
      <summary>{t('How this is counted')}</summary>
      <p>
        {t(
          'A minute counts by the average of its readings. A minute without a reading is unknown and counts nowhere, so a week you wore the watch less has fewer minutes.'
        )}
      </p>
      <p>
        {t(
          'Lifting is every minute of a workout logged here, and of strength training your watch saved. It has bars of its own because lifting raises the heart rate more than the same effort in cardio does.'
        )}
      </p>
      <p>
        {t(
          'Below moderate there is nothing to count: that is most of every day. A walk can stay below it, and then it has no minutes.'
        )}
      </p>
      <p>{t('When two apps measured the same day, one of them is read. They are never added up.')}</p>
    </details>
  )
}

/** The last weeks or months, once there are limits to count with. */
function Counted({ about, zones }: Pick<ReturnType<typeof useHeartZones>, 'zones'> & { about: HeartAbout }) {
  const today = useToday()
  const [{ kind, from: asked }, setView] = useState(heartView)
  const pick = (picked: { kind?: PeriodKind; from: string | null }) => {
    keepHeartView(picked)
    setView(heartView())
  }
  const { periods, waiting, error, from } = useHeartPeriods(zones.limits, about, kind, COUNT)
  const picked = periods.find(p => p.from === asked) ?? periods.at(-1)
  if (!picked) return null
  return (
    <>
      <Segmented
        className="seg-range"
        of={t('Heart rate zones')}
        value={kind}
        onChange={k => pick({ kind: k, from: null })}
        options={[
          { value: 'week', label: t('Weeks') },
          { value: 'month', label: t('Months') }
        ]}
      />
      {error && !from && <LoadError error={error} retry={askHeartAgain} />}
      {(waiting > 0 || from) && (
        <output className="muted small hz-note">
          {from ? t('Your server did not answer. This was read {0}.', fmtAgo(from)) : t('Adding up…')}
          {from && error ? ' ' + t('Some of it could not be read.') : null}
        </output>
      )}
      <Bars periods={periods} kind={kind} picked={picked} onPick={d => pick({ from: d })} />
      {!picked.unread && <Days period={picked} today={today} about={about} />}
    </>
  )
}

export default function HeartRate() {
  const { signedIn, about, zones, finding } = useHeartZones()
  const { data, error } = about
  return (
    <div className="narrow">
      <PageHeader back="/stats" from={t('Stats')} title={t('Heart rate')} />
      {!signedIn || (data && !data.first) ? (
        <>
          <Nothing signedIn={signedIn} />
          {signedIn && <RestingCard alone />}
        </>
      ) : !data || finding ? (
        error ? (
          <LoadError error={error} retry={askHeartAgain} />
        ) : (
          <div className="empty">{t('Loading…')}</div>
        )
      ) : (
        <>
          {zones.limits ? (
            <Counted about={data} zones={zones} />
          ) : (
            <div className="card">
              <h2>{t('Where do your zones begin?')}</h2>
              <p className="muted hz-ask-text">
                {zones.resting === null
                  ? t('There is no resting heart rate from your watch, so type them in.')
                  : t('Tell ForkLift your year of birth, or type them in as your watch app has them.')}
              </p>
              <Button variant="primary" onClick={heartZonesSheet}>
                {t('Set your zones')}
              </Button>
            </div>
          )}
          {zones.limits && (
            <Section
              footer={
                (zones.typed
                  ? t('You typed these in.')
                  : t(
                      'Worked out from your resting and your highest heart rate, so they move a little when those do.'
                    )) +
                ' ' +
                t('The same ones count for every week, also for those that are over.')
              }
            >
              <Row
                title={t('Zones begin at')}
                subtitle={t('{0} bpm', limitsText(zones.limits))}
                accessory="chevron"
                onClick={heartZonesSheet}
              />
            </Section>
          )}
          <RestingCard />
          <How />
          {data.lastUpload !== null && (
            <p className="muted small hz-note">{t('Last sent from your phone: {0}', fmtAgo(data.lastUpload))}</p>
          )}
        </>
      )}
    </div>
  )
}
