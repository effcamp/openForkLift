'use client'
import { useEffect } from 'react'
import { IS_LOCAL } from '@/lib/client/local'

export function RegisterSW() {
  useEffect(() => {
    // the on-phone app has its files in the app itself: nothing to cache, nothing to warm
    if (IS_LOCAL) return
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      // warm the main screens so the app opens offline on any tab (only once signed in)
      .then((reg) => {
        if (!location.pathname.startsWith('/login') && !location.pathname.startsWith('/register')) reg.active?.postMessage({ type: 'warm' })
      })
      .catch(() => {})
  }, [])
  return null
}
