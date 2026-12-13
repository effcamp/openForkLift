'use client'
// Settings → Updates: only in the Android app. Which build is installed, whether the project site
// has a newer one, and the button that downloads and installs it over this one.
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { Row, Section } from '@/components/ui'
import { canUpdateInApp, checkUpdate, installUpdate, megabytes, updateErrorCode, type UpdateErrorCode, type UpdateState } from '@/lib/client/appUpdate'
import { useHasPlugin } from '@/lib/client/native'
import type { MessageKey } from '@/i18n'

const errorKey = (c: UpdateErrorCode) => `update.err.${c}` as MessageKey

export function UpdatesPage() {
  const { t } = useApp()
  const inApp = useHasPlugin('OnUpdate')
  const [state, setState] = useState<UpdateState | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<UpdateErrorCode | null>(null)
  const [percent, setPercent] = useState<number | null>(null)
  const [handedOver, setHandedOver] = useState(false)

  const check = useCallback(async (fresh: boolean) => {
    setChecking(true)
    setError(null)
    try {
      setState(await checkUpdate(fresh))
    } catch (e) {
      setError(updateErrorCode(e))
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    // a fresh look every time this page opens: it is the page people open to find out
    if (canUpdateInApp()) queueMicrotask(() => void check(true))
  }, [check])

  async function install() {
    setError(null)
    setHandedOver(false)
    setPercent(0)
    try {
      await installUpdate(setPercent)
      setHandedOver(true)
    } catch (e) {
      setError(updateErrorCode(e))
    } finally {
      setPercent(null)
    }
  }

  if (!inApp) {
    return (
      <Section footer={t('update.webHint')}>
        <Row icon="info" tint="var(--grey)" title={t('update.webTitle')} />
      </Section>
    )
  }
  const latest = state?.latest
  const busy = percent !== null
  return (
    <>
      <Section footer={t('update.keepsData')}>
        <Row icon="phone" tint="var(--grey)" title={t('update.installed')} value={state ? `${state.version} (${state.build})` : '…'} />
        {latest && <Row icon="download" tint="var(--blue)" title={t('update.latest')} value={`${latest.version} (${latest.build})`} subtitle={state?.available ? megabytes(latest.size) || undefined : undefined} />}
      </Section>

      {state?.available && latest?.notes && (
        <Section title={t('update.whatsNew')}>
          <p className="p-4 small whitespace-pre-line">{latest.notes}</p>
        </Section>
      )}

      {error && (
        <div className="banner bad" role="alert">
          <Icon name="warning" />
          <span>{t(errorKey(error))}</span>
        </div>
      )}
      {handedOver && !error && (
        <div className="banner" role="status">
          <Icon name="info" />
          <span>{t('update.handedOver')}</span>
        </div>
      )}
      {state?.tooOld && (
        <div className="banner" role="status">
          <Icon name="info" />
          <span>{t('update.tooOld')}</span>
        </div>
      )}

      {state?.available ? (
        <button className="btn primary" disabled={busy} onClick={() => void install()} aria-live="polite">
          <Icon name="download" /> {busy ? (percent! >= 0 ? t('update.downloading', { p: percent! }) : t('update.downloadingPlain')) : t('update.install', { v: latest?.version ?? '' })}
        </button>
      ) : (
        state && !state.tooOld && !error && <p className="text-center muted my-4" role="status"><Icon name="checkCircle" /> {t('update.upToDate')}</p>
      )}
      {busy && percent! >= 0 && (
        <div className="h-1.5 rounded-full bg-[var(--fill)] overflow-hidden mt-3" aria-hidden="true">
          <div className="h-full bg-[var(--acc)]" style={{ width: `${percent}%`, transition: 'width .2s linear' }} />
        </div>
      )}
      <button className="btn tinted" style={{ marginTop: 10 }} disabled={checking || busy} onClick={() => void check(true)}>
        {checking ? t('update.checking') : t('update.checkNow')}
      </button>
    </>
  )
}
