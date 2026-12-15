/* The exercise catalogue the MCP server runs on (#252): the server's, when it is newer than the one
   built into this program. Asked once when the program starts, before anything reads the
   catalogue (@forklift/core indexes it once, on load), so index.ts and serve-http.ts call this
   and only then load the tools. Quiet on failure: the built-in copy is always there.

   Imports nothing that reads the catalogue (api-client.ts reaches it through state.ts). */
import { BUILT_IN_VERSION, isCatalogue, setActiveCatalogue } from '@forklift/exercise-catalogue'

const TIMEOUT_MS = 15000
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** A tRPC query's answer (no transformer: the JSON as the procedure returned it). */
async function query(base: string, path: string, fetchImpl: typeof fetch): Promise<unknown> {
  const r = await fetchImpl(`${base}/api/trpc/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`)
  const body = (await r.json()) as { result?: { data?: unknown } }
  return body.result?.data
}

/** What happened, for the log and the tests. */
export type ServedCatalogue = 'built-in' | 'served' | 'unreachable' | 'invalid'

/** Runs this program on the server's catalogue when its serial is higher than the built-in one's.
 * `base` is the API's address (https, or http on this machine or the compose network). */
export async function loadServedCatalogue(
  base: string | undefined,
  { fetchImpl = fetch, log = (m: string) => console.error(m) } = {}
): Promise<ServedCatalogue> {
  let url: URL
  try {
    url = new URL((base ?? '').trim())
  } catch {
    return 'unreachable'
  }
  // Never plain http to another machine (api-client.ts's rule), except the compose network's api.
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'unreachable'
  if (url.protocol === 'http:' && !LOOPBACK.has(url.hostname) && url.hostname.includes('.')) return 'unreachable'
  const root = url.href.replace(/\/+$/, '')
  try {
    const v = (await query(root, 'exercises.version', fetchImpl)) as { serial?: unknown } | undefined
    if (!(typeof v?.serial === 'number' && v.serial > BUILT_IN_VERSION.serial)) return 'built-in'
    const catalogue = await query(root, 'exercises.catalogue', fetchImpl)
    if (!isCatalogue(catalogue) || !setActiveCatalogue(catalogue)) return 'invalid'
    log(
      `[forklift-mcp] exercise catalogue ${catalogue.version} from the server (built in: ${BUILT_IN_VERSION.version})`
    )
    return 'served'
  } catch {
    // Offline, or a server from before #252.
    return 'unreachable'
  }
}
