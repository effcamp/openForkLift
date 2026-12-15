// The Devices sheet (docs/dev/DEVICE_LINK_STATUS.md): one row per link, opened from the workout's
// link sign. The sync server is the only link.
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtAgo } from '@forklift/core/format'
import { closeThenNav } from '../lib/nav.ts'
import Icon from './Icon.tsx'
import { Button, Section, Row } from './ui.tsx'
import { actionLabel, syncNowWithToast, pairAgain, connectServer, signInAgain } from './ServerSync.tsx'
import { useDeviceLink } from './useDeviceLink.ts'

// Every state has its own glyph as well as its word: never colour alone.
/** One row of the devices list (components/useDeviceLink.ts). */
interface DeviceRow {
  id: string
  kind: 'server'
  state: string
  device?: string
  lastHeard?: number | null
  warn?: boolean
  pending?: boolean
  fix?: string | null
  action?: string
}

const STATE: Record<string, [string, () => string] | undefined> = {
  ok: ['dot', () => t('All synced')],
  wait: ['clock', () => t('Waiting to sync')],
  offline: ['linkSlash', () => t('Offline')]
}
const NAME = { server: () => t('Sync server') }
const TILE = { server: 'cloud' }
const SYNCS = { server: () => t('Workouts, plans and history') }

function detail(r: DeviceRow): string | null {
  if (r.state === 'offline') return r.lastHeard ? t('Last heard {0}', fmtAgo(r.lastHeard)) : null
  return SYNCS[r.kind]?.() || null
}

export function DevicesSheet({ close }: { close: () => void }) {
  const fixes: Record<string, (() => void) | undefined> = {
    retry: () => void syncNowWithToast(),
    pair: () => {
      close()
      pairAgain()
    },
    connect: () => {
      close()
      connectServer()
    },
    signin: () => {
      close()
      signInAgain()
    }
  }
  const { rows } = useDeviceLink() as { rows: DeviceRow[] }
  if (!rows.length)
    return (
      <>
        <h3>{t('Devices')}</h3>
        <div className="card" style={{ textAlign: 'center' }}>
          <b>{t('No devices connected')}</b>
          <Button className="dev-fix" style={{ margin: 0 }} onClick={() => closeThenNav(close, '/settings')}>
            {t('Open Settings')}
          </Button>
        </div>
      </>
    )

  return (
    <>
      <h3>{t('Devices')}</h3>
      <Section>
        {rows.map(r => {
          const [glyph, word] = STATE[r.state] ?? STATE.ok ?? ['dot', () => '']
          const down = r.state === 'offline' && r.kind === 'server'
          return (
            <div className="dev-item" key={r.id}>
              <Row icon={TILE[r.kind]} title={r.device || NAME[r.kind]()} subtitle={detail(r)}>
                <span
                  className={'dev-state' + (r.warn ? ' warn' : r.state === 'live' || r.state === 'ok' ? ' ok' : '')}
                >
                  <Icon name={glyph} />
                  {word()}
                </span>
              </Row>
              {down && r.pending && <div className="small dim dev-note">{t('Your changes wait on this phone')}</div>}
              {r.fix === 'server' && r.action && fixes[r.action] && (
                <Button className="dev-fix" onClick={() => r.action && fixes[r.action]?.()}>
                  {actionLabel({ action: r.action })}
                </Button>
              )}
            </div>
          )
        })}
      </Section>
    </>
  )
}

export function openDevicesSheet() {
  useUI.getState().openSheet((close: () => void) => <DevicesSheet close={close} />)
}
