// Swiping a card to the day before or after (the diary's totals, issue #324). The card follows the
// finger; let go past a quarter of its width, or with a flick, and the next day comes in from that
// side. Up and down stays the page's scroll: the box needs `touch-action: pan-y` (.day-swipe).
import { useRef, type TouchEvent } from 'react'

const SLOP = 10 // px before it is a swipe and not a tap or a scroll
const FLICK = 0.4 // px a millisecond
const FLICK_MIN = 30 // px a flick covers at least

/** 1 for the day after (the finger went left), -1 for the day before, 0 to stay. */
export function swipeStep(dx: number, ms: number, width: number): -1 | 0 | 1 {
  const far = Math.abs(dx) >= width / 4
  const flick = Math.abs(dx) >= FLICK_MIN && Math.abs(dx) / Math.max(1, ms) >= FLICK
  if (!far && !flick) return 0
  return dx < 0 ? 1 : -1
}

/**
 * Touch handlers for a box around the card. The box stays where it is and only the card in it moves,
 * so a quick second swipe counts while the last one is still sliding in.
 * `canGo` says whether there is a day that way.
 */
export function useDaySwipe(go: (step: -1 | 1) => void, canGo: (step: -1 | 1) => boolean) {
  const from = useRef<{ x: number; y: number; at: number; on: boolean } | null>(null)
  const place = (box: HTMLElement, x: number, ms: number) => {
    const el = box.firstElementChild
    if (!(el instanceof HTMLElement)) return
    el.style.transition = ms ? `transform ${ms}ms ease-out` : 'none'
    el.style.transform = x ? `translateX(${x}px)` : ''
  }
  const onTouchStart = (e: TouchEvent<HTMLElement>) => {
    const p = e.touches[0]
    from.current = p && e.touches.length === 1 ? { x: p.clientX, y: p.clientY, at: e.timeStamp, on: false } : null
  }
  const onTouchMove = (e: TouchEvent<HTMLElement>) => {
    const s = from.current
    const p = e.touches[0]
    if (!s || !p) return
    const dx = p.clientX - s.x
    const dy = p.clientY - s.y
    if (!s.on) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return
      // more up or down than sideways: the page scrolls, and this touch is not looked at again
      if (Math.abs(dx) <= Math.abs(dy)) {
        from.current = null
        return
      }
      s.on = true
    }
    // where there is no day it gives a little and no more
    place(e.currentTarget, canGo(dx < 0 ? 1 : -1) ? dx : dx / 5, 0)
  }
  const onTouchEnd = (e: TouchEvent<HTMLElement>) => {
    const s = from.current
    from.current = null
    if (!s?.on) return
    const el = e.currentTarget
    const dx = (e.changedTouches[0]?.clientX ?? s.x) - s.x
    const step = swipeStep(dx, e.timeStamp - s.at, el.offsetWidth)
    if (step && canGo(step)) {
      go(step)
      place(el, (step * el.offsetWidth) / 3, 0)
      el.getBoundingClientRect() // laid out there first, so that it starts from there
    }
    place(el, 0, 180)
  }
  const onTouchCancel = (e: TouchEvent<HTMLElement>) => {
    if (from.current?.on) place(e.currentTarget, 0, 180)
    from.current = null
  }
  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }
}
