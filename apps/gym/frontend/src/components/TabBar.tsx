import { useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { effectiveRoutineIds, effectiveRoutines } from '../lib/history.js'
import { todayISO } from '../lib/format.js'
import { dayApart, nextSessionIds } from '../lib/day-sessions.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.tsx'
import Elapsed from './Elapsed.tsx'
import { useConnectionTrouble } from './SyncBanner.tsx'
import { retapTab } from '../lib/scroll-top.ts'
import type { Routine, State } from '../types/model.ts'

// Module scope, not TabBar's render body. Declared inside it, `Tab` was a new function on every
// render, so React saw a different component type each time and threw the button away and built a
// fresh one — on a bar that is fixed on screen, and once a second for the whole of a rest. The
// state it took with it is the DOM node itself: focus, the :active tint, any in-flight transition.
function Tab({
  active,
  icon,
  label,
  onClick,
  dot,
  tour
}: {
  active: boolean
  icon: string
  label: string
  onClick: () => void
  dot?: boolean
  tour: string
}) {
  return (
    <button
      className={active ? 'on' : ''}
      onClick={onClick}
      data-tour={tour}
      aria-label={dot ? label + ', ' + t('Connection problem') : undefined}
    >
      <span className="tab-ic">
        <Icon name={icon} />
        {dot && <span className="tab-dot" aria-hidden="true" />}
      </span>
      <span>{label}</span>
    </button>
  )
}

// How long a press on Start is held before it opens the picker instead (#930).
export const START_HOLD_MS = 450

export default function TabBar({
  onStart,
  onPick
}: {
  /** Starts a workout of these routines. */
  onStart: (routineIds: string[]) => void
  /** Opens the pick-a-workout sheet. */
  onPick?: () => void
}) {
  const nav = useNavigate()
  const hold = useRef<ReturnType<typeof setTimeout> | 'fired' | null>(null)
  const loc = useLocation()
  const S = useStore(s => s.S as State)
  const user = useStore(s => s.user)
  const isGuest = useStore(s => s.isGuest())
  // With the connection banner switched off, a sync problem shows as a dot on Home, the tab
  // Settings lives under (#369, #330).
  const trouble = useConnectionTrouble()
  if (!user && !isGuest) return null
  const cur = loc.pathname.split('/')[1] || 'home'
  // A screen without a tab of its own lights the tab it is opened from (Muscles from both).
  const PARENT: Record<string, string | undefined> = {
    history: 'stats',
    'structural-balance': 'stats',
    tools: 'stats',
    measurements: 'stats',
    settings: 'home',
    checkin: 'home',
    muscles: 'library',
    trainer: 'home'
  }
  const parent = cur === 'muscles' && (loc.state as { from?: string } | null)?.from === '/stats' ? 'stats' : PARENT[cur]
  const on = (k: string) => cur === k || parent === k

  // Root tabs are peers, not another level to unwind with Android Back. The tab you are already
  // on takes you to the top of its page instead (lib/scroll-top.ts).
  const switchTab = (path: string) => {
    if (loc.pathname !== path || loc.search) void nav(path, { replace: true })
    else retapTab(path)
  }

  const running =
    !!S.active && cur !== 'workout' && !S.active.editingWorkoutId && !S.active.backfill && (S.active.start ?? 0) > 0
  const startWorkout = () => {
    // The press was held: the picker is open already, and this click is its release.
    if (hold.current === 'fired') {
      hold.current = null
      return
    }
    if (!S.active) {
      // Settings → Workout → Start button (#930): every tap asks which workout.
      if (S.startPick === 'ask' && onPick) {
        onPick()
        return
      }
      // A day trained separately (#908) starts its next session not done yet.
      if (dayApart(S, todayISO())) {
        const ids = nextSessionIds(S, todayISO()) as string[] | null
        if (ids) {
          onStart(ids)
          return
        }
        // A weekday can hold several routines; start the combined session if any of them has
        // exercises, otherwise fall through to the picker.
      } else if ((effectiveRoutines(S, todayISO()) as Routine[]).some(r => r.ex.length)) {
        onStart(effectiveRoutineIds(S, todayISO()) as string[])
        return
      }
    }
    void nav('/workout')
  }
  // A long press on Start opens the picker (#930): today's plan on top, everything else below.
  // A tap still does what Start always did. Only with no workout running.
  const holdStart = () => {
    if (S.active || !onPick) return
    if (hold.current !== 'fired' && hold.current !== null) clearTimeout(hold.current)
    hold.current = setTimeout(() => {
      hold.current = 'fired'
      try {
        navigator.vibrate?.(10)
      } catch {
        /* no vibration here */
      }
      onPick()
    }, START_HOLD_MS)
  }
  const holdEnd = () => {
    if (hold.current !== 'fired') {
      if (hold.current !== null) clearTimeout(hold.current)
      hold.current = null
    }
  }

  return (
    <nav id="tabbar">
      <Tab
        active={on('home')}
        icon="house"
        label={t('Home')}
        dot={trouble}
        onClick={() => switchTab('/home')}
        tour="tab-home"
      />
      <Tab active={on('plan')} icon="calendar" label={t('Plan')} onClick={() => switchTab('/plan')} tour="tab-plan" />
      {/* On the workout screen itself there is nothing to resume, so the button reads as the
          tab it is and stays lit (#29); anywhere else it brings you back to the exercise you
          were on — the marker is kept in S.active.cur and never moves on its own (#21). The
          glyph is always play: start and resume are one concept, and an exercise is a dumbbell.
          A live session you stepped away from shows its running time instead of a word, the
          button still named Resume; a past workout being edited or logged after the fact has no
          clock to run. */}
      <button
        data-tour="start"
        className={'start' + (S.active ? ' rec' : '') + (S.active && cur === 'workout' ? ' on' : '')}
        onClick={startWorkout}
        onPointerDown={holdStart}
        onPointerUp={holdEnd}
        onPointerLeave={holdEnd}
        onPointerCancel={holdEnd}
        onContextMenu={e => {
          if (!S.active && onPick) e.preventDefault()
        }}
        aria-label={running ? t('Resume') : undefined}
      >
        <span className="cir">
          <Icon name="play" />
        </span>
        {running && S.active ? (
          <span className="tab-time">
            <Elapsed start={S.active.start ?? 0} pausedAt={S.active.pausedAt as number | undefined} />
          </span>
        ) : (
          <span>
            {S.active
              ? cur === 'workout'
                ? t('Workout')
                : S.active.editingWorkoutId
                  ? t('Edit workout')
                  : t('Resume')
              : t('Start')}
          </span>
        )}
      </button>
      <Tab active={on('food')} icon="apple" label={t('Food')} onClick={() => switchTab('/food')} tour="tab-food" />
      <Tab active={on('stats')} icon="chart" label={t('Stats')} onClick={() => switchTab('/stats')} tour="tab-stats" />
      <Tab
        active={on('library')}
        icon="dumbbell"
        label={t('Exercises')}
        onClick={() => switchTab('/library')}
        tour="tab-library"
      />
    </nav>
  )
}
