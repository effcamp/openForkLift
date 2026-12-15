import { Component } from 'react'
import type { ReactNode } from 'react'
import type { State } from '@forklift/core/model'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'
import { reportProblem } from '../lib/report-problem.ts'

/**
 * Last line of defence: one bad render used to blank the whole app, with no way back —
 * a workout referencing an exercise the build doesn't know would white-screen and, since
 * the running workout is persisted, do it again on every reload.
 *
 * Sits inside #app so the tab bar stays usable; the shell keys this subtree on the route,
 * so switching tabs re-mounts it and clears the error by itself.
 */
export default class ErrorBoundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
  constructor(props: { children?: ReactNode }) {
    super(props)
    this.state = { failed: false }
  }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(err: unknown) {
    console.error('ForkLift render error:', err)
  }

  render() {
    if (!this.state.failed) return this.props.children
    const active = useStore.getState().S.active
    return (
      <div className="narrow">
        <div className="empty" style={{ marginTop: '18vh' }}>
          <div className="ico">
            <Icon name="info" />
          </div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{t('Something went wrong')}</div>
          {t('This screen could not be drawn. Your data is safe on this device.')}
        </div>
        <Button variant="primary" icon="reset" onClick={() => location.reload()}>
          {t('Reload ForkLift')}
        </Button>
        {useStore.getState().user && (
          <>
            <div style={{ height: 8 }} />
            <Button icon="flag" onClick={() => reportProblem(true)}>
              {t('Report a problem')}
            </Button>
          </>
        )}
        {active && (
          <>
            <div style={{ height: 8 }} />
            <Button
              variant="danger"
              icon="trash"
              onClick={() => {
                useStore.getState().update((s: State) => {
                  s.active = null
                })
                location.reload()
              }}
            >
              {t('Discard the running workout')}
            </Button>
          </>
        )}
      </div>
    )
  }
}
