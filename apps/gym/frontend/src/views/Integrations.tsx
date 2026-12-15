import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate, type NavigateFunction } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.ts'
import { t } from '../lib/i18n.ts'
import { DEMO } from '../lib/demo.ts'
import { MOBILE } from '../lib/mobile.ts'
import { fmtAgo } from '../lib/format.ts'
import { platformNow } from '../lib/platform-now.ts'
import { healthStatus, loadHealth, onHealthChange, disableHealth, disableRead } from '../lib/health-sync.js'
import {
  directory,
  cardState,
  CARD,
  PILL,
  WORKS_WITH,
  type Card as IntegrationCard,
  type CardState,
  type HealthLink,
  type Pill as PillStatus
} from '../lib/integrations.ts'
import { menuSheet } from '../sheets.jsx'
import { csvExportSheet } from '../components/CsvExportSheet.tsx'
import Icon from '../components/Icon.tsx'
import { Section, Row, Button } from '../components/ui.tsx'
import { isOn } from '../lib/modules.ts'
import { tokensOn } from '../lib/api-tokens.ts'

/* Settings → Integrations (v1.4.4): one directory of what openGym can talk to, grouped, each card
   with what it is, whether it is on, and the one thing to do next. The cards are thin on purpose:
   Apple Health and Health Connect keep their switches on their own page, the imports and the CSV
   export open the sheets Data & backup has always opened. lib/integrations.ts decides which card
   shows where; this file only draws them. Webhooks, Strava and the calendar feed were removed
   (security cleanup): nothing here asks the server to call out on its own. */

export const MCP_DOCS = 'https://github.com/effcamp/openForkLift/blob/main/apps/gym/mcp/README.md'

/** A card as the directory lists it: the card and its state here. */
type ShownCard = IntegrationCard & { state: CardState }
type Platform = 'ios' | 'android' | null
/** The phone's health link, and which platform answered. */
type Health = HealthLink & { at?: number | null; platform?: Platform }
type Toast = (text: string) => void

const sheet = (render: (close: () => void) => ReactNode) => useUI.getState().openSheet(render)
const nameOf = (card: IntegrationCard) => (card.translate ? t(card.name) : card.name)
const ACTION: Record<string, string> = {
  connect: 'Connect',
  manage: 'Manage',
  import: 'Import',
  export: 'Export',
  open: 'Open'
}

function useHealth() {
  const [h, setH] = useState<Health | null>(null)
  useEffect(() => {
    if (!MOBILE) return
    let gone = false
    Promise.all([
      healthStatus() as Promise<{ status?: string; platform?: Platform } | null>,
      loadHealth() as Promise<Health>
    ])
      .then(([s, f]) => {
        if (!gone) setH({ ...f, status: s?.status, platform: s?.platform })
      })
      .catch(() => {})
    const off = onHealthChange((f: Health) => {
      if (!gone) setH(prev => ({ ...(prev || {}), ...f }))
    })
    return () => {
      gone = true
      off()
    }
  }, [])
  return h
}

function Pill({ status }: { status?: PillStatus | null }) {
  if (!status) return null
  return <span className={'intg-pill ' + status}>{t(PILL[status])}</span>
}

/* A sheet's header: the glyph and the name, with the state beside it on the same line rather than
   on a line of its own (Integrations pass, I4). The pill stays out of the h3, so a screen reader
   hears the heading as the name. */
function SheetHead({ icon, title, status }: { icon: string; title: string; status?: PillStatus | null }) {
  return (
    <div className="intg-head">
      <h3 className="intg-h">
        <Icon name={icon} />
        <span>{title}</span>
      </h3>
      <Pill status={status} />
    </div>
  )
}

/* The destructive action: last, in a group of its own, a red row (P4, P6). It still asks. */
function DangerRow({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <div className="sect-b intg-end">
      <button type="button" className="lrow tap danger" onClick={onClick} disabled={disabled}>
        <Icon name="trash" className="intg-act-i" />
        <span className="lrow-m">
          <span className="lrow-t">{label}</span>
        </span>
      </button>
    </div>
  )
}

function Card({ card, onOpen, onAction }: { card: ShownCard; onOpen: () => void; onAction: () => void }) {
  const { status, action } = card.state
  const name = nameOf(card)
  return (
    <div className="lrow intg-card" data-card={card.id}>
      <button className="intg-open" onClick={onOpen} aria-label={status ? name + ', ' + t(PILL[status]) : name}>
        <span className="lrow-i" style={{ '--tint': card.tint } as CSSProperties}>
          <Icon name={card.icon} />
        </span>
        <span className="lrow-m">
          <span className="lrow-t">{name}</span>
          <span className="lrow-s">{t(card.desc)}</span>
          <Pill status={status} />
        </span>
      </button>
      {action && (
        <button
          className={'btn xs intg-act' + (action === 'connect' ? ' tinted' : ' plain')}
          onClick={onAction}
          aria-label={t(ACTION[action] ?? action) + ': ' + name}
        >
          {t(ACTION[action] ?? action)}
        </button>
      )}
    </div>
  )
}

export default function IntegrationsPage({ android = false, ios = false }: { android?: boolean; ios?: boolean }) {
  const nav = useNavigate()
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const toast = useUI(s => s.toast)
  const health = useHealth()
  const platform: Platform = MOBILE ? (ios ? 'ios' : android ? 'android' : health?.platform || platformNow()) : null
  const S = useStore(s => s.S)
  const tokens = tokensOn(config, user, DEMO) && isOn(S, 'integrations')
  const ctx = {
    tokens,
    mobile: MOBILE,
    platform,
    user,
    demo: DEMO,
    admin: !!user?.admin,
    health,
    mod: (id: string) => isOn(S, id)
  }
  const dir = directory(ctx)

  const act = (card: ShownCard) => {
    const { status } = card.state
    switch (card.id) {
      case 'apple-health':
      case 'health-connect':
        if (status === 'device')
          return infoSheet(
            card,
            t('This one lives in the ForkLift phone app: Apple Health on iPhone, Health Connect on Android.')
          )
        return nav('/settings/' + card.id)
      case 'csv':
        return csvExportSheet()
      case 'mcp':
        if (status === 'server')
          return infoSheet(
            card,
            t('The MCP server runs next to your own ForkLift server and reads your data there.'),
            MCP_DOCS
          )
        // A server with scoped tokens: the token page, where the address and the keys are.
        if (tokens) return nav('/settings/api-tokens')
        return window.open(MCP_DOCS, '_blank', 'noopener')
      default:
    }
  }
  const open = (card: ShownCard) => {
    // The health stores have more to say than a card holds.
    if (card.state.status === 'device' || card.state.status === 'server') return act(card)
    if (card.id === 'apple-health' || card.id === 'health-connect') {
      return detailSheet(card, {
        act: () => act(card),
        health,
        onDisconnect: healthOn(health) ? () => disconnectHealth(card, toast) : null,
        retry: () => nav('/settings/' + card.id)
      })
    }
    detailSheet(card, { act: () => act(card) })
  }

  return (
    <>
      <p className="sect-f intg-intro">
        {t('Only what you switch on talks to anything. The rest stays out of your way.')}
      </p>
      {dir.map(cat => (
        <div key={cat.id}>
          <Section title={t(cat.title)}>
            {cat.cards.map(card => (
              <Card key={card.id} card={card} onOpen={() => void open(card)} onAction={() => void act(card)} />
            ))}
          </Section>
          {cat.id === 'health' && <WorksWith platform={platform} nav={nav} />}
        </div>
      ))}
      {tokens && (
        <Section footer={t('For AI assistants over MCP, planners and scripts. Each sees only what you tick.')}>
          <Row
            icon="key"
            iconTint="var(--purple)"
            title={t('API tokens')}
            accessory="chevron"
            onClick={() => nav('/settings/api-tokens')}
          />
        </Section>
      )}
    </>
  )
}

const healthOn = (h: Health | null) =>
  !!(h && (h.on || h.readHr || h.readWeight || h.readBody || h.readVitals || h.readSport))

function disconnectHealth(card: IntegrationCard, toast: Toast) {
  const where = card.name
  menuSheet({
    title: t('Disconnect {0}?', where),
    subtitle: t('ForkLift stops writing and reading. What it already wrote can stay there as your data, or go.'),
    items: [
      { icon: 'check', label: t('Stop, keep what it wrote'), onClick: () => offAll(false, toast) },
      { icon: 'trash', label: t('Stop and remove what it wrote'), danger: true, onClick: () => offAll(true, toast) }
    ]
  })
}
async function offAll(removeWritten: boolean, toast: Toast) {
  try {
    await disableHealth({ removeWritten })
    // Every read, not just the first two: body composition and vitals kept reading after a disconnect.
    for (const kind of ['hr', 'weight', 'body', 'vitals', 'sport']) await disableRead(kind)
  } catch {
    toast?.(t('Something went wrong'))
  }
}

/* ---------------- "works with" ---------------- */

function WorksWith({ platform, nav }: { platform: Platform; nav: NavigateFunction }) {
  const store = platform === 'ios' ? 'Apple Health' : platform === 'android' ? 'Health Connect' : null
  return (
    <Section
      title={t('Works with')}
      footer={
        store
          ? t('No extra connection needed: they write to {0}, and ForkLift reads from there.', store)
          : t(
              'No extra connection needed: they write to Apple Health or Health Connect, and the ForkLift phone app reads from there.'
            )
      }
    >
      <div className="intg-chips">
        {WORKS_WITH.map(w => (
          <button key={w.name} className="btn xs intg-chip" onClick={() => worksWithSheet(w, platform, nav)}>
            <Icon name={w.glyph} />
            <span translate="no">{w.name}</span>
          </button>
        ))}
      </div>
    </Section>
  )
}

const READS: Record<string, string> = {
  hr: 'Heart rate during your workouts',
  weight: 'Your weigh-ins',
  both: 'Heart rate during your workouts, and your weigh-ins'
}

function worksWithSheet(w: (typeof WORKS_WITH)[number], platform: Platform, nav: NavigateFunction) {
  const store = platform === 'ios' ? 'apple-health' : platform === 'android' ? 'health-connect' : null
  sheet(close => (
    <>
      <SheetHead icon={w.glyph} title={w.name} />
      <p className="intg-lead">{t('{0} has no direct line to ForkLift, and it does not need one.', w.name)}</p>
      {/* Three facts, not three settings: plain rows, no tinted tile on each (Integrations pass, I6). */}
      <Section className="intg-facts">
        <Row
          title={t('How it gets here')}
          subtitle={t(
            '{0} saves to Apple Health on iPhone or Health Connect on Android. ForkLift reads from there.',
            w.name
          )}
        />
        <Row title={t('What ForkLift reads')} subtitle={t(READS[w.reads] ?? '')} />
        <Row
          title={t('What it does not do')}
          subtitle={t('Workouts logged in ForkLift go to the health store, not back into {0} itself.', w.name)}
        />
      </Section>
      {store ? (
        <Button
          variant="primary"
          onClick={() => {
            close()
            nav('/settings/' + store)
          }}
        >
          {t('Set up {0}', CARD[store]?.name)}
        </Button>
      ) : (
        <p className="intg-note">{t('Install the ForkLift app on your phone to use this.')}</p>
      )}
    </>
  ))
}

/* ---------------- detail and info sheets ---------------- */

function infoSheet(card: ShownCard, message: string, link?: string) {
  sheet(close => (
    <>
      <SheetHead icon={card.icon} title={nameOf(card)} status={card.state.status} />
      <p className="intg-lead">{message}</p>
      <div className="intg-btns">
        {link && (
          <Button variant="tinted" onClick={() => window.open(link, '_blank', 'noopener')}>
            {t('How to set it up')}
          </Button>
        )}
        <Button variant="plain" onClick={close}>
          {t('Done')}
        </Button>
      </div>
    </>
  ))
}

function detailSheet(
  card: ShownCard,
  {
    act,
    health,
    onDisconnect,
    retry
  }: {
    act: () => void
    health?: Health | null
    onDisconnect?: (() => void) | null
    retry?: () => void
  }
) {
  const st = card.state
  sheet(close => {
    const go = (f?: (() => void) | null) => () => {
      close()
      f?.()
    }
    const trouble = st.status === 'attention'
    return (
      <>
        <SheetHead icon={card.icon} title={nameOf(card)} status={st.status} />
        {/* What it does, as a short list with a check in the green ink: lines to read, not rows
          to tap, so no tinted tile on each (Integrations pass, I6). */}
        <Section title={t('What it does')}>
          <ul className="intg-does">
            {card.syncs.map(line => (
              <li key={line}>
                <Icon name="check" />
                {t(line)}
              </li>
            ))}
          </ul>
        </Section>
        {health && (
          <Section>
            <Row
              icon="clock"
              iconTint="var(--blue)"
              title={t('Last sync')}
              value={health.at ? fmtAgo(health.at) : t('Not yet')}
            />
            {trouble && (
              <Row
                icon="warning"
                iconTint="var(--orange)"
                title={t('Permission withdrawn')}
                subtitle={t('ForkLift can no longer reach it.')}
              >
                <button className="btn xs tinted" onClick={go(retry)}>
                  {t('Retry')}
                </button>
              </Row>
            )}
          </Section>
        )}
        {st.action && (
          <Button variant="primary" onClick={go(act)}>
            {t(ACTION[st.action] ?? st.action)}
          </Button>
        )}
        {onDisconnect && <DangerRow label={t('Disconnect')} onClick={go(onDisconnect)} />}
      </>
    )
  })
}

// For the Settings search and tests: the card's state here, without drawing the page.
export { cardState }
