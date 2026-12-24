// Everything the scale says, over time (Stats → Body → Body weight): one value large, all of them as a list, and what the
// weight is made of. What counts as a change is decided in core/scale-course.ts; this page only says it. No verdicts: a
// scale measures weight and resistance, and the rest is a formula (docs/design/SCALE.md).
import { useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { addDays, noonOf } from '@forklift/core/time'
import {
  allCourses,
  changeSince,
  COURSE_RULES,
  latestSource,
  type CourseChange,
  type CoursePoint,
  type Courses
} from '@forklift/core/scale-course'
import type { WeightUnit } from '@forklift/core/model'
import {
  changeText,
  chartPoints,
  courseLabel,
  courseText,
  courseUnit,
  dayText,
  hubName,
  inUnit,
  SHOWN,
  sizeText,
  twoSources,
  type ShownKind
} from '../lib/scale-course.ts'
import { weightUnitOf } from '../lib/food-body.ts'
import { useScalePerson } from '../lib/scale-person.ts'
import { useToday } from '../lib/today.ts'
import LineChart from '../components/LineChart.tsx'
import Sparkline from '../components/Sparkline.tsx'
import WeightMakeup from '../components/WeightMakeup.tsx'
import { ChartLegend } from '../components/StatBars.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Segmented } from '../components/ui.tsx'
import { rangeOptions } from './stats/common.ts'
import './scale-stats.css'

/** A chart shows at least so many times the smallest difference worth a word. */
const LEAST_SPAN = 5
const leastSpan = (kind: ShownKind, unit: WeightUnit) => inUnit(kind, COURSE_RULES[kind].least * LEAST_SPAN, unit)

/** One value of the page: its days in the range, and what became of it in them. */
interface Shown {
  kind: ShownKind
  course: CoursePoint[]
  /** The latest there is, also when it is older than the range. */
  last: CoursePoint
  change: CourseChange | null
}

function shownIn(courses: Courses, from: string | null): Shown[] {
  return SHOWN.flatMap(kind => {
    const all = courses[kind]
    const last = all?.at(-1)
    if (!all || !last) return []
    return [{ kind, last, course: from ? all.filter(p => p.d >= from) : all, change: changeSince(all, kind, from) }]
  })
}

function BigChart({ shown, unit, hub }: { shown: Shown; unit: WeightUnit; hub: string }) {
  const { kind, course, last, change } = shown
  const { values, trend } = useMemo(() => chartPoints(kind, course, unit), [kind, course, unit])
  const label = courseLabel(kind)
  const two = twoSources(course)
  const [latest, other] = two?.ours ? [t('Your scale'), hub] : [hub, t('Your scale')]
  const said = changeText(kind, change, unit, true)
  return (
    <div className="card sc-chart">
      <div className="sc-head">
        <h2>{label}</h2>
        <b>{courseText(kind, last.trend, unit)}</b>
      </div>
      <p className="muted small">
        {!course.length
          ? t('No weigh-in in this time. The last one was on {0}.', dayText(last.d))
          : (said ??
            (course.length === 1 ? t('One weigh-in in this time, on {0}.', dayText(last.d)) : t('Not enough to tell')))}
      </p>
      {course.length > 0 && (
        <>
          <div className="chart">
            <LineChart
              points={values}
              trend={trend}
              h={180}
              unit={courseUnit(kind, unit)}
              least={leastSpan(kind, unit)}
              cut={two?.since ? { t: noonOf(two.since), label: latest } : null}
              ariaLabel={label}
            />
          </div>
          {course.length > 1 && (
            <ChartLegend
              items={[
                { mark: 'dot', color: 'var(--acc)', opacity: 0.45, label: t('Weigh-ins') },
                { color: 'var(--acc)', label: t('Trend') }
              ]}
            />
          )}
          {two && (
            <p className="muted small">
              {t(
                'The fainter line is from: {0}. It goes by another formula, so a step between the two is not your body.',
                other
              )}
            </p>
          )}
        </>
      )}
    </div>
  )
}

function ValueRow({
  shown,
  unit,
  kg,
  picked,
  onPick
}: {
  shown: Shown
  unit: WeightUnit
  /** The weight's trend on the day of the latest value, for a share of it in kg. */
  kg: number | undefined
  picked: boolean
  onPick: () => void
}) {
  const { kind, course, last, change } = shown
  const text = (v: number) => courseText(kind, v, unit)
  // The values of one source only: a step to another one is not to be read as a course.
  const own = latestSource(course)
  const first = own[0]
  return (
    <button type="button" className="lrow tap sc-row" aria-pressed={picked} onClick={onPick}>
      <span className="lrow-m">
        <span className="lrow-t">{courseLabel(kind)}</span>
        <span className="lrow-s">
          {changeText(kind, change, unit, change?.from.d !== course[0]?.d) ?? dayText(last.d)}
        </span>
      </span>
      <Sparkline
        ys={own.map(p => p.trend)}
        least={COURSE_RULES[kind].least * LEAST_SPAN}
        label={first ? t('Trend from {0} to {1}', text(first.trend), text(last.trend)) : ''}
      />
      <span className="lrow-v">
        {text(last.trend)}
        {kind === 'muscle' && kg !== undefined && <i>{courseText('weight', (kg * last.trend) / 100, unit)}</i>}
      </span>
    </button>
  )
}

/** Fat and everything else, from the trends of both. */
function Makeup({ courses, from, unit }: { courses: Courses; from: string | null; unit: WeightUnit }) {
  const { lean, fatKg } = courses
  const points = useMemo(() => {
    const fat = new Map(fatKg?.map(p => [p.d, p.trend]))
    return latestSource(lean ?? []).flatMap(p => {
      const f = fat.get(p.d)
      return f === undefined || (from && p.d < from)
        ? []
        : [{ t: noonOf(p.d), rest: inUnit('lean', p.trend, unit), fat: inUnit('fatKg', f, unit) }]
    })
  }, [lean, fatKg, from, unit])
  const [first, last] = [points[0], points.at(-1)]
  const parts = [
    { kind: 'fatKg', label: t('Fat'), color: 'var(--fat-line)', opacity: 0.7, course: fatKg },
    { kind: 'lean', label: t('Everything else'), color: 'var(--acc)', opacity: 0.35, course: lean }
  ] as const
  // Already in the unit shown.
  const mass = (v: number) => courseText('lean', v / inUnit('lean', 1, unit), unit)
  return (
    <div className="card sc-chart">
      {lean && <h2>{t('What your weight is made of')}</h2>}
      {first && last && first !== last && (
        <div className="chart">
          <WeightMakeup
            points={points}
            label={t(
              'Fat from {0} to {1}, everything else from {2} to {3}',
              mass(first.fat),
              mass(last.fat),
              mass(first.rest),
              mass(last.rest)
            )}
          />
        </div>
      )}
      {lean && (
        <ChartLegend
          items={parts.map(p => {
            const change = changeText(p.kind, changeSince(p.course, p.kind, from), unit)
            const now = p.course?.at(-1)
            return {
              color: p.color,
              opacity: p.opacity,
              label: p.label,
              value: [now && courseText(p.kind, now.trend, unit), change ?? (now && dayText(now.d))]
                .filter(Boolean)
                .join(' · ')
            }
          })}
        />
      )}
      <p className="muted small">
        {t(
          'A scale measures two things: your weight and the electrical resistance of your body. The rest is worked out from those with your height, age and sex. So it can’t tell whether lost weight was fat or muscle.'
        )}
      </p>
    </div>
  )
}

function How({ shown, unit, hub }: { shown: Shown; unit: WeightUnit; hub: string | null }) {
  const { kind, change } = shown
  return (
    <details className="sc-how">
      <summary>{t('How this is worked out')}</summary>
      <p>
        {t(
          'The line is the trend. A weigh-in moves it by a tenth of the way to its own value, more after a break, so one odd morning hardly shows.'
        )}
      </p>
      <p>
        {t(
          'A change is the trend at the end against the trend at the start. It is named only when it is larger than your weigh-ins scatter anyway, and doesn’t hang on a single one at the start or the end.'
        )}
        {change && change.beyond !== null && (
          <> {t('{0} has to move by more than {1} now.', courseLabel(kind), sizeText(kind, change.limit, unit))}</>
        )}
      </p>
      {hub && (
        <p>
          {t(
            'Values that came through {0} were worked out by another app or scale, with a formula ForkLift doesn’t know.',
            hub
          )}
        </p>
      )}
    </details>
  )
}

export default function ScaleStats() {
  const S = useStore(s => s.S)
  const unit = weightUnitOf(S)
  const today = useToday()
  const { person } = useScalePerson()
  const heightCm = Number(S.heightCm) || person?.heightCm
  const { bodyweight, bodyComp, bwDaily } = S
  const courses = useMemo(
    () => allCourses({ bodyweight, bodyComp, bwDaily, unit }, heightCm),
    [bodyweight, bodyComp, bwDaily, unit, heightCm]
  )
  const [range, setRange] = useState(90)
  const [picked, setPicked] = useState<ShownKind>('fat')
  const top = useRef<HTMLDivElement>(null)
  const from = range ? addDays(today, -range) : null
  const all = useMemo(() => shownIn(courses, from), [courses, from])
  const big = all.find(s => s.kind === picked) ?? all.find(s => s.kind !== 'weight') ?? all[0]
  const hub = hubName(bodyComp)
  const pick = (kind: ShownKind) => {
    setPicked(kind)
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    top.current?.scrollIntoView?.({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }
  return (
    <div className="narrow">
      <PageHeader back="/stats" from={t('Stats')} title={t('From your scale')} />
      {!big ? (
        <div className="empty">{t('Nothing from a scale yet. Its values come with your weigh-ins.')}</div>
      ) : (
        <>
          <div ref={top} className="sc-top">
            <Segmented
              className="seg-range"
              of={t('From your scale')}
              value={range}
              onChange={setRange}
              options={rangeOptions()}
            />
          </div>
          <BigChart shown={big} unit={unit} hub={hub} />
          <section className="sect" aria-label={t('All values')}>
            <div className="sect-b">
              {all.map(s => (
                <ValueRow
                  key={s.kind}
                  shown={s}
                  unit={unit}
                  kg={courses.weight?.findLast(p => p.d <= s.last.d)?.trend}
                  picked={s === big}
                  onPick={() => pick(s.kind)}
                />
              ))}
            </div>
          </section>
          <Makeup courses={courses} from={from} unit={unit} />
          <How shown={big} unit={unit} hub={all.some(s => s.course.some(p => !p.ours)) ? hub : null} />
        </>
      )}
    </div>
  )
}
