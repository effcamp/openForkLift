// The diary's add button (issue #336): a + at the end of the screen whose ways to add open upwards,
// over a dimmed page. It starts on the meal the hour suggests; each way lets you pick another.
// Back, the × and the dimmed page close it, as any sheet (components/Modals.tsx, kind 'dial').
// In App.tsx and not in the page: a fixed element would ride along with the page's own fade-in.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { useDiaryDay } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { foodToday } from '@forklift/core/food-prefs'
import { fabShows } from '../lib/fab.ts'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { foodsCount, mealLabel } from '../lib/food-labels.ts'
import { withinPlan } from '../lib/food-plan.ts'
import { describeSheet } from './DescribeSheet.tsx'
import { startBarcode, startLabel } from './FoodScan.ts'
import { quickEntrySheet } from './QuickEntrySheet.tsx'
import Icon from './Icon.tsx'

interface Way {
  icon: string
  label: string
  /** what a screen reader says, where the label alone is too short */
  full?: string
  run: () => void
}

/** The ways to add, the first one on top, and the × where the + was. They come in from the × upwards. */
function Dial({ ways, close }: { ways: Way[]; close: () => void }) {
  return (
    <>
      {ways.map((w, i) => (
        <button
          key={w.icon}
          type="button"
          className="dial-way"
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

export default function FoodFab() {
  const nav = useNavigate()
  const { search } = useLocation()
  const today = foodToday()
  const date = withinPlan(dayFrom(new URLSearchParams(search).get('date'), today), today)
  const day = useDiaryDay(date) // the meals to log into
  const open = useUI(s => s.sheets.some(x => x.kind === 'dial'))
  // the label's menu hangs where the button is: not half over it
  const covered = useUI(s => s.sheets.some(x => x.kind === 'popover'))
  const shown = useShown()
  const button = useRef<HTMLButtonElement>(null)
  // the room it needs at the end of the page (index.css)
  useEffect(() => {
    document.body.classList.add('fab-on')
    return () => document.body.classList.remove('fab-on')
  }, [])

  const add = () => {
    const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
    const meal = mealFor(meals, null, new Date().getHours())
    const into = { date, meal, meals }
    const at = new URLSearchParams({ date, meal }).toString()
    const toast = (msg: string) => useUI.getState().toast(msg)
    const mealName = (id: string) => {
      const m = meals.find(x => x.id === id)
      return m ? mealLabel(m) : null
    }
    const go = (to: string) => void nav(to)
    const ways: Way[] = [
      { icon: 'magnifier', label: t('Search'), full: t('Search foods'), run: () => go(`/food/add?${at}`) },
      {
        icon: 'barcode',
        label: t('Barcode'),
        full: t('Scan a barcode'),
        run: () => void startBarcode(go, { date, meal })
      },
      {
        icon: 'camera',
        label: t('Label'),
        full: t('Scan a nutrition label'),
        run: () => button.current && startLabel(button.current, go, `/food/foods/new?log=1&${at}`)
      },
      {
        icon: 'bolt',
        label: t('Quick'),
        full: t('Quick entry'),
        run: () =>
          quickEntrySheet({
            ...into,
            onLogged: (_n, m) => {
              const name = mealName(m)
              toast(name ? t('Added to {0}', name) : t('Added'))
            }
          })
      },
      {
        icon: 'chat',
        label: t('Describe'),
        full: t('Describe your meal'),
        run: () =>
          describeSheet({
            ...into,
            onLogged: (n, m) => {
              const name = mealName(m)
              toast(t('Logged {0}', foodsCount(n)) + (name ? ` · ${name}` : ''))
            }
          })
      }
    ]
    useUI.getState().openSheet((close: () => void) => <Dial ways={ways} close={close} />, {
      kind: 'dial',
      label: t('Add to the diary')
    })
  }
  return (
    <button
      ref={button}
      type="button"
      id="food-fab"
      className={'fab' + ((shown && !covered) || open ? '' : ' away')}
      aria-label={t('Add to the diary')}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={add}
    >
      <Icon name="plus" />
    </button>
  )
}
