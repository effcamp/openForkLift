// Hardware keys (issue #133, lib/workout-keys.ts): Space or Enter ticks the next set, ← and →
// switch exercise.
import { useEffect, useRef } from 'react'
import { nextOpenSet, workoutKeyAction } from '../../../lib/workout-keys.ts'
import { useUI } from '../../../store/useUI.ts'
import type { Flow } from './flow.ts'
import { startTimed } from './holds.ts'
import { liveState, modeAt } from './live.ts'
import { focusUnit, navigateUnit } from './moves.ts'
import { tickByHand } from './tick.ts'

// How long after a key starts a hold the same key is not yet its "Done" (#133). A USB button
// that bounces, or a double press, sends two presses a moment apart: the first starts the hold,
// and the second logged it at one second.
const HOLD_KEY_GRACE_MS = 1500

function tickNext(flow: Flow, showCurrent: () => void) {
  // A hold being timed: the key is its "Done", which logs what was actually held, once the
  // hold has run past its first moments (HOLD_KEY_GRACE_MS).
  const work = useUI.getState().work
  if (work) {
    if (Date.now() - (work.endsAt - work.total * 1000) >= HOLD_KEY_GRACE_MS) useUI.getState().finishWorkEarly()
    return
  }
  // Counting in to one: a press goes on with a paused count-in and is no short cut past it, since the
  // press that started it may bounce too.
  const { countIn, resumeAuto } = useUI.getState()
  if (countIn) {
    if (countIn.paused) resumeAuto()
    return
  }
  const fresh = liveState().active
  const next = nextOpenSet(fresh?.entries, fresh?.cur)
  if (!next) return
  // The exercise on screen is finished: this press brings up the next one, and the one after
  // ticks its set. A key never logs a set for an exercise that was not in front of you.
  if (!next.current) {
    focusUnit(next.idx)
    showCurrent()
  }
  // A timed set is started rather than ticked, as its play button does; the timer ticks it.
  else if (!next.side && modeAt(next.idx) === 'time') startTimed(flow, next.idx, next.i)
  else tickByHand(flow, next)
}

/** `showCurrent` brings the current exercise into view: a key that moves it may move it off screen. */
export function useWorkoutKeys(flow: Flow, showCurrent: () => void) {
  const tabbed = useRef(false)
  const show = useRef(showCurrent)
  show.current = showCurrent
  useEffect(() => {
    const onKey = (event: KeyboardEvent): boolean => {
      // A sheet on top owns the keyboard (Escape closes it, Enter confirms in it).
      if (useUI.getState().sheets.length) return false
      const action = workoutKeyAction(event, { tabbed: tabbed.current })
      if (!action) return false
      event.preventDefault()
      if (action === 'tick') tickNext(flow, show.current)
      else {
        navigateUnit(action === 'next' ? 1 : -1)
        show.current()
      }
      return true
    }
    // A Space that ticked must not also press the button a click left focus on. Preventing the
    // keydown is enough for Chrome; Firefox presses a button on the keyup, so that goes too.
    let spaceTaken = false
    const down = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        tabbed.current = true
        return
      }
      const taken = onKey(event)
      if (event.key === ' ') spaceTaken = taken
    }
    const up = (event: KeyboardEvent) => {
      if (event.key === ' ' && spaceTaken) {
        spaceTaken = false
        event.preventDefault()
      }
    }
    const pointer = () => {
      tabbed.current = false
    }
    document.addEventListener('keydown', down)
    document.addEventListener('keyup', up)
    document.addEventListener('pointerdown', pointer, true)
    return () => {
      document.removeEventListener('keydown', down)
      document.removeEventListener('keyup', up)
      document.removeEventListener('pointerdown', pointer, true)
    }
  }, [flow])
}
