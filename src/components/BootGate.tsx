'use client'
// Lifts the boot screen on pages that have nothing to wait for (sign-in, public pages). Inside the
// app, AppProvider lifts it once the account has loaded; its loading view is marked data-boot-wait.
// It never stays forever: after 15 s it goes anyway, unless the on-phone app is still unpacking and
// said so (LocalBoot), and then after two minutes at the latest.
//
// Not on window "error": WebKit fires harmless ones while the app runs (ResizeObserver loops and
// the like), and lifting the screen on those showed the bare skeleton during the on-phone app's
// first start on the iPhone.
import { useEffect } from 'react'
import { bootIsHeld, hideBoot } from '@/lib/client/boot'

export function BootGate() {
  useEffect(() => {
    if (!document.querySelector('[data-boot-wait]')) hideBoot()
    const soft = setTimeout(() => {
      if (!bootIsHeld()) hideBoot()
    }, 15000)
    const hard = setTimeout(() => hideBoot(true), 120000)
    return () => {
      clearTimeout(soft)
      clearTimeout(hard)
    }
  }, [])
  return null
}
