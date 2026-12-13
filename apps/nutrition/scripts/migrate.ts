// Apply pending migrations from ./drizzle. Safe to run repeatedly.
import { createDb } from '../src/db'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}
const h = await createDb(url, { migrate: true })
await h.close()
console.log('migrations applied')
