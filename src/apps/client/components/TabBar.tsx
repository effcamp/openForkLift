import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import Icon from './Icon.tsx'
import { useConnectionTrouble } from './SyncBanner.tsx'
import { retapTab } from '../lib/scroll-top.ts'
import { leave } from '../lib/unsaved.ts'

// Module scope, not TabBar's render body. Declared inside it, `Tab` was a new function on every
// render, so React saw a different component type each time and threw the button away and built a
// fresh one — on a bar that is fixed on screen, and once a second for the whole of a rest. The
// state it took with it is the DOM node itself: focus, the :active tint, any in-flight transition.
function Tab({
  active,
  icon,
  label,
  onClick,
  dot,
  tour
}: {
  active: boolean
  icon: string
  label: string
  onClick: () => void
  dot?: boolean
  tour: string
}) {
  return (
    <button
      className={active ? 'on' : ''}
      onClick={onClick}
      data-tour={tour}
      aria-label={dot ? label + ', ' + t('Connection problem') : undefined}
    >
      <span className="tab-ic">
        <Icon name={icon} />
        {dot && <span className="tab-dot" aria-hidden="true" />}
      </span>
      <span>{label}</span>
    </button>
  )
}

export default function TabBar() {
  const nav = useNavigate()
  const loc = useLocation()
  const user = useStore(s => s.user)
  const isGuest = useStore(s => s.isGuest())
  // With the connection banner switched off, a sync problem shows as a dot on Home, the tab
  // Settings lives under (#369, #330).
  const trouble = useConnectionTrouble()
  if (!user && !isGuest) return null
  const cur = loc.pathname.split('/')[1] || 'home'
  // A screen without a tab of its own lights the tab it is opened from (Muscles and History from both).
  const PARENT: Record<string, string | undefined> = {
    history: 'stats',
    'structural-balance': 'stats',
    tools: 'stats',
    measurements: 'stats',
    settings: 'home',
    checkin: 'home',
    library: 'plan',
    muscles: 'plan',
    workout: 'plan',
    trainer: 'home'
  }
  const from = (loc.state as { from?: string } | null)?.from
  const parent =
    cur === 'muscles' && from === '/stats' ? 'stats' : cur === 'history' && from === '/plan' ? 'plan' : PARENT[cur]
  const on = (k: string) => cur === k || parent === k

  // Root tabs are peers, not another level to unwind with Android Back. The tab you are already
  // on takes you to the top of its page instead (lib/scroll-top.ts).
  const switchTab = (path: string) => {
    if (loc.pathname !== path || loc.search) leave(() => void nav(path, { replace: true }))
    else retapTab(path)
  }

  return (
    <nav id="tabbar">
      <Tab
        active={on('home')}
        icon="house"
        label={t('Home')}
        dot={trouble}
        onClick={() => switchTab('/home')}
        tour="tab-home"
      />
      <Tab active={on('plan')} icon="dumbbell" label={t('Lift')} onClick={() => switchTab('/plan')} tour="tab-plan" />
      <Tab active={on('food')} icon="apple" label={t('Food')} onClick={() => switchTab('/food')} tour="tab-food" />
      <Tab active={on('stats')} icon="chart" label={t('Stats')} onClick={() => switchTab('/stats')} tour="tab-stats" />
    </nav>
  )
}
