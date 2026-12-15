/* The MCP server's settings (docs/ENV.md): the container's (http.ts), checked when it starts, and the two
 * of the local program an assistant spawns (index.ts). That one starts without them too, and its first
 * tool call says what to set (api-client.ts apiConfig): an assistant shows that, not why a program died. */
import { basePath, httpOrigin, httpUrl, loadConfig, parsed, port, type ConfigOf, type Env } from '@forklift/env'

const origins = () =>
  parsed<string[]>(s => {
    const list: string[] = []
    for (const entry of s.split(',').filter(e => e.trim())) {
      const r = httpOrigin().safeParse(entry)
      if (!r.success) return { not: 'is not a list of addresses like https://gym.example.com, with commas between' }
      list.push(r.data)
    }
    return { value: list }
  })

export const httpShape = {
  MCP_PORT: port().default(3100),
  /** The path the endpoint is at. */
  MCP_PATH: basePath()
    .transform(p => p || '/')
    .default('/mcp'),
  /** Where the api is, inside the compose network. */
  FORKLIFT_API_URL: httpUrl().default('http://api:3000'),
  /** The address the app is opened at: for the sign-in pointer on a 401, and the browser pages let in. */
  ORIGIN: httpOrigin().optional(),
  /** The address Claude reaches /mcp at, when a tunnel serves it apart from ORIGIN (docs/MCP_REMOTE.md). */
  MCP_PUBLIC_URL: httpOrigin().optional(),
  BASE_PATH: basePath().default(''),
  /** Browser pages let in instead of ORIGIN's. */
  MCP_ALLOWED_ORIGINS: origins().optional()
} as const
export type HttpConfig = ConfigOf<typeof httpShape>

const withoutSlash = (raw: string) => raw.replace(/\/+$/, '')

export const readHttpConfig = (
  env: Env = process.env,
  warn: (message: string) => void = m => console.error(m)
): HttpConfig =>
  loadConfig('forklift-mcp', httpShape, env, {
    // As in the API's config.ts: for one release, a value that does not fit warns and does what it did.
    warnOnly: {
      strict: ['MCP_PORT'],
      was: {
        MCP_PATH: raw => raw,
        FORKLIFT_API_URL: withoutSlash,
        ORIGIN: withoutSlash,
        BASE_PATH: withoutSlash,
        MCP_ALLOWED_ORIGINS: raw =>
          raw
            .split(',')
            .map(s => withoutSlash(s.trim()))
            .filter(Boolean)
      }
    },
    warn
  })

export interface StdioConfig {
  FORKLIFT_URL?: string | undefined
  FORKLIFT_TOKEN?: string | undefined
}
export const stdioConfig = (): StdioConfig => ({
  FORKLIFT_URL: process.env.FORKLIFT_URL,
  FORKLIFT_TOKEN: process.env.FORKLIFT_TOKEN
})
