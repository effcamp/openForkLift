'use client'
// One page per route, with openGym's page motion and a real page under the edge swipe back.
//
// Each route renders in its own `.page` (keyed on the pathname). When one leaves, a copy of it is
// kept (lib/client/pageStack.ts), so:
//  - a push slides the new page in from the side over the old one, which drifts left in the shade;
//  - a back (the button, Android's back, the edge swipe) shows the page it returns to at once,
//    where it was scrolled to, and slides the old one off; the copy covers the screen until the
//    real page has rendered and is scrolled to the same spot, then it goes without a seam;
//  - the edge swipe (lib/client/edgeSwipeBack.ts) has that copy underneath while the finger moves.
// Copies are inert and hidden from assistive tech; only the real page is ever interactive.
import { usePathname } from 'next/navigation'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { backPath, historyTracker, pageMotion, snaps, type NavKind } from '@/lib/client/pageStack'
import { installEdgeSwipeBack, SETTLE_MS } from '@/lib/client/edgeSwipeBack'
import { haptic } from '@/lib/client/haptics'

const PUSH_MS = 380
const POP_MS = 340
const COVER_MAX_MS = 3000

let host: HTMLElement | null = null
let shownPath: string | null = null
let cover: { el: HTMLElement; path: string; since: number } | null = null
let pending: { path: string; y: number; animate: boolean } | null = null

const reduced = () => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}
const frame = (f: () => void) => window.requestAnimationFrame(f)

/** A fixed, inert copy of a kept page, scrolled to `y`. */
function layer(path: string, cls: string, node?: HTMLElement, y = 0): HTMLElement | null {
  const snap = node ? null : snaps.get(path)
  const src = node ?? snap?.node
  if (!host || !src) return null
  const el = document.createElement('div')
  el.className = 'page-layer ' + cls
  el.setAttribute('aria-hidden', 'true')
  el.setAttribute('inert', '')
  el.dataset.path = path
  const copy = src.cloneNode(true) as HTMLElement
  const inner = copy.querySelector<HTMLElement>(':scope > .page-in')
  const top = node ? y : (snap?.y ?? 0)
  if (inner && top) inner.style.transform = `translateY(${-top}px)`
  el.appendChild(copy)
  host.appendChild(el)
  return el
}

/** A copy of what is on screen now, as it is: for the page that slides off during a pop. */
function freeze(page: HTMLElement): HTMLElement {
  const copy = page.cloneNode(true) as HTMLElement
  copy.className = 'page'
  copy.removeAttribute('style')
  return copy
}

function dropCover() {
  const c = cover
  cover = null
  if (!c) return
  // never cut a pop's slide short: the copy goes once it has arrived
  const left = POP_MS - (performance.now() - c.since)
  if (left > 0 && c.el.classList.contains('slide-in')) window.setTimeout(() => c.el.remove(), left)
  else c.el.remove()
}

/** The real page is there: scroll it to where it was left, then take the cover away. */
function restore(y: number) {
  const t = historyTracker()
  let n = 0
  const go = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight
    // a page still loading may be shorter than where it was left; give it a few frames
    if (max + 2 < y && n++ < 40) return frame(go)
    window.scrollTo(0, Math.min(y, Math.max(0, max)))
    if (t) t.setScroll(t.idx(), window.scrollY)
    pending = null
    dropCover()
  }
  go()
}

/** A slow back (the page is not rendered yet): show the page it returns to at once, from its copy. */
function showCover(to: string, y: number, animate: boolean) {
  if (cover && cover.path === to) return
  dropCover()
  const el = layer(to, 'cover')
  if (!el) return
  const inner = el.querySelector<HTMLElement>(':scope > .page > .page-in')
  if (inner) inner.style.transform = y ? `translateY(${-y}px)` : ''
  cover = { el, path: to, since: performance.now() }
  window.setTimeout(() => {
    if (cover?.el === el) {
      pending = null
      dropCover()
    }
  }, COVER_MAX_MS)
  const page = document.querySelector<HTMLElement>('.app-stack > .page')
  if (!animate || !page) return
  el.classList.add('slide-in')
  const leaving = layer(shownPath ?? '', 'leaving', freeze(page), window.scrollY)
  if (leaving) window.setTimeout(() => leaving.remove(), POP_MS + 20)
}

function arrive(el: HTMLElement, path: string, from: string | null, kind: NavKind) {
  if (pending && pending.path === path) {
    // a back: to where it was left. Under a cover nothing moves; else the old page (its copy,
    // kept a moment ago) slides off and this one comes in from the left.
    const { y, animate } = pending
    const covered = !!cover
    restore(y)
    if (covered || !animate || !from) return
    el.classList.add('vpop')
    const leaving = layer(from, 'leaving')
    window.setTimeout(() => {
      el.classList.remove('vpop')
      leaving?.remove()
    }, POP_MS + 20)
    return
  }
  if (cover) dropCover()
  const motion = reduced() ? 'fade' : pageMotion(from, path, kind)
  if (motion === 'push' && from) {
    el.classList.add('vpush')
    const under = layer(from, 'under drift')
    window.setTimeout(() => {
      el.classList.remove('vpush')
      under?.remove()
    }, PUSH_MS + 20)
    return
  }
  el.classList.add(motion === 'pop' ? 'vpop' : 'vfade')
}

function PageFrame({ path, children }: { path: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const t = historyTracker()
    t?.sync()
    const last = t?.last()
    const kind: NavKind = last && last.path === path ? last.kind : 'load'
    const from = shownPath
    shownPath = path
    arrive(el, path, from, kind)
    return () => {
      // leaving: keep a copy, as it looks now, for a back to it
      const copy = el.cloneNode(true) as HTMLElement
      copy.className = 'page'
      copy.removeAttribute('style')
      snaps.set({ path, node: copy, y: window.scrollY })
    }
  }, [path])
  return (
    <div ref={ref} className="page" data-path={path}>
      <div className="page-in">{children}</div>
    </div>
  )
}

export function PageStack({ children }: { children: ReactNode }) {
  const path = usePathname()
  const layers = useRef<HTMLDivElement>(null)
  useEffect(() => {
    host = layers.current
    const t = historyTracker()
    if (!t) return
    const onScroll = () => {
      // a sheet pins the body; and while a back is landing the old page's clamp is no position
      if (pending || document.body.style.overflow === 'hidden') return
      t.setScroll(t.idx(), window.scrollY)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    const offPop = t.onPop(({ path: to, idx, prev }) => {
      if (to === shownPath) return // only the query changed (a day on Today): same page
      if (pending?.path === to) return // the edge swipe landing: its copy covers already
      const y = t.scrollAt(idx) ?? snaps.get(to)?.y ?? 0
      // the slide is for going back; Forward only gets the cover
      const animate = idx < prev && !reduced() && !t.uaTransition() && pageMotion(shownPath, to, 'pop') === 'pop'
      pending = { path: to, y, animate }
      // Next often has the page ready in this same task; only if it is still on its way does the copy
      // stand in for it
      frame(() => {
        if (pending?.path === to && shownPath !== to) showCover(to, y, animate)
      })
    })
    const offSwipe = installEdgeSwipeBack(window, {
      backPath,
      preview: (p) => layer(p, 'under'),
      drop: (el) => el.remove(),
      land: (el, p) => {
        if (!p) return
        const y = snaps.get(p)?.y ?? 0
        pending = { path: p, y, animate: false }
        if (el) {
          el.classList.remove('under')
          el.classList.add('cover')
          el.style.transform = ''
          el.style.transition = ''
          dropCover()
          cover = { el, path: p, since: performance.now() - SETTLE_MS }
          window.setTimeout(() => {
            if (cover?.el === el) {
              pending = null
              dropCover()
            }
          }, COVER_MAX_MS)
        }
      },
      haptic,
    })
    return () => {
      window.removeEventListener('scroll', onScroll)
      offPop()
      offSwipe()
      host = null
    }
  }, [])
  return (
    <>
      <main className="app app-stack">
        <PageFrame key={path} path={path}>
          {children}
        </PageFrame>
      </main>
      <div ref={layers} className="page-layers" />
    </>
  )
}
