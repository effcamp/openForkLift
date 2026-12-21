import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useParams, useNavigate } from 'react-router-dom'
import { api } from '../lib/api.ts'
import { t } from '@forklift/core/i18n'
import { TOKEN_CATEGORIES } from '@forklift/contract/tokens'
import { levelsOf, type TokenScopes } from '../lib/api-tokens.ts'
import { categoryLabel, levelLabel, levelNote } from '../lib/scope-labels.ts'
import { ICON, TINT } from './ApiTokens.tsx'
import Icon from '../components/Icon.tsx'
import { Section, SelectRow, Button } from '../components/ui.tsx'
import './connect.css'

/* The consent screen of the MCP connector's sign-in (api/grants.ts, docs/MCP_REMOTE.md): Claude,
   ChatGPT or another assistant sent the browser here. It says who is asking and where the answer
   goes, lets the person pick what it may see and change (read only to start with, never more than
   the assistant asked for), and only then lets it in. */
/** A pending sign-in from an assistant (GET /api/oauth/request). */
interface OauthRequest {
  client: string
  redirectHost: string
  loopback?: boolean
  /** What the page starts on: each category asked for, read only. */
  scopes?: TokenScopes | null
  /** The most each category may get: what the assistant asked for. */
  limits?: TokenScopes | null
}

// What the page starts on, else enough to read the training.
const askedFor = ({ scopes }: OauthRequest): TokenScopes =>
  scopes && Object.values(scopes).some(v => v !== 'off')
    ? scopes
    : { workouts: 'view', plans: 'view', bodyweight: 'view', measurements: 'off', notes: 'off', nutrition: 'off' }
const rank = (lv: string | undefined) => Math.max(0, ['off', 'view', 'apply'].indexOf(lv ?? 'off'))

export default function Connect() {
  const { id } = useParams()
  const nav = useNavigate()
  // Asked once: the person is choosing, and an answer that changed under them (or ran out of its ten
  // minutes) is the server's to refuse when they press Allow.
  const { data: req, isError } = useQuery({
    queryKey: ['oauth', 'request', id],
    queryFn: () => api<OauthRequest>('/api/oauth/request?id=' + encodeURIComponent(id || '')),
    staleTime: Infinity,
    gcTime: 0 // coming back to the screen asks again: it may have been answered since
  })
  const [picked, setPicked] = useState<TokenScopes | null>(null)
  const scopes = picked ?? (req ? askedFor(req) : null)
  const [problem, setProblem] = useState<string | null>(null)
  const reply = useMutation({
    mutationFn: (yes: boolean) =>
      api<{ redirect: string }>(yes ? '/api/oauth/approve' : '/api/oauth/deny', {
        method: 'POST',
        body: JSON.stringify(yes ? { id, scopes } : { id })
      }),
    onSuccess: r => window.location.assign(r.redirect),
    onError: e => setProblem(e.message || t('Something went wrong'))
  })
  const busy = reply.isPending || reply.isSuccess // still leaving for the assistant

  const answer = (yes: boolean) => {
    if (yes && TOKEN_CATEGORIES.every(c => scopes?.[c.id] === 'off')) {
      setProblem(t('Pick at least one thing it may see.'))
      return
    }
    setProblem(null)
    reply.mutate(yes)
  }

  if (isError)
    return (
      <div className="narrow connect">
        <h1>{t('This sign-in has expired')}</h1>
        <p className="intg-lead">{t('Start it again from the assistant. It only waits ten minutes.')}</p>
        <Button onClick={() => nav('/home')}>{t('Back to ForkLift')}</Button>
      </div>
    )
  if (!req || !scopes)
    return (
      <div className="narrow connect">
        <p className="intg-lead">{t('Loading…')}</p>
      </div>
    )

  return (
    <div className="narrow connect">
      <div className="connect-head">
        <span className="connect-i">
          <Icon name="plug" />
        </span>
        <h1>{t('{0} wants to use your ForkLift', req.client)}</h1>
        <p className="intg-lead">
          {t('After you say yes, it goes back to {0}. Only say yes if you just started this there.', req.redirectHost)}
        </p>
        {req.loopback && (
          <p className="intg-problem" role="note">
            {t(
              'This goes back to a program on this computer, not to a website. Only allow it if you started it there yourself just now.'
            )}
          </p>
        )}
      </div>
      <Section
        title={t('It can')}
        footer={t('See reads. Change directly also writes, over the exact version it read.')}
      >
        {TOKEN_CATEGORIES.map(c => {
          const levels = levelsOf(c).filter(lv => !req.limits || rank(lv) <= rank(req.limits[c.id]))
          if (levels.length < 2) return null
          return (
            <SelectRow
              key={c.id}
              icon={ICON[c.id]}
              iconTint={TINT[c.id]}
              title={categoryLabel(c.id)}
              value={scopes[c.id] ?? 'off'}
              options={levels.map(lv => ({ value: lv, label: levelLabel(lv), subtitle: levelNote(c.id, lv) }))}
              onChange={v => {
                setPicked({ ...scopes, [c.id]: v })
                setProblem(null)
              }}
            />
          )
        })}
      </Section>
      <p className="intg-lead">
        {t(
          'It shows up under Settings, API tokens, where you can end it any time. It also ends after 90 days without use.'
        )}
      </p>
      {problem && (
        <div className="intg-problem" role="alert">
          {problem}
        </div>
      )}
      <div className="intg-btns">
        <Button variant="primary" icon="check" disabled={busy} onClick={() => answer(true)}>
          {t('Allow')}
        </Button>
        <Button disabled={busy} onClick={() => answer(false)}>
          {t('Not now')}
        </Button>
      </div>
    </div>
  )
}
