// How the app's own requests travel: over the network to its server, or, in the on-phone build,
// to the server inside the app (local/client.ts).
import { IS_LOCAL } from './local'

export const apiFetch: typeof fetch = IS_LOCAL ? async (input, init) => (await import('@local/client')).localFetch(input, init) : (input, init) => fetch(input, init)
