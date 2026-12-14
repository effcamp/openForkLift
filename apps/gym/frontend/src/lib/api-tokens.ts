// Settings → API tokens (docs/API_TOKENS.md): the profile's side of /api/tokens, plus the pure
// helpers the page renders with. The categories mirror api/tokens.js TOKEN_CATEGORIES.
import { api, appBase, remoteAuth } from './api.ts'
import { t } from './i18n.ts'
import { fmtDate } from './format.ts'
import { categoryLabel } from './scope-labels.ts'
import { dayOf, isInstant } from './time.ts'
import { textOf } from './text.ts'

/** What a token may do with each kind of data: 'off', 'view' or 'apply'. */
export type TokenScopes = Record<string, string>
/** One API token as the server lists it (GET /api/tokens). */
export interface ApiToken {
  id: string
  name: string
  scopes: TokenScopes
  hint?: string
  created?: number
  used?: number | null
  exp?: number | null
  /** Set when an assistant's connector sign-in made the token. */
  connector?: { assistant?: string; client?: string }
}
/** GET /api/tokens, and what creating or revoking one answers. */
export interface TokenList {
  tokens: ApiToken[]
  mcp?: boolean
  defaultDays?: number
  token?: string
}

export const TOKEN_CATEGORIES = [
  { id: 'workouts', max: 'apply' },
  { id: 'plans', max: 'apply' },
  { id: 'bodyweight', max: 'apply' },
  { id: 'measurements', max: 'apply' },
  { id: 'notes', max: 'view' }
]
export const TOKEN_DAYS = [7, 30, 90, 365, 0]

export const tokensOn = (config: { api_tokens?: unknown } | null | undefined, user: unknown, demo: unknown): boolean =>
  !!config?.api_tokens && !!user && !demo
export const listTokens = (): Promise<TokenList> => api<TokenList>('/api/tokens')
export const createToken = ({
  name,
  scopes,
  days
}: {
  name: string
  scopes: TokenScopes
  days: number
}): Promise<TokenList> =>
  api<TokenList>('/api/tokens', { method: 'POST', body: JSON.stringify({ name, scopes, days }) })
export const revokeToken = (id: string | null | undefined): Promise<TokenList> =>
  api<TokenList>('/api/tokens/revoke', { method: 'POST', body: JSON.stringify(id ? { id } : {}) })

/** Where the MCP endpoint is: the server's address plus /mcp (a paired phone's server, else the
 *  address this page is served at). */
export function mcpAddress(
  remote: { base?: string } | null | undefined = remoteAuth(),
  loc: Pick<Location, 'origin' | 'pathname'> | null = typeof location !== 'undefined' ? location : null
): string {
  const base = remote?.base || (loc?.origin || '') + appBase(loc)
  return base.replace(/\/+$/, '') + '/mcp'
}

/** "Sees: Workouts, Plans & routines. May change: Plans & routines" for a token's scopes. */
export function tokenLine(scopes: TokenScopes | null | undefined): string {
  const at = (lv: string) =>
    TOKEN_CATEGORIES.filter(c =>
      lv === 'view' ? ['view', 'apply'].includes(scopes?.[c.id] ?? '') : scopes?.[c.id] === lv
    )
      .map(c => categoryLabel(c.id))
      .join(', ')
  const parts: string[] = []
  const sees = at('view'),
    changes = at('apply')
  if (sees) parts.push(t('Sees: {0}', sees))
  if (changes) parts.push(t('May change: {0}', changes))
  return parts.join('. ') || t('Sees nothing right now')
}

/** When a token stops working, in words. */
export const endsLabel = (exp: number | null | undefined, now: number = Date.now()): string => {
  if (!exp || !isInstant(exp)) return t('When you revoke it')
  const iso = dayOf(exp)
  return textOf(fmtDate(iso, false, iso.slice(0, 4) !== dayOf(now).slice(0, 4)))
}
