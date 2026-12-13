'use client'
// Horizontal swipe between neighbours (days, weeks, months): the element follows the finger,
// and a long or fast enough swipe slides it out, swaps the content and slides the new one in
// from the other side. Vertical scrolling stays native (touch-action: pan-y). Works with a
// mouse too, and a drag never turns into a click on whatever was under the pointer.
import { useEffect, useRef, type RefObject } from 'react'

export function useSwipeNav(ref: RefObject<HTMLElement | null>, opts: { onPrev: () => void; onNext: () => void; canNext?: boolean }) {
  const cb = useRef(opts)
  useEffect(() => {
    cb.current = opts
  })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.touchAction = 'pan-y'
    let x0 = 0
    let y0 = 0
    let t0 = 0
    let dx = 0
    let id: number | null = null
    let mode: 'idle' | 'pending' | 'drag' | 'scroll' = 'idle'
    let dragged = false
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const set = (x: number, ms = 0) => {
      el.style.transition = ms ? `transform ${ms}ms cubic-bezier(0.32,0.72,0,1), opacity ${ms}ms` : 'none'
      el.style.transform = x ? `translateX(${x}px)` : ''
      el.style.opacity = x ? String(Math.max(0.35, 1 - Math.abs(x) / (el.offsetWidth * 1.4))) : ''
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || mode !== 'idle') return
      if ((e.target as HTMLElement).closest('input, select, textarea, [data-noswipe]')) return
      x0 = e.clientX
      y0 = e.clientY
      t0 = performance.now()
      dx = 0
      id = e.pointerId
      mode = 'pending'
      dragged = false
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id || mode === 'idle' || mode === 'scroll') return
      const mx = e.clientX - x0
      const my = e.clientY - y0
      if (mode === 'pending') {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
        if (Math.abs(my) > Math.abs(mx)) {
          mode = 'scroll'
          return
        }
        mode = 'drag'
        dragged = true
        try {
          el.setPointerCapture(e.pointerId)
        } catch {}
      }
      // resist where there is nothing to go to
      dx = mx < 0 && cb.current.canNext === false ? mx / 4 : mx
      set(dx)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const was = mode
      mode = 'idle'
      id = null
      if (was !== 'drag') return
      const w = el.offsetWidth
      const v = Math.abs(dx) / Math.max(1, performance.now() - t0)
      const go = Math.abs(dx) > w * 0.22 || (v > 0.45 && Math.abs(dx) > 30)
      const dir = dx < 0 ? 1 : -1
      if (!go || (dir === 1 && cb.current.canNext === false)) {
        set(0, 220)
        return
      }
      if (reduce) {
        set(0)
        if (dir === 1) cb.current.onNext()
        else cb.current.onPrev()
        return
      }
      set(-dir * w, 160)
      setTimeout(() => {
        if (dir === 1) cb.current.onNext()
        else cb.current.onPrev()
        set(dir * w * 0.6)
        requestAnimationFrame(() => requestAnimationFrame(() => set(0, 240)))
      }, 160)
    }
    const click = (e: MouseEvent) => {
      if (dragged) {
        e.preventDefault()
        e.stopPropagation()
        dragged = false
      }
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('click', click, true)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('click', click, true)
    }
  }, [ref])
}
