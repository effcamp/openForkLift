'use client'
// Pull to refresh for the installed app (standalone PWAs have no browser reload): pull down at
// the very top of a page and let go past the mark to reload everything on screen and send what
// the offline queue holds. Not inside sheets, and not when the pull starts on a sideways swipe.
import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { invalidate } from '@/lib/client/api'
import { flush } from '@/lib/client/outbox'
import { haptic } from '@/lib/client/haptics'

const MARK = 72

export function PullRefresh() {
  const [pull, setPull] = useState(0)
  const [busy, setBusy] = useState(false)
  const start = useRef<{ y: number; x: number; on: boolean } | null>(null)
  const pullRef = useRef(0)

  useEffect(() => {
    const down = (e: TouchEvent) => {
      const t = e.target as HTMLElement | null
      if (window.scrollY > 0 || e.touches.length !== 1 || t?.closest('.sheet, .scrim, input, textarea, select, [data-noswipe]')) return
      start.current = { y: e.touches[0].clientY, x: e.touches[0].clientX, on: false }
    }
    const move = (e: TouchEvent) => {
      const s = start.current
      if (!s) return
      const dy = e.touches[0].clientY - s.y
      const dx = Math.abs(e.touches[0].clientX - s.x)
      if (!s.on) {
        // decide once: clearly downward from the top, else leave the touch alone
        if (dy > 10 && dy > dx * 1.5 && window.scrollY <= 0) s.on = true
        else if (dx > 10 || dy < -4) {
          start.current = null
          return
        } else return
      }
      // resistance: the further, the slower
      const p = Math.min(MARK * 1.6, dy * 0.5)
      pullRef.current = p
      setPull(p)
    }
    const up = () => {
      const was = start.current?.on && pullRef.current >= MARK
      start.current = null
      pullRef.current = 0
      setPull(0)
      if (!was) return
      setBusy(true)
      try {
        haptic(10)
      } catch {}
      invalidate('/api/v1/')
      void flush(true)
      setTimeout(() => setBusy(false), 900)
    }
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchmove', move, { passive: true })
    window.addEventListener('touchend', up)
    window.addEventListener('touchcancel', up)
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', up)
      window.removeEventListener('touchcancel', up)
    }
  }, [])

  if (!pull && !busy) return null
  const ready = pull >= MARK
  return (
    <div className="ptr" style={{ transform: `translateY(${busy ? MARK * 0.7 : pull * 0.7}px)` }} aria-hidden="true">
      <span className={'ptr-dot' + (busy ? ' spin' : '') + (ready ? ' ready' : '')} style={{ transform: busy ? undefined : `rotate(${pull * 4}deg)` }}>
        <Icon name="arrowsCycle" />
      </span>
    </div>
  )
}
