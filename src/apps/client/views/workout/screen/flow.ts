// What the screen remembers while you tick your way through a workout, and no render shows.
import { type RefObject, useEffect, useRef } from 'react'
import type { LiveEntry } from '../types.ts'
import { doneSets } from './session.ts'

interface FlowState {
  /** Per exercise, the most sets ever ticked: only going past it is progress (setProgressHighWater). */
  marks: number[]
  /** The marker's index when the superset scroll last looked (use-list-scroll.ts). */
  lastCur: number | null
  /** The marker just moved on by itself: bring the next exercise into view. */
  reveal: boolean
}

export type Flow = RefObject<FlowState>

export function useFlow(entries: LiveEntry[]): Flow {
  const flow = useRef<FlowState>({ marks: entries.map(doneSets), lastCur: null, reveal: false })
  // The marks are index-keyed, and removing an exercise shifts every index above it down
  // (removeActiveExercise). Re-baseline whenever the list length changes, otherwise a
  // shifted exercise inherits its predecessor's mark and its real progress reads as a re-check.
  useEffect(() => {
    flow.current.marks = entries.map(doneSets)
  }, [entries.length])
  // A removed set takes its tick with it (deleteActiveSet): the exercise's mark comes down to what
  // is ticked now, or ticking the next set would read as a re-check and start no rest. Only on the
  // way down; a set added or put back by Undo leaves the mark where it is.
  const setCounts = entries.map((e: LiveEntry) => e.sets.length)
  const lastCounts = useRef(setCounts)
  useEffect(() => {
    const was = lastCounts.current
    lastCounts.current = setCounts
    if (was.length !== setCounts.length) return
    setCounts.forEach((n: number, k: number) => {
      if (n < was[k]!) flow.current.marks[k] = Math.min(flow.current.marks[k] || 0, doneSets(entries[k]!))
    })
  }, [setCounts.join(',')])
  return flow
}
