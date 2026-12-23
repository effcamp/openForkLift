// The top of a page you came to from another one: the way back, the title, and what goes beside it.
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { leave } from '../lib/unsaved.ts'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'

export function PageHeader({
  back,
  from,
  title,
  sub,
  tour,
  children
}: {
  /** The page the arrow and Android's back go to (App.tsx and lib/edge-swipe-back.ts read `data-back`). */
  back: string
  /** What that page is called, for a screen reader. */
  from: string
  title: ReactNode
  sub?: ReactNode
  /** What the guided tour calls the arrow. */
  tour?: string
  /** Buttons at the far side. */
  children?: ReactNode
}) {
  const nav = useNavigate()
  return (
    <div className="hdr">
      <button
        type="button"
        className="iconbtn"
        data-back={back}
        data-tour={tour}
        onClick={() => leave(() => void nav(back), true)}
        aria-label={from}
      >
        <Icon name="chevronLeft" />
      </button>
      <div style={{ flex: 1, marginInlineStart: 12 }}>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children}
    </div>
  )
}

/** A page whose data did not come: why, and a way to ask again. */
export function LoadError({ error, retry }: { error: { message: string }; retry: () => void }) {
  return (
    <div className="card food-error">
      <div>{error.message}</div>
      <div style={{ height: 10 }} />
      <Button size="sm" icon="reset" onClick={retry}>
        {t('Try again')}
      </Button>
    </div>
  )
}
