import { useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { copyText } from '../lib/clipboard.ts'
import { fmtAgo } from '@forklift/core/format'
import { notReached, trpc } from '../lib/query.ts'
import { useCreateToken, useRevokeToken } from '../lib/token-queries.ts'
import { TOKEN_CATEGORIES, TOKEN_DAYS } from '@forklift/contract/tokens'
import { mcpAddress, tokenLine, endsLabel, levelsOf } from '../lib/api-tokens.ts'
import type { ApiToken, TokenScopes } from '../lib/api-tokens.ts'
import { categoryLabel, levelLabel, levelNote } from '../lib/scope-labels.ts'
import { confirmSheet } from '../sheets.tsx'
import { Section, Row, SelectRow, Button, TextField } from '../components/ui.tsx'

/* Settings → Integrations → API tokens (docs/API_TOKENS.md): a token per program (an AI assistant
   over MCP, a planner, a script), each seeing and changing only what is ticked, revoked here. The
   server keeps only a hash, so a new token is shown once. */

export const MCP_REMOTE_DOCS = 'https://github.com/effcamp/openForkLift/blob/main/docs/MCP_REMOTE.md'

export const ICON: Record<string, string | undefined> = {
  workouts: 'dumbbell',
  plans: 'calendar',
  bodyweight: 'scale',
  measurements: 'ruler',
  notes: 'pencil',
  nutrition: 'apple',
  reports: 'flag',
  health: 'heart',
  cycle: 'repeat'
}
export const TINT: Record<string, string | undefined> = {
  workouts: 'var(--green)',
  plans: 'var(--orange)',
  bodyweight: 'var(--teal)',
  measurements: 'var(--indigo)',
  notes: 'var(--yellow)',
  nutrition: 'var(--red)',
  reports: 'var(--grey)',
  health: 'var(--red)',
  cycle: 'var(--red)'
}
const sheet = (render: (close: () => void) => ReactNode) => useUI.getState().openSheet(render)
const errText = (e: unknown) => (e as { message?: string } | null)?.message || t('Something went wrong')

export default function ApiTokensPage() {
  const config = useStore(s => s.config)
  const toast = useUI(s => s.toast)
  const { data, error, refetch } = useQuery(trpc.tokens.list.queryOptions())
  const revokeEvery = useRevokeToken()
  const mcp = data?.mcp || !!config?.mcp
  const address = mcpAddress()
  const tokens = data?.tokens || []

  const open = (tok: ApiToken) => sheet(close => <TokenDetail tok={tok} close={close} />)
  const add = () => sheet(close => <NewToken close={close} defaultDays={data?.defaultDays || 90} />)
  const revokeAll = () =>
    confirmSheet({
      title: t('Revoke all tokens?'),
      message: t('Every program using one stops getting in right away.'),
      confirmText: t('Revoke all'),
      danger: true,
      onConfirm: () =>
        revokeEvery
          .mutateAsync({})
          .then(() => toast(t('Token revoked')))
          .catch(e => toast(errText(e)))
    })

  return (
    <>
      <p className="sect-f intg-intro">
        {t(
          'A token lets one program, like an AI assistant, see or change only what you tick. Never more than you can, and only your own profile.'
        )}
      </p>
      {error && (
        <Section>
          <Row
            icon="warning"
            iconTint="var(--orange)"
            title={notReached(error) ? t('Could not reach your server') : errText(error)}
            subtitle={t('Tap to try again')}
            onClick={() => void refetch()}
          />
        </Section>
      )}
      {mcp && (
        <Section
          title={t('MCP address')}
          footer={t(
            'Add it as a custom connector in Claude or ChatGPT and sign in with ForkLift when it asks. Other assistants take a token from below.'
          )}
        >
          <Row
            icon="plug"
            iconTint="var(--purple)"
            title={
              <span translate="no" className="tok-url">
                {address}
              </span>
            }
            accessory="none"
            onClick={async () => {
              if (await copyText(address)) toast(t('Copied'))
            }}
            value={t('Copy')}
          />
          <Row
            icon="chat"
            iconTint="var(--acc)"
            title={t('Step by step for Claude, ChatGPT and Gemini')}
            accessory="chevron"
            onClick={() => {
              window.location.hash = '#/assistants'
            }}
          />
        </Section>
      )}
      <Section
        title={t('Your tokens')}
        footer={
          tokens.length || !data
            ? null
            : t('No tokens yet. Make one for each program, so you can revoke them one by one.')
        }
      >
        {tokens.map(tok => (
          <Row
            key={tok.id}
            icon="key"
            iconTint="var(--purple)"
            title={tok.name}
            accessory="chevron"
            onClick={() => open(tok)}
            subtitle={[tokenLine(tok.scopes), tok.used ? t('Used {0}', fmtAgo(tok.used)) : t('Never used')].join(' · ')}
          />
        ))}
        <Row icon="plus" iconTint="var(--acc)" title={t('New token')} onClick={add} />
      </Section>
      {tokens.length > 1 && (
        <Section>
          <Row icon="trash" danger title={t('Revoke all tokens')} onClick={revokeAll} />
        </Section>
      )}
      <p className="sect-f">
        {t('How to connect an assistant:')}{' '}
        <a href={MCP_REMOTE_DOCS} target="_blank" rel="noopener noreferrer">
          docs/MCP_REMOTE.md
        </a>
      </p>
    </>
  )
}

function TokenDetail({ tok, close }: { tok: ApiToken; close: () => void }) {
  const toast = useUI(s => s.toast)
  const { mutateAsync, isPending: busy } = useRevokeToken()
  const revoke = () =>
    mutateAsync({ id: tok.id })
      .then(() => {
        close()
        toast(t('Token revoked'))
      })
      .catch(e => toast(errText(e)))
  return (
    <>
      <h3>{tok.name}</h3>
      <p className="intg-lead">{tokenLine(tok.scopes)}</p>
      {tok.scopes.nutrition === 'apply' && (
        <p className="intg-lead">
          {categoryLabel('nutrition')}: {levelNote('nutrition', 'apply')}
        </p>
      )}
      <Section>
        <Row title={t('Starts with')} value={<span translate="no">ogt_{tok.hint}…</span>} />
        <Row title={t('Made')} value={tok.created ? fmtAgo(tok.created) : '–'} />
        <Row title={t('Last used')} value={tok.used ? fmtAgo(tok.used) : t('Never used')} />
        <Row title={t('Ends')} value={endsLabel(tok.exp)} />
      </Section>
      <div className="intg-btns">
        <Button variant="danger" icon="trash" disabled={busy} onClick={revoke}>
          {t('Revoke')}
        </Button>
        <Button onClick={close}>{t('Done')}</Button>
      </div>
    </>
  )
}

function NewToken({ close, defaultDays }: { close: () => void; defaultDays: number }) {
  const toast = useUI(s => s.toast)
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<TokenScopes>({
    workouts: 'view',
    plans: 'view',
    bodyweight: 'off',
    measurements: 'off',
    notes: 'off',
    nutrition: 'off',
    reports: 'off',
    health: 'off',
    cycle: 'off'
  })
  const [days, setDays] = useState(defaultDays)
  const [problem, setProblem] = useState<string | null>(null)
  const { mutateAsync, isPending: busy, data: made } = useCreateToken()
  const token = made?.token
  const nameRef = useRef<HTMLInputElement>(null)
  const make = async () => {
    if (TOKEN_CATEGORIES.every(c => scopes[c.id] === 'off')) {
      setProblem(t('Pick at least one thing it may see.'))
      return
    }
    setProblem(null)
    try {
      await mutateAsync({ name: name.trim() || t('API token'), scopes, days })
    } catch (e) {
      setProblem(errText(e))
    }
  }
  if (token)
    return (
      <>
        <h3>{t('Your new token')}</h3>
        <p className="intg-lead">
          {t('Copy it now: this is the only time ForkLift shows it. Treat it like a password.')}
        </p>
        <div className="intg-secret" role="group" aria-label={t('Your new token')} translate="no">
          {token}
        </div>
        <div className="intg-btns">
          <Button
            variant="tinted"
            icon="copy"
            onClick={async () => {
              if (await copyText(token)) toast(t('Copied'))
            }}
          >
            {t('Copy')}
          </Button>
          <Button variant="primary" onClick={close}>
            {t('Done')}
          </Button>
        </div>
      </>
    )
  return (
    <>
      <h3>{t('New token')}</h3>
      <div className="intg-field">
        <label className="intg-label" htmlFor="tok-name">
          {t('Name')}
        </label>
        <TextField
          ref={nameRef}
          id="tok-name"
          name="token-name"
          autoComplete="off"
          placeholder={t('For example: Claude')}
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={40}
        />
      </div>
      <Section
        title={t('It can')}
        footer={t('See reads. Change directly also writes, over the exact version it read.')}
      >
        {TOKEN_CATEGORIES.map(c => {
          return (
            <SelectRow
              key={c.id}
              icon={ICON[c.id]}
              iconTint={TINT[c.id]}
              title={categoryLabel(c.id)}
              value={scopes[c.id] ?? 'off'}
              options={levelsOf(c).map(lv => ({ value: lv, label: levelLabel(lv), subtitle: levelNote(c.id, lv) }))}
              onChange={v => {
                setScopes(s => ({ ...s, [c.id]: v }))
                setProblem(null)
              }}
            />
          )
        })}
      </Section>
      <Section>
        <SelectRow
          icon="clock"
          iconTint="var(--grey)"
          title={t('Ends')}
          value={days}
          options={TOKEN_DAYS.map(d => ({
            value: d,
            label: d === 365 ? t('After a year') : d ? t('After {0} days', d) : t('When you revoke it')
          }))}
          onChange={setDays}
        />
      </Section>
      {problem && (
        <div className="intg-problem" role="alert">
          {problem}
        </div>
      )}
      <Button variant="primary" disabled={busy} onClick={make}>
        {busy ? t('Making…') : t('Make token')}
      </Button>
    </>
  )
}
