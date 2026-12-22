// The full-screen viewer of a list of photos (and videos): Close, how many there are, Remove, which asks
// first, and a step to either side. A workout's (WorkoutMedia.tsx) and a food's (FoodPictures.tsx) open
// in it; what one looks like is theirs to draw. It opens as a sheet of the kind 'viewer'.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '@forklift/core/i18n'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select, textarea, video[controls], [tabindex]:not([tabindex="-1"])'

// Tab and Shift+Tab go round the viewer's own controls.
function trapTab(e: KeyboardEvent<HTMLDivElement>, box: HTMLDivElement | null): void {
  const items = Array.from(box?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
  const first = items[0],
    last = items.at(-1)
  if (!first || !last) return
  const inside = !!box?.contains(document.activeElement)
  if (e.shiftKey && (!inside || document.activeElement === first || document.activeElement === box)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
    e.preventDefault()
    first.focus()
  }
}

export function MediaViewer<M extends { hash: string }>({
  list,
  index,
  title,
  ask,
  onRemove,
  close,
  children
}: {
  list: readonly M[]
  /** the one it opens on */
  index: number
  /** what a screen reader calls it */
  title: string
  /** the question before one is removed */
  ask: string
  /** true once it is gone from the list */
  onRemove: (m: M) => boolean
  close: () => void
  children: (m: M) => ReactNode
}) {
  const [i, setI] = useState(index)
  const [asking, setAsking] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const at = Math.min(i, list.length - 1)
  const m = at >= 0 ? list[at] : null
  // The last one removed here, or what they belong to deleted on another device: nothing left to show.
  const none = !m
  useEffect(() => {
    if (none) close()
  }, [none, close])
  // Focus moves in on open (onto Close) and back to what opened it on the way out.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.querySelector('button')?.focus()
    return () => {
      if (before && typeof before.focus === 'function' && before.isConnected) before.focus()
    }
  }, [])
  if (!m) return null
  const go = (d: number) => {
    setAsking(false)
    setI((at + d + list.length) % list.length)
  }
  const remove = () => {
    setAsking(false)
    if (onRemove(m) && at >= list.length - 1) setI(Math.max(0, at - 1))
  }
  // Tab stays inside the viewer (it covers the whole screen, and the page behind is not there to
  // reach); left and right step through the list. A video's own controls keep the arrows while focused.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      trapTab(e, box.current)
      return
    }
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || list.length < 2 || asking) return
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'VIDEO' || tag === 'INPUT') return
    e.preventDefault()
    go(e.key === 'ArrowRight' ? 1 : -1)
  }
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- keys bubble up from its buttons
    <div
      className="mviewer"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a sheet, which Modals.tsx puts on top and takes away
      role="dialog"
      aria-modal="true"
      aria-label={title}
      ref={box}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="mviewer-bar">
        <button type="button" className="iconbtn" aria-label={t('Close')} onClick={close}>
          <Icon name="xmark" />
        </button>
        <span className="mviewer-count" dir="ltr">
          {at + 1} / {list.length}
        </span>
        <button type="button" className="iconbtn" aria-label={t('Remove')} onClick={() => setAsking(a => !a)}>
          <Icon name="trash" />
        </button>
      </div>
      <div className="mviewer-stage">{children(m)}</div>
      {asking && (
        <div className="mviewer-ask">
          <div className="mviewer-ask-t">{ask}</div>
          <div className="mviewer-ask-b">
            <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
              {t('Cancel')}
            </Button>
            <Button variant="danger" size="sm" onClick={remove}>
              {t('Remove')}
            </Button>
          </div>
        </div>
      )}
      {list.length > 1 && !asking && (
        <div className="mviewer-nav">
          <button type="button" className="iconbtn" aria-label={t('Previous')} onClick={() => go(-1)}>
            <Icon name="chevronLeft" />
          </button>
          <button type="button" className="iconbtn" aria-label={t('Next')} onClick={() => go(1)}>
            <Icon name="chevronRight" />
          </button>
        </div>
      )}
    </div>
  )
}
