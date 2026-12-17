// A page's floating button (issue #336): a + at the end of the screen whose ways open upwards, over
// a dimmed page. Back, the × and the dimmed page close it, as any sheet (components/Modals.tsx, kind
// 'dial'). Rendered in App.tsx and not in the page: a fixed element would ride along with the page's
// own fade-in.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fabShows } from '../lib/fab.ts'
import Icon from './Icon.tsx'

export interface Way {
  icon: string
  label: string
  /** what a screen reader says, where the label alone is too short */
  full?: string
  /** the one most taps are for: in the accent colour */
  lead?: boolean
  run: () => void
}

/** The ways, the first one on top, and the × where the + was. They come in from the × upwards. */
function Dial({ ways, close }: { ways: Way[]; close: () => void }) {
  return (
    <>
      {ways.map((w, i) => (
        <button
          key={w.icon}
          type="button"
          className={'dial-way' + (w.lead ? ' lead' : '')}
          style={{ '--i': ways.length - 1 - i } as CSSProperties}
          aria-label={w.full}
          onClick={() => {
            close()
            w.run()
          }}
        >
          <Icon name={w.icon} />
          <span>{w.label}</span>
        </button>
      ))}
      <button type="button" className="fab open" aria-label={t('Close')} onClick={close}>
        <Icon name="plus" />
      </button>
    </>
  )
}

/** Whether the button shows, by how the page scrolls (lib/fab.ts). */
function useShown(): boolean {
  const [shown, setShown] = useState(true)
  const last = useRef(0)
  useEffect(() => {
    last.current = window.scrollY
    const check = () => {
      // a sheet pins the body: scrollY reads 0 then, not where the page is
      if (document.body.style.position === 'fixed') return
      const from = last.current
      const to = window.scrollY
      last.current = to
      const screen = window.innerHeight
      const end = document.documentElement.scrollHeight - screen
      setShown(was => fabShows(was, { from, to, end, screen }))
    }
    window.addEventListener('scroll', check, { passive: true })
    return () => window.removeEventListener('scroll', check)
  }, [])
  return shown
}

/** The + itself. `ways` is asked on the tap, with the button a menu can hang from; a lone way runs at once. */
export default function Fab({ label, ways }: { label: string; ways: (button: HTMLElement) => Way[] }) {
  const open = useUI(s => s.sheets.some(x => x.kind === 'dial'))
  // a menu that hangs where the button is: not half over it
  const covered = useUI(s => s.sheets.some(x => x.kind === 'popover'))
  const shown = useShown()
  // the room it needs at the end of the page (index.css)
  useEffect(() => {
    document.body.classList.add('fab-on')
    return () => document.body.classList.remove('fab-on')
  }, [])
  return (
    <button
      type="button"
      id="page-fab"
      className={'fab' + ((shown && !covered) || open ? '' : ' away')}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={e => {
        const list = ways(e.currentTarget)
        const [only, second] = list
        if (only && !second) {
          only.run()
          return
        }
        useUI.getState().openSheet((close: () => void) => <Dial ways={list} close={close} />, { kind: 'dial', label })
      }}
    >
      <Icon name="plus" />
    </button>
  )
}
