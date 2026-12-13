// Make an invite code from the command line: `npm run invite -- "Nik"` (optional: days, 1 to 30).
// For servers with REGISTRATION_OPEN=false. The admin can do the same in Settings, Account.
import { createDb } from '../src/db'
import { createInvite, inviteSchema } from '../src/modules/account/invites'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}
const [note, days] = process.argv.slice(2)
const h = await createDb(url, { migrate: false })
try {
  const input = inviteSchema.parse({ note: note || undefined, ...(days ? { days: Number(days) } : {}) })
  const invite = await createInvite(h.db, null, input)
  const base = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
  console.log(`Invite code: ${invite.code}`)
  console.log(`Link:        ${base}/register?invite=${invite.code}`)
  console.log(`Works once, until ${invite.expiresAt.toISOString().slice(0, 10)}.`)
} finally {
  await h.close()
}
