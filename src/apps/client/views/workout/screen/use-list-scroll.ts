// Where the workout's list stands on the screen: it opens at the exercise you are on, brings the next one up
// when the marker moves on by itself, and says which one you are looking at.
import { isOpen } from '@forklift/core/cut-sets'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { afterScrollRestore } from '../../../components/Modals.tsx'
import type { Active, LiveEntry } from '../types.ts'
import type { Flow } from './flow.ts'
import type { Session } from './session.ts'

type El = HTMLElement | null | undefined
/** The list and the header pinned over it. */
interface Dom {
  list: RefObject<HTMLDivElement | null>
  header: RefObject<HTMLDivElement | null>
}

interface RowRefs {
  bindEx: (entry: LiveEntry, el: HTMLElement | null) => void
  bindSet: (entry: LiveEntry, setIdx: number, el: HTMLElement | null) => void
  ex: RefObject<Map<LiveEntry, HTMLElement>>
  sets: RefObject<Map<LiveEntry, Map<number, HTMLElement>>>
}

export interface ListScroll extends Dom, Pick<RowRefs, 'bindEx' | 'bindSet'> {
  /** The exercise in view, and a word to say another is about to be. */
  visible: number
  setVisible: (idx: number) => void
  /** Brings a unit to the top of the screen, in the next frame. */
  showUnit: (selector: string, glide?: boolean) => void
}

const lessMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const nextFrame = (fn: () => void): number =>
  window.requestAnimationFrame ? window.requestAnimationFrame(fn) : window.setTimeout(fn, 0)
const cancelFrame = (frame: number) =>
  window.cancelAnimationFrame ? window.cancelAnimationFrame(frame) : window.clearTimeout(frame)
// The header grows when the name wraps and by the chip row, so the unit's scroll margin (index.css) is fed
// its height as it is right now.
const clearHeader = (dom: Dom) => {
  const h = dom.header.current?.offsetHeight
  if (h) dom.list.current?.style.setProperty('--whdr-h', h + 'px')
}

// Brings a list unit to the top of the screen, under the pinned header. A jump the eye should follow glides,
// unless the system asks for less motion.
function scrollToUnit(dom: Dom, el: El, glide?: boolean) {
  if (!el || typeof el.scrollIntoView !== 'function') return
  clearHeader(dom)
  // scrollIntoView aims at where a sliding unit is drawn, not where it will stand: end the slide.
  for (const a of el.getAnimations?.() ?? []) a.finish()
  el.scrollIntoView(glide && !lessMotion() ? { block: 'start', behavior: 'smooth' } : { block: 'start' })
}

// Superset flow: center the actionable row when completing a set moves to the partner or
// back to the first exercise of the next round. Entry-bound maps keep repeated exercise IDs
// distinct, while each rendered set index identifies the existing row within that entry.
function useRowRefs(entries: LiveEntry[]): RowRefs {
  const exRefs = useRef(new Map<LiveEntry, HTMLElement>())
  const setRefs = useRef(new Map<LiveEntry, Map<number, HTMLElement>>())
  const bindEx = (entry: LiveEntry, el: HTMLElement | null) => {
    if (el) exRefs.current.set(entry, el)
    else {
      exRefs.current.delete(entry)
      setRefs.current.delete(entry)
    }
  }
  const bindSet = (entry: LiveEntry, setIdx: number, el: HTMLElement | null) => {
    let refs = setRefs.current.get(entry)
    if (el) {
      if (!refs) {
        refs = new Map()
        setRefs.current.set(entry, refs)
      }
      refs.set(setIdx, el)
    } else if (refs) {
      refs.delete(setIdx)
      if (!refs.size) setRefs.current.delete(entry)
    }
  }
  useEffect(() => {
    const liveEntries = new Set(entries)
    for (const entry of exRefs.current.keys()) {
      if (!liveEntries.has(entry)) exRefs.current.delete(entry)
    }
    for (const entry of setRefs.current.keys()) {
      if (!liveEntries.has(entry)) setRefs.current.delete(entry)
    }
  })
  return { bindEx, bindSet, ex: exRefs, sets: setRefs }
}

// The next member of the superset you are in, once the marker moved to it.
function useMemberScroll({ A, cur, unit }: Session, flow: Flow, dom: Dom, refs: RowRefs) {
  // What this render shows, for a scroll that may run after it (below): the store clones the
  // whole state on every write and the ref maps above are keyed by entry object, so an entry
  // kept from an earlier render can be a key nothing is under any more.
  const shown = useRef<{ entries: Active['entries']; cur: number } | null>(null)
  shown.current = { entries: A.entries, cur }
  useEffect(() => {
    // Judged by index alone. A unit moved up or down carries the marker's index with it, and
    // a move (moves.ts) records the new index here itself before this runs, so that reads as no move;
    // a superset of two rows of the same exercise still reads the tick from one to the other as
    // a move.
    const was = flow.current.lastCur
    flow.current.lastCur = cur
    const moved = was != null && was !== cur
    if (unit.length < 2) return
    // A superset is one unit, so moving the marker from one member to the next does not change
    // which `.wl-unit` is current: the list's own scroll (to `.wl-unit.cur`) stands still, and the
    // partner's row stays below the fold. So the next member is brought into view here, but only
    // when the marker moved WITHIN this superset (member → member). A move that leaves the unit
    // (the next unit after a round, useRevealNext) is the list's own job, and mount and pairing are
    // not moves at all, where the list leaves "current" put.
    if (!moved || !unit.includes(was)) return
    // Rating the set (RIR or RPE, one picker) closes the sheet and ticks the set in one tap, and
    // the sheet's un-pin puts the page back where it stood, now and once more a frame later
    // (components/Modals.tsx). A scroll asked for in this same commit was undone a few ms later,
    // every time, and the partner's row stayed below the fold. With no sheet closing in the last
    // third of a second, afterScrollRestore runs this at once, as the tick always did.
    return afterScrollRestore(() => {
      const { entries, cur: at } = shown.current!
      const entry = entries[at]
      // The list has the whole session stacked under a pinned header, so it brings the next
      // member's exercise block (its name first) up under the header, not the set field: you want
      // to see which exercise you are on, then the row. The row is the fallback.
      const firstIncomplete = entry?.sets.findIndex((_, i) => isOpen(entry, i)) ?? -1
      const setIdx = firstIncomplete >= 0 ? firstIncomplete : (entry?.sets.length ?? 0) - 1
      const row = setIdx >= 0 && refs.sets.current.get(entry!)?.get(setIdx)
      const block = refs.ex.current.get(entry!)
      const el = block || row
      if (!el || typeof el.scrollIntoView !== 'function') return
      // The header is pinned over the page: land the block below it (block:'start', fed the
      // header's current height like scrollToUnit) rather than behind it.
      clearHeader(dom)
      el.scrollIntoView(lessMotion() ? { block: 'start' } : { block: 'start', behavior: 'smooth' })
    })
  }, [cur, unit.length > 1, A.entries.length])
}

// The exercise in view, for the chips in the header: the marker's, until you scroll.
function useVisibleExercise(id: string | undefined, cur: number, dom: Dom) {
  const [visible, setVisible] = useState(cur)
  useEffect(() => {
    setVisible(cur)
  }, [cur, id])
  useEffect(() => {
    let frame: number | undefined
    const measure = () => {
      frame = undefined
      const line = (dom.header.current?.getBoundingClientRect().bottom || 0) + 24
      const rows = [...(dom.list.current?.querySelectorAll('.wl-unit') || [])]
        .map(el => ({ index: Number((el as HTMLElement).dataset.exidx), rect: el.getBoundingClientRect() }))
        .filter(({ rect }) => rect.height > 0 && rect.bottom > line && rect.top < window.innerHeight)
      if (rows.length) setVisible(rows[0]!.index)
    }
    const onScroll = (event: Event) => {
      // Revealing a chip scrolls the header horizontally, not the exercise list.
      if (event.target instanceof Node && dom.header.current?.contains(event.target)) return
      frame ??= window.requestAnimationFrame(measure)
    }
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [id])
  return [visible, setVisible] as const
}

// After the finished exercise folded away (after-tick.ts): the new current one is the next thing
// to do, so if it now sits under the header or low on the screen with little more than its title
// showing, it glides up under the header. Where it is already in reach the page stays put. Run
// after a closing sheet has put the page back (the effort picker ticks the set as it closes).
function useRevealNext({ cur, unitKeys, units }: Session, flow: Flow, dom: Dom) {
  // The unit too: an exercise that leaves for a superset may hand the marker's index to the next one.
  const unitKey = unitKeys[units.findIndex(u => u.includes(cur))]
  useEffect(() => {
    if (!flow.current.reveal) return
    flow.current.reveal = false
    return afterScrollRestore(() => {
      const list = dom.list.current
      const el = list?.querySelector<HTMLElement>('.wl-unit.cur')
      if (!list || !el || typeof el.getBoundingClientRect !== 'function') return
      // Still sliding up to its place (use-list-reorder's FLIP): its rect is where it started, so
      // where it is going to stand comes from the layout.
      const top = el.getAnimations?.().length
        ? list.getBoundingClientRect().top + el.offsetTop - list.offsetTop
        : el.getBoundingClientRect().top
      const under = dom.header.current?.getBoundingClientRect?.().bottom || 0
      const screen = window.innerHeight || 0
      if (!screen || (top >= under && top <= screen * 0.55)) return
      scrollToUnit(dom, el, true)
    })
  }, [cur, unitKey])
}

export function useListScroll(session: Session, flow: Flow): ListScroll {
  const { A, cur } = session
  const list = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLDivElement>(null)
  const dom: Dom = { list, header }
  const refs = useRowRefs(A.entries)
  const showUnit = (selector: string, glide?: boolean) =>
    nextFrame(() => scrollToUnit(dom, list.current?.querySelector<HTMLElement>(selector), glide))
  useMemberScroll(session, flow, dom, refs)
  const [visible, setVisible] = useVisibleExercise(A.id, cur, dom)
  // The list opens at the exercise you are on, not at the top of the session (issue #224): you
  // switch to it mid-workout to look at what comes before and after. Only on the way in — once
  // the list is open, "current" moves because you tick rows in it, and a list that scrolls
  // itself under your thumb is worse than one that stays put.
  //
  // The scroll waits for the next frame rather than running in the effect itself. App.tsx
  // restores the route's remembered position in a frame it asked for during the same commit
  // (a back navigation), and a sheet closing (⋯ → Layout → List) puts the page back
  // where it was before the sheet opened, in an effect cleanup that runs before this one —
  // both would win over a scroll made right here. A frame asked for now runs after theirs.
  useEffect(() => {
    const frame = showUnit('.wl-unit.cur')
    return () => cancelFrame(frame)
  }, [])
  useRevealNext(session, flow, dom)
  return { ...dom, visible, setVisible, showUnit, bindEx: refs.bindEx, bindSet: refs.bindSet }
}
