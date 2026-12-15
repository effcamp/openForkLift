// The sync's two calls (lib/sync-transport.ts) as REST requests through api(), for a store test
// that stands a fake server in for lib/api.ts's api(), by path. How they really travel is tested
// in lib/sync-transport.test.ts and by the store tests that stand in for fetch itself.
//   vi.mock('../lib/sync-transport.ts', () => import('../test-utils/sync-transport.ts'))
import { api } from '../lib/api.ts'
import type * as Real from '../lib/sync-transport.ts'

export const pullPage: typeof Real.pullPage = since => api(`/api/gym/sync?since=${since}`)
export const pushBatch: typeof Real.pushBatch = changes =>
  api('/api/gym/sync', { method: 'POST', body: JSON.stringify({ changes }) })
