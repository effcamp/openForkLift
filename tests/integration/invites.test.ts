import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { call, cookieFrom, freshDb } from '../helpers'
import { POST as register } from '@/app/api/v1/auth/register/route'
import { POST as passkeyOptions } from '@/app/api/v1/auth/passkey/register/options/route'
import { GET as authConfig } from '@/app/api/v1/auth/config/route'
import { GET as listRoute, POST as createRoute } from '@/app/api/v1/admin/invites/route'
import { DELETE as revokeRoute } from '@/app/api/v1/admin/invites/[id]/route'
import { invites, users } from '@/db/schema'
import { claimInvite, createInvite, newInviteCode, normalizeInvite } from '@/modules/account/invites'
import { createAccount } from '@/modules/account/service'
import { resetConfig } from '@/server/config'
import { resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
let admin: string
const pw = 'long enough pw'
const signUp = (email: string, invite?: string) => call(register, 'POST', '/api/v1/auth/register', { body: { email, password: pw, displayName: 'Guest', ...(invite === undefined ? {} : { invite }) } })
const newCode = async (note?: string) => (await call(createRoute, 'POST', '/api/v1/admin/invites', { cookie: admin, body: { note } })).json

beforeAll(async () => {
  h = await freshDb()
  process.env.REGISTRATION_OPEN = 'true'
  resetConfig()
  const first = await signUp('owner@example.test')
  expect(first.json.user.role).toBe('admin')
  admin = cookieFrom(first)
})
afterAll(async () => {
  delete process.env.REGISTRATION_OPEN
  resetConfig()
  await h.close()
})
beforeEach(() => {
  resetRateLimits()
  process.env.REGISTRATION_OPEN = 'false'
  resetConfig()
})
afterEach(() => {
  delete process.env.REGISTRATION_OPEN
  resetConfig()
})

describe('invite codes', () => {
  it('are easy to read out and survive sloppy typing', () => {
    const code = newInviteCode()
    expect(code).toMatch(/^[A-HJKMNP-TV-Z2-9]{4}-[A-HJKMNP-TV-Z2-9]{4}-[A-HJKMNP-TV-Z2-9]{4}$/)
    expect(normalizeInvite(` ${code.toLowerCase().replace(/-/g, ' ')} `)).toBe(code.replace(/-/g, ''))
    expect(new Set(Array.from({ length: 200 }, newInviteCode)).size).toBe(200)
  })

  it('tells the sign-in screen what this server allows', async () => {
    expect((await call(authConfig, 'GET', '/api/v1/auth/config')).json).toEqual({ login: true, registration: 'invite', first: false })
    process.env.REGISTRATION_OPEN = 'true'
    resetConfig()
    expect((await call(authConfig, 'GET', '/api/v1/auth/config')).json.registration).toBe('open')
  })

  it('a closed server lets nobody in without a code, or with a made-up one', async () => {
    const none = await signUp('nocode@example.test')
    expect(none.status).toBe(403)
    expect(none.json.error.code).toBe('invite_required')
    const wrong = await signUp('wrong@example.test', 'ABCD-EFGH-JKMN')
    expect(wrong.status).toBe(403)
    expect(wrong.json.error.code).toBe('invite_invalid')
    expect((await signUp('junk@example.test', "' or 1=1 --")).json.error.code).toBe('invite_invalid')
    const rows = await h.db.select({ id: users.id }).from(users)
    expect(rows).toHaveLength(1)
  })

  it('only the admin makes, sees and removes invites', async () => {
    const made = await newCode('Nik')
    const guest = await signUp('guest1@example.test', made.code)
    expect(guest.status).toBe(201)
    expect(guest.json.user.role).toBe('user')
    const cookie = cookieFrom(guest)
    expect((await call(createRoute, 'POST', '/x', { cookie, body: {} })).status).toBe(403)
    expect((await call(listRoute, 'GET', '/x', { cookie })).status).toBe(403)
    expect((await call(revokeRoute, 'DELETE', '/x', { cookie, params: { id: made.id } })).status).toBe(403)
    expect((await call(createRoute, 'POST', '/x', { body: {} })).status).toBe(401)
  })

  it('a code works exactly once, and the list says who used it', async () => {
    const made = await newCode('Mia')
    expect(made.link).toContain(`/register?invite=${made.code}`)
    expect(new Date(made.expiresAt).getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000)
    // typed in lower case without dashes: still the same code
    const first = await signUp('mia@example.test', made.code.toLowerCase().replace(/-/g, ''))
    expect(first.status).toBe(201)
    const again = await signUp('mia2@example.test', made.code)
    expect(again.status).toBe(403)
    expect(again.json.error.code).toBe('invite_invalid')
    const list = (await call(listRoute, 'GET', '/x', { cookie: admin })).json
    const row = list.items.find((i: { id: string }) => i.id === made.id)
    expect(row).toMatchObject({ note: 'Mia', state: 'used', usedBy: 'Guest' })
    expect(JSON.stringify(list)).not.toContain(made.code)
    // the database never holds the code itself
    const stored = await h.db.select().from(invites).where(eq(invites.id, made.id))
    expect(stored[0].codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(stored)).not.toContain(made.code.replace(/-/g, ''))
  })

  it('a failed sign-up does not burn the code', async () => {
    const made = await newCode()
    // the email is taken: no account, so the code must still work
    expect((await signUp('owner@example.test', made.code)).status).toBe(409)
    expect((await call(register, 'POST', '/x', { body: { email: 'weak@example.test', password: 'short', displayName: 'X', invite: made.code } })).status).toBe(400)
    expect((await signUp('second-try@example.test', made.code)).status).toBe(201)
  })

  it('two people racing for one code: one account', async () => {
    const made = await newCode()
    const results = await Promise.allSettled([
      createAccount(h.db, { email: 'race-a@example.test', displayName: 'A', passwordHash: null, invite: made.code }),
      createAccount(h.db, { email: 'race-b@example.test', displayName: 'B', passwordHash: null, invite: made.code }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const made2 = await h.db.select({ email: users.email }).from(users)
    expect(made2.filter((u) => u.email.startsWith('race-'))).toHaveLength(1)
  })

  it('an old or removed code is dead', async () => {
    const old = await createInvite(h.db, null, { days: 1 }, new Date(Date.now() - 2 * 86_400_000))
    expect((await signUp('late@example.test', old.code)).json.error.code).toBe('invite_invalid')
    await expect(claimInvite(h.db, old.code)).rejects.toMatchObject({ code: 'invite_invalid' })
    const made = await newCode('gone')
    expect((await call(revokeRoute, 'DELETE', '/x', { cookie: admin, params: { id: made.id } })).status).toBe(200)
    expect((await signUp('revoked@example.test', made.code)).json.error.code).toBe('invite_invalid')
    // expired invites drop out of the list, and a used one cannot be removed
    const list = (await call(listRoute, 'GET', '/x', { cookie: admin })).json
    expect(list.items.some((i: { id: string }) => i.id === old.id || i.id === made.id)).toBe(false)
    const used = list.items.find((i: { state: string }) => i.state === 'used')
    expect((await call(revokeRoute, 'DELETE', '/x', { cookie: admin, params: { id: used.id } })).status).toBe(404)
    expect((await call(revokeRoute, 'DELETE', '/x', { cookie: admin, params: { id: 'not-a-uuid' } })).status).toBe(404)
  })

  it('passkey sign-up needs the code too, before a passkey is made', async () => {
    const body = { email: 'pk@example.test', displayName: 'PK' }
    expect((await call(passkeyOptions, 'POST', '/x', { body })).json.error.code).toBe('invite_required')
    expect((await call(passkeyOptions, 'POST', '/x', { body: { ...body, invite: 'ABCD-EFGH-JKMN' } })).json.error.code).toBe('invite_invalid')
    const made = await newCode()
    const ok = await call(passkeyOptions, 'POST', '/x', { body: { ...body, invite: made.code } })
    expect(ok.status).toBe(200)
    expect(ok.json.cid).toBeTruthy()
    // asking for options uses nothing up
    expect((await signUp('after-pk@example.test', made.code)).status).toBe(201)
  })

  it('guessing codes runs into the sign-up limit', async () => {
    let last = 0
    for (let i = 0; i < 8; i++) last = (await signUp(`guess${i}@example.test`, 'ZZZZ-ZZZZ-ZZZZ')).status
    expect(last).toBe(429)
  })

  it('an open server ignores codes and needs none', async () => {
    process.env.REGISTRATION_OPEN = 'true'
    resetConfig()
    expect((await signUp('open1@example.test')).status).toBe(201)
    expect((await signUp('open2@example.test', 'whatever')).status).toBe(201)
  })
})
