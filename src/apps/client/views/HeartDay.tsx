// One day of heart rate (issue #603): the line, what was done and slept in it, and its minutes in each zone.
import { useMemo } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { fmtAgo, fmtClockTime, fmtDate, fmtNum } from '@forklift/core/format'
import { countZones, HEART_PARTS, HEART_ZONES, totalOf, type ZoneLimits } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { addDays, isDay } from '@forklift/core/time'
import HeartGraph from '../components/HeartGraph.tsx'
import Icon from '../components/Icon.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { ChartLegend } from '../components/StatBars.tsx'
import { Row, Section } from '../components/ui.tsx'
import { SPORT_LABEL, type Sport } from '../lib/activities.ts'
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

type Mark = HeartDayGraph['marks'][number]
const MINUTE = 60_000
const HOUR = 3_600_000
// A watch that reads every second or two misses a minute now and then.
const HOLE = 4 * MINUTE

const markColor = (part: Mark['part']): string =>
  part === 'lifting' ? 'var(--acc)' : part === 'activity' ? 'var(--teal)' : 'var(--indigo)'

/** The clock where it was, not where this phone is now. */
function clockAt(at: number, zones: HeartDayGraph['zones']): string {
  const zone = zones.findLast(z => z.from <= at) ?? zones[0]
  return fmtClockTime(new Date(at + (zone?.offset ?? 0) * 1000).toISOString().slice(11, 16))
}
/** Midnight, six, noon, six: as each stretch of the day has them. */
function hoursOf({ start, end, zones }: Pick<HeartDayGraph, 'start' | 'end' | 'zones'>): number[] {
  return zones.flatMap((z, i) => {
    const from = i ? z.from : start
    const to = zones[i + 1]?.from ?? end + 1
    const shift = z.offset * 1000
    const out: number[] = []
    for (let at = Math.ceil((from + shift) / (6 * HOUR)) * 6 * HOUR - shift; at < to; at += 6 * HOUR) out.push(at)
    return out
  })
}

/** What a mark is called: the workout's own name, or what the watch said. */
function markText(m: Mark): string {
  if (m.part === 'sleep') return t('Sleep')
  // An activity logged here says its sport by its key.
  const sport = Object.hasOwn(SPORT_LABEL, m.name) ? SPORT_LABEL[m.name as Sport] : null
  if (sport) return t(sport)
  return m.name ? m.name.charAt(0).toUpperCase() + m.name.slice(1) : t('Workout')
}
/** When it was. Of what goes over midnight only the end that is in this day: two nights would read the same. */
function whenText({ start, end }: Mark, day: HeartDayGraph): string {
  const [from, to] = [clockAt(start, day.zones), clockAt(end, day.zones)]
  if (start < day.start && end > day.end) return t('All day')
  return start < day.start ? t('Until {0}', to) : end > day.end ? t('From {0}', from) : t('{0} to {1}', from, to)
}

function Graph({
  day,
  limits,
  about
}: {
  day: HeartDayGraph
  limits: ZoneLimits | null
  about: HeartAbout | undefined
}) {
  const at = useMemo(() => day.minutes.map(m => m * MINUTE), [day.minutes])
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
        at={at}
        step={MINUTE}
        bpm={day.bpm}
        marks={day.marks.map(m => ({
          key: m.part + m.start,
          start: m.start,
          end: m.end,
          color: markColor(m.part)
        }))}
        ticks={hoursOf(day).map(h => ({ at: h, label: clockAt(h, day.zones).replace(':00', '') }))}
        hole={HOLE}
        low={60}
        limits={limits}
        hint={t('Touch the line to read a minute.')}
        say={v => {
          const during = day.marks.find(m => m.start <= v && m.end > v)
          return clockAt(v, day.zones) + (during ? ' · ' + markText(during) : '')
        }}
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
                  subtitle={whenText(m, d)}
                />
              ))}
            </Section>
          )}
        </>
      )}
    </div>
  )
}
