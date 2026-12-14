/* The profile read through the api (#880), on stdio with FORKLIFT_URL and FORKLIFT_TOKEN and over
   HTTP (http.ts) alike: a scoped token (ogt_…, Settings → API tokens) reads the tRPC `tokenData`
   procedures (api-client.ts), which hand it only its categories, put back together from the server's records. The profile is
   fetched again only when the revision (the records' cursor) moved: one small request per tool
   call otherwise. */
import { apiCall, callName, isScoped, McpError } from './api-client.ts'
import type { ApiConfig, FetchImpl } from './api-client.ts'
import type { Profile, ProfileUser, Scopes, State } from './state.ts'

const err = (code: string, message: string) => new McpError(code, message)

export type RemoteProfile = ReturnType<typeof createRemoteProfile>

/** A cache of one profile behind one token: refresh() before a tool call, then snapshot(). */
export function createRemoteProfile(cfg: ApiConfig, { fetchImpl }: { fetchImpl?: FetchImpl | undefined } = {}) {
  const opts = fetchImpl ? { fetchImpl } : {}
  let user: ProfileUser | null = null,
    scopes: Scopes | null = null,
    state: State | null | undefined,
    rev: number | null = null
  return {
    get scoped() {
      return isScoped(cfg.token)
    },
    /** Whose profile and what the token may do; asked once, then kept, unless `fresh` (the HTTP
     *  server asks on every request, so a revoked token is turned away at once). */
    async me({ fresh = false } = {}): Promise<{ user: ProfileUser; scopes: Scopes | null }> {
      if (user && !fresh) return { user, scopes }
      const r = await apiCall(cfg, 'me', opts)
      const u = r.status === 200 ? r.body?.user : null
      if (!u || typeof u.id !== 'string')
        throw err('EAPI', `the ForkLift server did not say whose token this is (${callName(cfg, 'me')})`)
      user = { id: u.id, name: typeof u.name === 'string' ? u.name : '' }
      scopes = (r.status === 200 && r.body?.token?.scopes) || null
      return { user, scopes }
    },
    async refresh(): Promise<void> {
      await this.me()
      if (state !== undefined && rev !== null) {
        const r = await apiCall(cfg, 'rev', opts)
        if (r.body?.rev === rev) return
      }
      const r = await apiCall(cfg, 'data', opts)
      // The profile as the server put it together: the tools read it field by field.
      state = r.body?.state && typeof r.body.state === 'object' ? (r.body.state as State) : null
      rev = typeof r.body?.rev === 'number' ? r.body.rev : 0
    },
    /** What withProfile() takes. A copy each time: the tools may shape what they read. */
    snapshot(): Profile {
      return {
        state: state ? structuredClone(state) : null,
        rev,
        user,
        scopes,
        api: cfg,
        invalidate: () => {
          rev = null
        }
      }
    },
    invalidate(): void {
      rev = null
    }
  }
}
