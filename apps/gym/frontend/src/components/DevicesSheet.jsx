// The Devices sheet (docs/dev/DEVICE_LINK_STATUS.md): one row per link, opened from the workout's
// link sign. The sync server is the only link.
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtAgo } from '../lib/format.js'
import { closeThenNav } from '../lib/nav.js'
import Icon from './Icon.jsx'
import { Button, Section, Row } from './ui.jsx'
import { actionLabel, syncNowWithToast, pairAgain, connectServer, signInAgain } from './ServerSync.jsx'
import { useDeviceLink } from './useDeviceLink.js'

// Every state has its own glyph as well as its word: never colour alone.
const STATE = {
  ok: ['dot', () => t('All synced')], wait: ['clock', () => t('Waiting to sync')],
  offline: ['linkSlash', () => t('Offline')],
}
const NAME = { server: () => t('Sync server') }
const TILE = { server: 'cloud' }
const SYNCS = { server: () => t('Workouts, plans and history') }

function detail(r) {
  if (r.state === 'offline') return r.lastHeard ? t('Last heard {0}', fmtAgo(r.lastHeard)) : null
  return SYNCS[r.kind]?.() || null
}

export function DevicesSheet({ close }) {
  const fixes = { retry: syncNowWithToast, pair: () => { close(); pairAgain() }, connect: () => { close(); connectServer() }, signin: () => { close(); signInAgain() } }
  const { rows } = useDeviceLink()
  if (!rows.length) return <>
    <h3>{t('Devices')}</h3>
    <div className="card" style={{ textAlign: 'center' }}>
      <b>{t('No devices connected')}</b>
      <div className="muted small" style={{ margin: '4px 0 12px' }}>{t('Connect a server in Settings')}</div>
      <Button className="dev-fix" style={{ margin: 0 }} onClick={() => closeThenNav(close, '/settings')}>{t('Open Settings')}</Button>
    </div>
  </>

  return <>
    <h3>{t('Devices')}</h3>
    <Section>
      {rows.map(r => {
        const [glyph, word] = STATE[r.state]
        const down = r.state === 'offline' && r.kind === 'server'
        return <div className="dev-item" key={r.id}>
          <Row icon={TILE[r.kind]} title={r.device || NAME[r.kind]()} subtitle={detail(r)}>
            <span className={'dev-state' + (r.warn ? ' warn' : r.state === 'live' || r.state === 'ok' ? ' ok' : '')}><Icon name={glyph} />{word()}</span>
          </Row>
          {down && r.pending && <div className="small dim dev-note">{t('Your changes wait on this phone')}</div>}
          {r.fix === 'server' && fixes[r.action] && <Button className="dev-fix" onClick={() => fixes[r.action]()}>{actionLabel({ action: r.action })}</Button>}
        </div>
      })}
    </Section>
  </>
}

export function openDevicesSheet() {
  useUI.getState().openSheet(close => <DevicesSheet close={close} />)
}
