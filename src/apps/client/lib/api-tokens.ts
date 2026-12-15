// Settings → API tokens (docs/API_TOKENS.md): the pure helpers the page renders with (the calls:
// lib/token-queries.ts). The categories mirror src/services/api/tokens.ts TOKEN_CATEGORIES.
import { appBase, remoteAuth } from './api.ts'
import type { AppRouterInputs, AppRouterOutputs } from './trpc.ts'
import { t } from '@forklift/core/i18n'
import { fmtDate } from '@forklift/core/format'
import { categoryLabel } from './scope-labels.ts'
import { dayOf, isInstant } from '@forklift/core/time'
import { textOf } from '@forklift/core/text'

/** What a token may do with each kind of data: 'off', 'view' or 'apply'. */
export type TokenScopes = AppRouterInputs['tokens']['create']['scopes']
export type TokenCategory = keyof TokenScopes
export type TokenLevel = NonNullable<TokenScopes[TokenCategory]>
/** One API token as the server lists it; `connector` when an assistant's sign-in made it. */
export type ApiToken = AppRouterOutputs['tokens']['list']['tokens'][number]

export const TOKEN_CATEGORIES: readonly { id: TokenCategory; max: TokenLevel }[] = [
  { id: 'workouts', max: 'apply' },
  { id: 'plans', max: 'apply' },
  { id: 'bodyweight', max: 'apply' },
  { id: 'measurements', max: 'apply' },
  { id: 'notes', max: 'view' },
  { id: 'nutrition', max: 'apply' },
  { id: 'reports', max: 'apply' }
]
/** The levels a category can be given. */
export const levelsOf = (c: { max: TokenLevel }): TokenLevel[] =>
  c.max === 'apply' ? ['off', 'view', 'apply'] : ['off', 'view']
export const TOKEN_DAYS = [7, 30, 90, 365, 0]

export const tokensOn = (config: { api_tokens?: unknown } | null | undefined, user: unknown, demo: unknown): boolean =>
  !!config?.api_tokens && !!user && !demo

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
