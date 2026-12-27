// The open workout: one list, every unit stacked so the whole session is visible and scrollable (FEATURES.md,
// decided 2026-12-13), under a pinned header.
//
// Each hook looks after one thing (folding, scrolling, holds, keys, the lock screen) and each component draws
// one part. They share the session worked out for this render (session.ts) and what the screen remembers
// between ticks (flow.ts). docs/design/LIST_VIEW.md has the map.
import { circuitOf } from '../../../lib/circuit.ts'
import { supersetUnits } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../../../components/Icon.tsx'
import WorkoutScrollAnchor from '../../../components/WorkoutScrollAnchor.tsx'
import { useListReorder } from '../../../lib/use-list-reorder.ts'
import { useCircuit } from '../../../store/useCircuit.ts'
import { useUI } from '../../../store/useUI.ts'
import { type LiveEntry, useLiveStore as useStore } from '../types.ts'
import { discardWorkout } from './finish.ts'
import { useFlow } from './flow.ts'
import { useHolds } from './holds.ts'
import { liveState } from './live.ts'
import { moveUnitTo } from './moves.ts'
import { SessionEnd } from './SessionEnd.tsx'
import { openSessionMenu } from './session-menu.ts'
import { SessionNotices } from './SessionNotices.tsx'
import { sessionOf } from './session.ts'
import { UnitCard } from './UnitCard.tsx'
import { useFolding } from './use-folding.ts'
import { useWorkoutKeys } from './use-keys.ts'
import { useListScroll } from './use-list-scroll.ts'
import { useLiveActions } from './use-live-actions.ts'
import { usePresence } from './use-presence.ts'
import { useSwipeHint } from './use-swipe-hint.ts'
import { WorkoutHeader } from './WorkoutHeader.tsx'

// Workouts whose circuit player already opened by itself (useOwnCircuit), so closing it sticks.
const circuitAutoOpened = new Set()
// A routine that is one circuit and nothing else (Plan → routine → Routine type) opens on its
// player, ready to start: that is the whole point of it. Once per workout, and only before any set.
function useOwnCircuit(id: string | undefined) {
  useEffect(() => {
    const live = liveState().active
    if (!live || live.editingWorkoutId || live.backfill || circuitAutoOpened.has(live.id)) return
    const us = supersetUnits(live.entries || [])
    const only = us.length === 1 ? us[0] : undefined
    if (!only || !circuitOf(live.entries, only, { onTarget: true })) return
    if (live.entries.some((e: LiveEntry) => e.sets?.some(x => x.done))) return
    circuitAutoOpened.add(live.id)
    if (!useCircuit.getState().run) useCircuit.getState().openAt(only[0])
  }, [id])
}

export function ActiveWorkout() {
  const nav = useNavigate()
  const w = sessionOf(useStore(s => s.S))
  const { A, units, unitKeys, editing, paused } = w
  // Only what this screen shows of the timers: the whole UI store here re-rendered every card
  // of the workout once a second while a rest or a hold counted down (`left` changes each tick).
  // A count-in is part of it: both write by index.
  const working = useUI(s => !!(s.work ?? s.countIn))
  // Paused here, by a reload of a paused workout or on another device (#976): the timers hold too.
  useEffect(() => {
    if (paused) useUI.getState().pauseAuto()
  }, [paused])
  useOwnCircuit(A.id)
  const fold = useFolding(w)
  const flow = useFlow(A.entries)
  useSwipeHint(w)
  const list = useListScroll(w, flow)
  const reorder = useListReorder(units.length, (from, to) => moveUnitTo(flow, from, to))
  useHolds(flow)
  const discard = () => discardWorkout(() => nav('/home'))
  useLiveActions(flow, discard)
  // In the list the current exercise can be off screen. A key that moves it brings it into
  // view the way opening the list does; ticking and tapping never scroll it.
  useWorkoutKeys(flow, () => list.showUnit('.wl-unit.cur'))
  usePresence(editing)

  // A tap on a chip at the top (#323) scrolls to that unit and lights its chip up, and "Current" stays where
  // it was, the same as scrolling there by hand.
  const pickChip = (chip: { key: string; unit: number[] }) => {
    list.setVisible(chip.unit[0]!)
    // A folded unit opens as you jump to it: you tapped it to see it.
    const key = unitKeys[units.findIndex(u => u[0] === chip.unit[0])]
    if (key && !fold.isOpen(key)) fold.setOpen([key], true)
    list.showUnit(`.wl-unit[data-unit-key="${chip.key}"]`, true)
  }
  const collapsed = units.filter((_, k) => !fold.isOpen(unitKeys[k]!)).map(u => u.join('-'))
  return (
    <WorkoutScrollAnchor enabled collapsed={collapsed.join(',')}>
      <WorkoutHeader
        w={w}
        headerRef={list.header}
        visible={list.visible}
        onPick={pickChip}
        onMenu={() => openSessionMenu(w, flow, fold)}
        onMinimize={() => nav('/home')}
        onDiscard={discard}
      />
      <SessionNotices {...w} />
      {A.entries.length ? (
        <div
          className="workout-list"
          data-testid="workout-list"
          ref={el => {
            list.list.current = el
            reorder.listRef.current = el
          }}
        >
          {units.map((_, at) => (
            <UnitCard key={unitKeys[at]} {...{ w, flow, fold, list, reorder, working, at }} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <div className="ico">
            <Icon name="shuffle" />
          </div>
          {t('Freestyle workout. Add your first exercise and off you go.')}
        </div>
      )}
      <SessionEnd w={w} flow={flow} working={working} />
    </WorkoutScrollAnchor>
  )
}
