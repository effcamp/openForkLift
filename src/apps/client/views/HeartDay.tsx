// One day of heart rate (issue #603): the line, what was done and slept in it, and its minutes in each zone.
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { fmtAgo, fmtDate, fmtNum } from '@forklift/core/format'
import { countZones, HEART_PARTS, HEART_ZONES, totalOf, type ZoneLimits } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { addDays, isDay } from '@forklift/core/time'
import HeartGraph, { clockAt, markColor, markText } from '../components/HeartGraph.tsx'
import Icon from '../components/Icon.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { ChartLegend } from '../components/StatBars.tsx'
import { Row, Section } from '../components/ui.tsx'
import type { HeartAbout, HeartDayGraph } from '../lib/heart-kept.ts'
import {
  askHeartAgain,
  measuredText,
  minutesOf,
  minutesText,
  openFrom,
  partName,
  useHeartGraph,
  useHeartZones,
  zoneColor,
  zoneName,
  zonesText
} from '../lib/heart-zones.ts'
import { useToday } from '../lib/today.ts'
import './heart-rate.css'

function Graph({
  day,
  limits,
  about
}: {
  day: HeartDayGraph
  limits: ZoneLimits | null
  about: HeartAbout | undefined
}) {
  const range = t('Lowest {0}, highest {1}', fmtNum(day.lowest), fmtNum(day.highest))
  return (
    <div className="card">
      <div className="hz-head">
        <h2>{range}</h2>
        <span className="muted small">{measuredText(day.measured, minutesOf(day, about))}</span>
      </div>
      <HeartGraph
        start={day.start}
        end={day.end}
        zones={day.zones}
        minutes={day.minutes}
        bpm={day.bpm}
        marks={day.marks}
        limits={limits}
        ariaLabel={t('Heart rate over the day. {0}', range)}
      />
      {limits && (
        <ChartLegend
          items={[
            { color: 'var(--grey)', label: t('Below') },
            ...HEART_ZONES.map(z => ({ color: zoneColor(z), label: zoneName(z) }))
          ]}
        />
      )}
    </div>
  )
}

export default function HeartDay() {
  const nav = useNavigate()
  const today = useToday()
  const asked = useParams().day ?? ''
  const day = isDay(asked) && asked <= today ? asked : null
  const { signedIn, zones, about } = useHeartZones()
  const q = useHeartGraph(day ?? today)
  if (!day || !signedIn) return <Navigate to="/stats/heart" replace />
  const go = (n: number) => void nav('/stats/heart/' + addDays(day, n), { replace: true })
  const d = q.data
  const minutes = d && zones.limits && d.measured > 0 ? countZones(d.minutes, d.bpm, d.spans, zones.limits) : null
  return (
    <div className="narrow">
      <PageHeader back="/stats/heart" from={t('Heart rate zones')} title={fmtDate(day, true)} sub={t('Heart rate')}>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="iconbtn" aria-label={t('Previous day')} onClick={() => go(-1)}>
            <Icon name="chevronLeft" />
          </button>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('Next day')}
            disabled={day >= today}
            onClick={() => go(1)}
          >
            <Icon name="chevronRight" />
          </button>
        </div>
      </PageHeader>
      {q.isError && d && (
        <output className="muted small hz-note">
          {t('Your server did not answer. This was read {0}.', fmtAgo(q.dataUpdatedAt))}
        </output>
      )}
      {!d ? (
        q.isError ? (
          <LoadError error={q.error} retry={askHeartAgain} />
        ) : (
          <div className="empty">{t('Loading…')}</div>
        )
      ) : (
        <>
          {d.measured > 0 ? (
            <Graph key={day} day={d} limits={zones.limits} about={about.data} />
          ) : (
            <div className="empty">
              {day < openFrom(about.data)
                ? t('No heart rate was measured on this day.')
                : about.data?.lastUpload
                  ? t('Nothing here yet. Last sent from your phone: {0}', fmtAgo(about.data.lastUpload))
                  : t('Nothing here yet')}
            </div>
          )}
          {minutes && (
            <Section title={t('Minutes in the zones')}>
              {HEART_PARTS.map(part => (
                <Row
                  key={part}
                  title={partName(part)}
                  subtitle={zonesText(minutes[part]) || undefined}
                  value={minutesText(totalOf(minutes[part]))}
                />
              ))}
            </Section>
          )}
          {d.marks.length > 0 && (
            <Section title={t('What was in it')}>
              {d.marks.map(m => (
                <Row
                  key={m.part + m.start}
                  title={
                    <span className="hz-mark">
                      <i style={{ background: markColor(m.part) }} aria-hidden="true" />
                      {markText(m)}
                    </span>
                  }
                  subtitle={t('{0} to {1}', clockAt(m.start, d.zones), clockAt(m.end, d.zones))}
                />
              ))}
            </Section>
          )}
        </>
      )}
    </div>
  )
}
