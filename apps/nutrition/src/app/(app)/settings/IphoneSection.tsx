'use client'
// Settings → iPhone app: only inside the openNutrition iPhone app (mobile/). Which server this phone
// talks to and the way to another one, and Apple Health (write only, a switch on this phone).
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { Row, Section, Switch, toast } from '@/components/ui'
import { appInfo, openServerPicker, useHasPlugin } from '@/lib/client/native'
import { checkUpdate, type UpdateState } from '@/lib/client/appUpdate'
import { SettingsLink } from './sections'
import { IS_LOCAL } from '@/lib/client/local'
import { appleHealthEnabled, disableAppleHealth, enableAppleHealth, isHealthConnect } from '@/lib/client/appleHealth'

const noSubscribe = () => () => {}

export function IphoneSection() {
  const { t } = useApp()
  const inApp = useHasPlugin('OnServer')
  const health = useHasPlugin('OnHealth')
  const updates = useHasPlugin('OnUpdate')
  const [update, setUpdate] = useState<UpdateState | null>(null)
  const [info, setInfo] = useState<{ url: string | null; version: string; build: string } | null>(null)
  const savedOn = useSyncExternalStore(noSubscribe, appleHealthEnabled, () => false)
  const [healthOn, setHealthOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (inApp) appInfo().then(setInfo, () => {})
  }, [inApp])
  useEffect(() => {
    if (updates) checkUpdate().then(setUpdate, () => {})
  }, [updates])
  if (!inApp) return null
  const on = healthOn ?? savedOn
  // Android's Health Connect or Apple Health: the same switch, its own words
  const hc = isHealthConnect()
  const hk = (k: 'health' | 'healthHint' | 'healthOn' | 'healthDenied' | 'healthUnavailable') => (hc ? (`iphone.hc.${k}` as const) : (`iphone.${k}` as const))

  async function toggleHealth(v: boolean) {
    if (!v) {
      disableAppleHealth()
      setHealthOn(false)
      return
    }
    setBusy(true)
    try {
      const r = await enableAppleHealth()
      if (r === 'on') {
        setHealthOn(true)
        toast(t(hk('healthOn')))
      } else if (r === 'install') toast(t('iphone.hc.install'))
      else toast(t(r === 'denied' ? hk('healthDenied') : hk('healthUnavailable')), true)
    } catch {
      toast(t(hk('healthUnavailable')), true)
    } finally {
      setBusy(false)
    }
  }

  const host = IS_LOCAL ? t('local.thisPhone') : info?.url ? info.url.replace(/^https?:\/\//, '') : '…'
  return (
    <Section title={t(updates ? 'update.appSection' : 'iphone.section')} footer={health ? t(hk('healthHint')) : undefined}>
      <Row icon="globe" tint="var(--blue)" title={t('iphone.server')} value={host} subtitle={info?.version ? t('iphone.version', { v: `${info.version} (${info.build})` }) : undefined} />
      <Row icon="phone" tint="var(--grey)" title={t(IS_LOCAL ? 'local.useServer' : 'iphone.changeServer')} chevron onClick={() => void openServerPicker()} />
      {updates && <SettingsLink id="updates" value={update?.available && update.latest ? <span className="text-acc-ink">{t('update.availableShort', { v: update.latest.version })}</span> : undefined} />}
      {health && (
        <div className="lrow">
          <span className="lrow-i" style={{ '--tint': 'var(--pink, #ff375f)' } as React.CSSProperties}><Icon name="heart" /></span>
          <span className="lrow-m"><span className="lrow-t">{t(hk('health'))}</span></span>
          <Switch checked={on} onChange={(v) => void toggleHealth(v)} label={t(hk('health'))} disabled={busy} />
        </div>
      )}
    </Section>
  )
}
