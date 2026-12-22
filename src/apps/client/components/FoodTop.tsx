// The top of the Food tab: its title, what goes beside it, and the three tabs it is made of.
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { FOOD_TABS, type FoodTab } from '../lib/food-tabs.ts'
import { leave } from '../lib/unsaved.ts'
import { Segmented } from './ui.tsx'

export default function FoodTop({ tab, sub, children }: { tab: FoodTab; sub: ReactNode; children?: ReactNode }) {
  const nav = useNavigate()
  return (
    <>
      <div className="hdr">
        <div className="food-title">
          <h1>{t('Food')}</h1>
          {sub}
        </div>
        {children && <div className="hdr-actions">{children}</div>}
      </div>
      <Segmented
        className="plan-views"
        tour="food-views"
        value={tab}
        onChange={v => leave(() => void nav(FOOD_TABS[v], { replace: true }))}
        options={[
          { value: 'diary', label: t('Diary') },
          { value: 'foods', label: t('Foods') },
          { value: 'targets', label: t('Targets') }
        ]}
      />
    </>
  )
}
