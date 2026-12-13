// Takes the boot screen (lib/bootScreen.ts) away once the first real screen can draw. Never
// mid-move: the kiwi first finishes building, and once the seeds are going round it leaves at the
// end of a turn, so the hand-over is calm. While the on-phone app unpacks its catalogue (first
// start, can take half a minute) it stays, with a line saying what is happening.
import { BOOT_BUILT_MS, BOOT_WAVE_DELAY_MS, BOOT_WAVE_MS } from '@/lib/bootScreen'

/** How long to wait so the animation ends at a resting point, given how far it is (ms since start). */
export function bootWait(t: number, reduced: boolean): number {
  if (reduced || !Number.isFinite(t)) return 0
  if (t < BOOT_BUILT_MS) return BOOT_BUILT_MS - t
  if (t < BOOT_WAVE_DELAY_MS) return 0
  // the float is at rest at the start of each turn: wait for it when it is near, never long, since
  // every millisecond here is a millisecond before the app (the fade covers the rest)
  const left = BOOT_WAVE_MS - ((t - BOOT_WAVE_DELAY_MS) % BOOT_WAVE_MS)
  return left <= 600 ? left % BOOT_WAVE_MS : 0
}

const el = () => (typeof document === 'undefined' ? null : document.getElementById('boot'))

export function hideBoot(now = false): void {
  const b = el()
  if (!b || b.dataset.leaving) return
  b.dataset.leaving = '1'
  let wait = 0
  if (!now) {
    try {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion')
      const t = Number(document.timeline?.currentTime)
      wait = bootWait(t, reduced)
    } catch {
      wait = 0
    }
  }
  setTimeout(() => {
    b.classList.add('out')
    setTimeout(() => b.remove(), 260)
  }, wait)
}

/** Keep the boot screen up past the usual time limit (the on-phone app's first start). */
export function holdBoot(text: string): void {
  const b = el()
  if (!b || b.dataset.leaving) return
  b.dataset.hold = '1'
  const p = document.getElementById('boot-text')
  if (p) p.textContent = text
}

export function bootIsHeld(): boolean {
  return !!el()?.dataset.hold
}
