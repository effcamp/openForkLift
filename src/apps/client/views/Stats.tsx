import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useMeasurements, useWorkouts } from '../store/gym-records.ts'
import { countedS } from '../lib/counted-log.ts'
import { entryTimes } from '../lib/exercise-time.ts'
import { t } from '@forklift/core/i18n'
import { Arranged, CustomizeLink } from '../components/PageLayout.tsx'
import { groupHidden } from '../lib/page-layout.ts'
import CardioWeekCard from '../components/CardioWeek.tsx'
import { foodOnHome } from '../components/FoodHome.tsx'
import FoodWeightCard from '../components/FoodWeightCard.tsx'
import { useFoodWeight } from '../lib/food-queries.ts'
import { todayISO } from '@forklift/core/format'
import Icon from '../components/Icon.tsx'
import DailyFormCard from '../components/DailyFormCard.tsx'
import { StrengthLevelsCard } from '../components/StrengthLevel.tsx'
import { loadOfWeeklyPlan } from '@forklift/core/muscles'
import { hasEffort, hasEstimableEffort } from '../lib/effort.ts'
import { isOn } from '@forklift/core/modules'
import type { State, Workout } from '@forklift/core/model'
import type { ReactNode } from 'react'
import { ActivityCard } from './stats/ActivityCard.tsx'
import BodyWeightCard from '../components/BodyWeightCard.tsx'
import { EffortCard } from './stats/EffortCard.tsx'
import { ExerciseTimeCard } from './stats/ExerciseTimeCard.tsx'
import { HeartZonesCard } from './stats/HeartZonesCard.tsx'
import { MusclesCard } from './stats/muscles/MusclesCard.tsx'
import { ProgressCard } from './stats/progress/ProgressCard.tsx'
import { type ProgressPick, useProgressPick } from './stats/progress/use-progress-pick.ts'
import { RecentWorkouts } from './stats/RecentWorkouts.tsx'
import { statsLinks } from './stats/stats-links.tsx'
import { StatsIndex } from './stats/StatsIndex.tsx'
import { TotalsCard } from './stats/TotalsCard.tsx'

/** The parts of the page that show right now. Hidden in Customize: a part whose cards are all hidden
    goes with them (Body and Lifts keep their list of pages, so they stay). */
function partsOf(S: State, withFood: boolean) {
  const gone = (g: string) => groupHidden(S, 'stats', g, withFood ? [] : ['foodweight'])
  const effortOn = isOn(S, 'effort')
  const effortCard = effortOn && (hasEffort(S) || hasEstimableEffort(S))
  const timeCard = S.workouts.some((w: Workout) => entryTimes(w).length)
  return {
    overview: !gone('overview'),
    body: isOn(S, 'body') && !gone('body'),
    effort: (effortCard || (effortOn && timeCard)) && !gone('effort'),
    effortCard,
    timeCard
  }
}

/** Plan's "Weekly muscle volume" row lands here (/stats?focus=weekly-volume): the Muscles card
    opens on Planned and scrolls into view. The router is a HashRouter, so the query sits in the
    hash; the scroll waits a frame for the page's own scroll-to-top on navigation to happen first. */
function usePlanFocus() {
  const [planFocus] = useState(() =>
    /[?&]focus=weekly-volume\b/.test(typeof window === 'undefined' ? '' : window.location.hash || '')
  )
  useEffect(() => {
    if (!planFocus) return
    const frame = window.requestAnimationFrame(() =>
      document.getElementById('weekly-volume')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    )
    return () => window.cancelAnimationFrame(frame)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return planFocus
}

/** One part of the page, with its heading. */
function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="stats-sect" id={'stats-' + id} data-stats-sect={id} aria-labelledby={'stats-h-' + id}>
      <h2 className="stats-sect-h" id={'stats-h-' + id}>
        {title}
      </h2>
      {children}
    </section>
  )
}

// The cards of each part are yours to arrange (Customize at the end of the page,
// components/PageLayout.tsx); a card stays in its own part.
function Overview({ S, logS }: { S: State; logS: State }) {
  const logged = useWorkouts()
  const signedIn = useStore(s => !!s.user)
  return (
    <section className="stats-sect" id="stats-overview" data-stats-sect="overview" aria-label={t('Overview')}>
      <Arranged
        page="stats"
        S={S}
        items={[
          { id: 'totals', node: <TotalsCard S={S} /> },
          // Daily form (v1.4.5): vitals from the phone's health store and what the check-ins say.
          { id: 'dailyform', node: isOn(S, 'health') && <DailyFormCard S={S} /> },
          // Cardio minutes a week, with a goal if you set one (D#84).
          { id: 'cardio', node: S.workouts.length > 0 && <CardioWeekCard S={S} /> },
          // Minutes in the heart rate zones, which the server adds up (#603).
          { id: 'heartzones', node: signedIn && isOn(S, 'health') && <HeartZonesCard /> },
          { id: 'activity', node: <ActivityCard S={S} logS={logS} /> },
          { id: 'recent', node: logged.length > 0 && <RecentWorkouts logged={logged} /> }
        ]}
      />
    </section>
  )
}

/** The cards about what you lift, the first two with what the page keeps for them. */
function liftCards(S: State, progress: ProgressPick, planFocus: boolean) {
  const { workouts } = S
  return [
    { id: 'progress', node: <ProgressCard S={S} pick={progress} /> },
    {
      id: 'muscles',
      node: (workouts.length > 0 || Object.keys(loadOfWeeklyPlan(S)).length > 0) && (
        <MusclesCard S={S} planFocus={planFocus} />
      )
    },
    // Beginner to Elite for the main lifts (lib/strength-level.ts); hidden without a weigh-in.
    { id: 'strength', node: workouts.length > 0 && isOn(S, 'strength') && <StrengthLevelsCard S={S} /> }
  ]
}

export default function Stats() {
  const nav = useNavigate()
  // Exercises kept out of progression are kept out of the statistics too (lib/counted-log.ts).
  // What only says you trained that day, the Activity heatmap by time and Recent workouts, reads
  // the log as it is, like History and the calendar: a workout kept out of progression was still
  // a workout (Discord 2026-11-22: it vanished from both).
  const logS = useStore(s => s.S)
  const S = countedS(logS)
  const measurements = useMeasurements()
  const planFocus = usePlanFocus()
  const progress = useProgressPick()
  const effortOn = isOn(S, 'effort')
  const bodyOn = isOn(S, 'body')
  const foodWeight = useFoodWeight(todayISO(), bodyOn && foodOnHome())
  const parts = partsOf(S, !!foodWeight?.first)
  const sections = [
    parts.overview && { value: 'overview', label: t('Overview') },
    parts.body && { value: 'body', label: t('Body') },
    { value: 'lifts', label: t('Lifts') },
    parts.effort && { value: 'effort', label: t('Effort') }
  ].filter(s => s !== false)
  const links = statsLinks(S, nav, measurements.at(-1)?.d)

  return (
    <>
      <div className="hdr">
        <div>
          <h1>{t('Stats')}</h1>
          <div className="sub">{t('Progress & history')}</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button
            className="iconbtn"
            data-tour="stats-history"
            onClick={() => nav('/history')}
            aria-label={t('History')}
          >
            <Icon name="history" />
          </button>
        </div>
      </div>

      {/* The page in four parts (redesign 1.4.5, P5), each with its own heading, and a sticky index
        that jumps to them and follows the scroll. It is still one page: every card is where a
        scroll finds it. /stats?section=lifts (and body, effort) opens on that part. */}
      <StatsIndex sections={sections} />

      {parts.overview && <Overview S={S} logS={logS} />}

      {parts.body && (
        <Part id="body" title={t('Body')}>
          <Arranged
            page="stats"
            S={S}
            items={[
              {
                id: 'foodweight',
                node: foodWeight?.first ? (
                  <FoodWeightCard data={foodWeight} onOpen={() => void nav('/stats/food-weight')} />
                ) : null
              },
              { id: 'bodyweight', node: <BodyWeightCard S={S} from="stats" /> },
              { id: 'links', node: links }
            ]}
          />
        </Part>
      )}

      <Part id="lifts" title={t('Lifts')}>
        <Arranged
          page="stats"
          S={S}
          items={[
            ...liftCards(S, progress, planFocus),
            // With Effort off the time per exercise moves to the end of Lifts, so no part is a lone card.
            { id: 'time', node: !effortOn && parts.timeCard && <ExerciseTimeCard S={S} /> },
            { id: 'links', node: !bodyOn && links }
          ]}
        />
      </Part>

      {parts.effort && (
        <Part id="effort" title={t('Effort')}>
          <Arranged
            page="stats"
            S={S}
            items={[
              { id: 'effort', node: parts.effortCard && <EffortCard S={S} /> },
              { id: 'time', node: parts.timeCard && <ExerciseTimeCard S={S} /> }
            ]}
          />
        </Part>
      )}
      <CustomizeLink page="stats" />
    </>
  )
}
