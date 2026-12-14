import { useEffect, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { appBase } from '../lib/api.js'
import { fmtAgo } from '../lib/format.js'
import { loadLink, onNutritionChange, link, unlink, refresh, setShown, guessUrl, cleanUrl } from '../lib/sister-nutrition.js'
import { confirmSheet } from '../sheets.jsx'
import Icon from './Icon.jsx'
import { Section, Row, Switch, Button, TextField } from './ui.jsx'

/* Sister apps (v1.4.5, gm-hooks): Settings → Integrations → Sister apps → openNutrition. Linking
   this device to a ForkLift Nutrition account, read-only (lib/sister-nutrition.js), what it may show
   where. openRunning has no app yet: its contract is
   docs/dev/SISTER_APPS.md, and runs come in through Apple Health / Health Connect meanwhile. */

export const SISTER_DOCS = 'https://github.com/effcamp/openForkLift/blob/main/apps/gym/docs/dev/SISTER_APPS.md'

/** This device's openNutrition link, kept up to date; with `range`, the days of it are fetched too. */
export function useNutritionLink(range = null) {
  const [l, setL] = useState(() => loadLink())
  useEffect(() => onNutritionChange(setL), [])
  const from = range?.from, to = range?.to
  useEffect(() => { if (loadLink()) refresh(from && to ? { from, to } : {}) }, [from, to])
  return l
}

const ERRORS = {
  url: 'That does not look like an address.',
  code: 'That code did not work. Codes expire after a few minutes, so grab a fresh one.',
  unreachable: 'ForkLift could not reach ForkLift Nutrition there. Check the address, or that this device can see it.',
  revoked: 'ForkLift Nutrition said no. The link was revoked there, so link again.',
  missing: 'That ForkLift Nutrition does not know this kind of link yet. Create a token there and paste it instead.',
  notnutrition: 'Something answered, but it was not ForkLift Nutrition.',
  busy: 'ForkLift Nutrition asked to slow down. Try again in a minute.',
  failed: 'Something went wrong. Try again.',
}
export const linkErrorText = code => t(ERRORS[code] || ERRORS.failed)

const host = url => { try { return new URL(url).host } catch { return url } }

function Head({ status }) {
  return <div className="intg-head">
    <h3 className="intg-h"><Icon name="tree" /><span translate="no">ForkLift Nutrition</span></h3>
    {status && <span className={'intg-pill ' + status}>{t(status === 'connected' ? 'Connected' : status === 'attention' ? 'Needs attention' : 'Off')}</span>}
  </div>
}

function LinkSetup({ close }) {
  const [url, setUrl] = useState(() => guessUrl(appBase() || (typeof location !== 'undefined' ? location.origin : '')))
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const go = async () => {
    setBusy(true); setErr(null)
    try {
      await link(url, code)
      useUI.getState().toast(t('Linked. Your meals now have a seat at the table.'))
      close()
    } catch (e) { setErr(linkErrorText(e?.code)) } finally { setBusy(false) }
  }
  return <>
    <Head status="off" />
    <p className="intg-lead">{t('What you ate next to what you lifted: calories, protein and protein meals in your report and month story. ForkLift only reads, it never changes a thing there.')}</p>
    <label className="intg-label" htmlFor="on-url">{t('ForkLift Nutrition address')}</label>
    <TextField id="on-url" type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false}
      placeholder="https://nutrition.example.com" value={url} onChange={e => setUrl(e.target.value)} />
    <label className="intg-label" htmlFor="on-code">{t('Code or token')}</label>
    <TextField id="on-code" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="one-time-code"
      placeholder="ABCD1234" value={code} onChange={e => setCode(e.target.value)} />
    <p className="sect-f" style={{ marginTop: 6 }}>{t('In ForkLift Nutrition: Settings, Connected apps, Link ForkLift. Type the code it shows, or paste a token with summary access. The token stays on this device.')}</p>
    {err && <div className="small" role="alert" style={{ color: 'var(--red-ink)', margin: '4px 0 10px' }}>{err}</div>}
    <Button variant="primary" disabled={busy || !cleanUrl(url) || !code.trim()} onClick={go}>{busy ? t('Checking…') : t('Link')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

function LinkManage({ l, close }) {
  const [busy, setBusy] = useState(false)
  const now = async () => {
    setBusy(true)
    const r = await refresh({ force: true })
    setBusy(false)
    useUI.getState().toast(r?.error ? linkErrorText(r.error) : t('Up to date'))
  }
  const off = () => confirmSheet({
    title: t('Unlink ForkLift Nutrition?'),
    message: t('This device forgets the link and the numbers it read. Nothing changes in ForkLift Nutrition; revoke the token there too if you like.'),
    confirmText: t('Unlink'), danger: true,
    onConfirm: async () => { await unlink(); close(); useUI.getState().toast(t('Unlinked')) },
  })
  return <>
    <Head status={l.error ? 'attention' : 'connected'} />
    <Section>
      <Row icon="link" iconTint="var(--green)" title={t('Linked to {0}', host(l.url))} subtitle={l.hint ? t('Token ending in {0}', l.hint) : null} />
      <Row icon="clock" iconTint="var(--blue)" title={t('Last read')} value={l.at ? fmtAgo(l.at) : t('Not yet')} />
      {l.error && <Row icon="warning" iconTint="var(--orange)" title={linkErrorText(l.error)}>
        <button className="btn xs tinted" onClick={now} disabled={busy}>{t('Retry')}</button>
      </Row>}
    </Section>
    <Section title={t('Show it in')} footer={t('Read on this device only. Nothing is written to ForkLift Nutrition, and nothing it sends goes into your backup or your sync.')}>
      <Row icon="note" iconTint="var(--indigo)" title={t('Performance report')} subtitle={t('Calories, protein and protein meals for the stretch you print.')}>
        <Switch aria-label={t('Performance report')} checked={l.show.report !== false} onChange={v => setShown('report', v)} />
      </Row>
      <Row icon="sparkles" iconTint="var(--pink)" title={t('Your month')} subtitle={t('A nutrition card in the month story.')}>
        <Switch aria-label={t('Your month')} checked={l.show.story !== false} onChange={v => setShown('story', v)} />
      </Row>
    </Section>
    <Button variant="tinted" icon="reset" disabled={busy} onClick={now}>{busy ? t('Checking…') : t('Read now')}</Button>
    <div className="sect-b intg-end">
      <button type="button" className="lrow tap danger" onClick={off}>
        <Icon name="trash" className="intg-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Unlink')}</span></span>
      </button>
    </div>
  </>
}

function NutritionSheet({ close }) {
  const l = useNutritionLink()
  return l ? <LinkManage l={l} close={close} /> : <LinkSetup close={close} />
}

export const nutritionSheet = () => useUI.getState().openSheet(close => <NutritionSheet close={close} />)
