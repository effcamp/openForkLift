import { useEffect, useRef, useState } from 'react'
import { scrollToTop } from '../../lib/scroll-top.ts'
import { t } from '@forklift/core/i18n'
import { Segmented } from '../../components/ui.tsx'

// The sticky index over Stats (redesign 1.4.5, P5): Overview, Body, Lifts and, when there is any,
// Effort. A tap scrolls to that part and puts it in the address (#/stats?section=lifts, so the
// part can be linked and comes back on reload); scrolling moves the highlight along. The address
// is rewritten with replaceState, not a router navigation, so the app's own scroll restore for a
// route change never fights the scroll the tap just started.
const sectionOfHash = () =>
  (/[?&]section=([a-z]+)/.exec(typeof window === 'undefined' ? '' : window.location.hash || '') || [])[1] || ''
export function StatsIndex({ sections }: { sections: { value: string; label: string }[] }) {
  const asked = sectionOfHash()
  const [cur, setCur] = useState(sections.some(x => x.value === asked) ? asked : 'overview')
  const quietUntil = useRef(0) // the scroll a tap started is not the reader's: hold the spy
  const go = (v: string, smooth = true) => {
    setCur(v)
    quietUntil.current = Date.now() + 900
    const behavior = smooth ? 'smooth' : 'auto'
    // The same way up as the back-to-top button: a glide WebKit drops is finished as a jump.
    if (v === 'overview') {
      if (smooth) scrollToTop()
      else window.scrollTo?.({ top: 0, behavior })
    } else document.getElementById('stats-' + v)?.scrollIntoView?.({ block: 'start', behavior })
    try {
      const base = (window.location.hash || '#/stats').split('?')[0]
      window.history.replaceState(window.history.state, '', base + (v === 'overview' ? '' : '?section=' + v))
    } catch {
      /* a sandboxed frame: the scroll is what matters */
    }
  }
  useEffect(() => {
    if (!asked || asked === 'overview' || !sections.some(x => x.value === asked)) return
    // Once now, and once more when the cards above have drawn their charts and grown: the first
    // jump alone landed a screen short. Not again if the reader has started scrolling by then.
    const frame = window.requestAnimationFrame(() => go(asked, false))
    let moved = false
    const mark = () => {
      moved = true
    }
    window.addEventListener('touchstart', mark, { passive: true, once: true })
    window.addEventListener('wheel', mark, { passive: true, once: true })
    const settle = window.setTimeout(() => {
      if (!moved) go(asked, false)
    }, 450)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(settle)
      window.removeEventListener('touchstart', mark)
      window.removeEventListener('wheel', mark)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let raf = 0
    const spy = () => {
      raf = 0
      if (Date.now() < quietUntil.current) return
      // A sheet pins the body (Modals.tsx): scrollY is 0 and the page as tall as the screen, which
      // read as "at the very bottom" and moved the highlight to Effort behind every sheet opened
      // from Stats (Ranges, About you). The pinned page has not moved; leave the highlight.
      if (document.body.style.position === 'fixed') return
      const bar = document.querySelector('.stats-index')
      const line = (bar ? bar.getBoundingClientRect().bottom : 0) + 24
      let on = 'overview'
      for (const x of sections) {
        const el = document.getElementById('stats-' + x.value)
        if (el && el.getBoundingClientRect().top <= line) on = x.value
      }
      // the last part may be too short to reach the line: at the very bottom it is the one read
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2)
        on = sections[sections.length - 1]!.value
      setCur(c => (c === on ? c : on))
    }
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(spy)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [sections.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <nav className="stats-index" aria-label={t('Stats')}>
      <Segmented className="stats-index-seg" value={cur} onChange={v => go(v)} options={sections} />
    </nav>
  )
}
