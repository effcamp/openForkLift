import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { call, cookieFrom, freshDb } from '../helpers'
import { POST as register } from '@/app/api/v1/auth/register/route'
import { POST as login } from '@/app/api/v1/auth/login/route'
import { GET as authConfig } from '@/app/api/v1/auth/config/route'
import { GET as me, PATCH as patchMe } from '@/app/api/v1/me/route'
import { POST as createInviteRoute } from '@/app/api/v1/admin/invites/route'
import { users } from '@/db/schema'
import { LOCAL_EMAIL, resetLocalUser } from '@/modules/account/local'
import { proxy } from '@/proxy'
import { resetConfig } from '@/server/config'
import { resetRateLimits } from '@/server/ratelimit'

const off = () => {
  process.env.LOGIN_REQUIRED = 'false'
  resetConfig()
}
const on = () => {
  delete process.env.LOGIN_REQUIRED
  resetConfig()
}
beforeEach(() => {
  resetRateLimits()
  resetLocalUser()
})
afterEach(on)

describe('sign-in is on unless the operator turns it off', () => {
  let h: Awaited<ReturnType<typeof freshDb>>
  beforeAll(async () => {
    h = await freshDb()
  })
  afterAll(() => h.close())

  it('by default nobody gets in without a session', async () => {
    expect((await call(me, 'GET', '/api/v1/me')).status).toBe(401)
    expect((await call(authConfig, 'GET', '/x')).json).toEqual({ login: true, registration: 'open', first: true })
    expect(await h.db.select().from(users)).toHaveLength(0)
  })

  it('only a clear "off" turns it off', async () => {
    for (const v of ['', 'true', '1', 'yes', 'on', 'TRUE']) {
      process.env.LOGIN_REQUIRED = v
      resetConfig()
      expect((await call(me, 'GET', '/api/v1/me')).status, `LOGIN_REQUIRED=${v}`).toBe(401)
    }
  })
})

describe('LOGIN_REQUIRED=false on a fresh server', () => {
  let h: Awaited<ReturnType<typeof freshDb>>
  beforeAll(async () => {
    h = await freshDb()
  })
  afterAll(() => h.close())

  it('makes one local user on the first request and keeps using it', async () => {
    off()
    const a = await call(me, 'GET', '/api/v1/me')
    expect(a.status).toBe(200)
    expect(a.json.user).toMatchObject({ email: LOCAL_EMAIL, role: 'admin' })
    expect(a.json.user.passwordHash).toBeUndefined()
    resetLocalUser()
    const [b, c] = await Promise.all([call(me, 'GET', '/api/v1/me'), call(me, 'GET', '/api/v1/me')])
    expect(b.json.user.id).toBe(a.json.user.id)
    expect(c.json.user.id).toBe(a.json.user.id)
    expect(await h.db.select().from(users)).toHaveLength(1)
    // writes work without a cookie too
    const p = await call(patchMe, 'PATCH', '/api/v1/me', { body: { displayName: 'Me' } })
    expect(p.json.user.displayName).toBe('Me')
  })

  it('takes no sign-ups and nobody can sign in to the local user', async () => {
    off()
    expect((await call(authConfig, 'GET', '/x')).json).toEqual({ login: false, registration: 'closed', first: false })
    const r = await call(register, 'POST', '/x', { body: { email: 'new@example.test', password: 'long enough pw', displayName: 'New' } })
    expect(r.status).toBe(403)
    expect(r.json.error.code).toBe('registration_closed')
    expect((await call(login, 'POST', '/x', { body: { email: LOCAL_EMAIL, password: '' } })).status).toBe(401)
    expect((await call(login, 'POST', '/x', { body: { email: LOCAL_EMAIL, password: 'anything at all' } })).status).toBe(401)
  })

  it('still refuses cross-site writes and bad tokens', async () => {
    off()
    const evil = await call(patchMe, 'PATCH', '/api/v1/me', { body: { displayName: 'Evil' }, headers: { origin: 'https://evil.example', host: 'localhost' } })
    expect(evil.status).toBe(403)
    expect((await call(me, 'GET', '/api/v1/me', { headers: { authorization: 'Bearer nope' } })).status).toBe(401)
  })

  it('turning sign-in back on locks the door again', async () => {
    on()
    expect((await call(me, 'GET', '/api/v1/me')).status).toBe(401)
  })
})

describe('LOGIN_REQUIRED=false on a server that already has accounts', () => {
  let h: Awaited<ReturnType<typeof freshDb>>
  let guest: string
  let adminId: string
  beforeAll(async () => {
    h = await freshDb()
    on()
    const a = await call(register, 'POST', '/x', { body: { email: 'owner@example.test', password: 'long enough pw', displayName: 'Owner' } })
    adminId = a.json.user.id
    const b = await call(register, 'POST', '/x', { body: { email: 'guest@example.test', password: 'long enough pw', displayName: 'Guest' } })
    guest = cookieFrom(b)
  })
  afterAll(() => h.close())

  it('the first admin is "you", and no new account appears', async () => {
    off()
    const r = await call(me, 'GET', '/api/v1/me')
    expect(r.json.user.id).toBe(adminId)
    expect(await h.db.select().from(users)).toHaveLength(2)
  })

  it('a session cookie that is still valid keeps its own account', async () => {
    off()
    expect((await call(me, 'GET', '/api/v1/me', { cookie: guest })).json.user.email).toBe('guest@example.test')
    // and a stale one falls back to the local user instead of an error
    expect((await call(me, 'GET', '/api/v1/me', { cookie: 'on_session=stale' })).json.user.id).toBe(adminId)
  })

  it('with sign-in on, the same requests are refused', async () => {
    on()
    expect((await call(me, 'GET', '/api/v1/me', { cookie: 'on_session=stale' })).status).toBe(401)
    expect((await call(createInviteRoute, 'POST', '/x', { body: {} })).status).toBe(401)
  })
})

describe('the proxy', () => {
  const go = (path: string, cookie?: string) => proxy(new NextRequest(`http://localhost${path}`, cookie ? { headers: { cookie } } : undefined))
  const to = (res: Response) => (res.headers.get('location') ? new URL(res.headers.get('location')!).pathname : null)

  it('sends signed-out visitors to the sign-in page when sign-in is on', () => {
    on()
    expect(to(go('/'))).toBe('/login')
    expect(to(go('/settings'))).toBe('/login')
    expect(to(go('/login'))).toBeNull()
    expect(to(go('/register'))).toBeNull()
    expect(to(go('/', 'on_session=x'))).toBeNull()
  })

  it('lets everyone straight in when sign-in is off, and has no use for the sign-in pages', () => {
    off()
    expect(to(go('/'))).toBeNull()
    expect(to(go('/settings/account'))).toBeNull()
    expect(to(go('/login'))).toBe('/')
    expect(to(go('/register'))).toBe('/')
    expect(to(go('/privacy'))).toBeNull()
  })
})
