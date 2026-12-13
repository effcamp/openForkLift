// Must be the worker's first import: the server code reads process.env and uses Buffer.
import { LocalBuffer } from './buffer'

type G = { process?: { env: Record<string, string | undefined>; cwd: () => string; platform: string; versions: Record<string, string> }; Buffer?: unknown }
const g = globalThis as unknown as G

g.Buffer ??= LocalBuffer
g.process ??= { env: {}, cwd: () => '/', platform: 'browser', versions: {} }
Object.assign(g.process.env, {
  NODE_ENV: 'production',
  // the database lives in IndexedDB (shims/db.ts); the value only has to say "PGlite"
  DATABASE_URL: 'pglite:idb',
  // the person holding the phone is the one user: no accounts, no sign-in, no sign-ups
  LOGIN_REQUIRED: 'false',
  REGISTRATION_OPEN: 'false',
  APP_URL: self.location.origin,
  // "files" are rows in IndexedDB (shims/fs.ts)
  UPLOAD_DIR: '/uploads',
  // the supplement database is asked from the phone directly
  DSLD_ENABLED: 'true',
  REMINDERS: 'off',
})
