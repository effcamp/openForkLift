import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { call, cookieFrom, freshDb, signUp } from '../helpers'
import { SoftPasskey } from '../webauthn-soft'
import { POST as signupOptions } from '@/app/api/v1/auth/passkey/register/options/route'
import { POST as signup } from '@/app/api/v1/auth/passkey/register/route'
import { POST as loginOptions } from '@/app/api/v1/auth/passkey/options/route'
import { POST as loginPasskey } from '@/app/api/v1/auth/passkey/route'
import { POST as passwordLogin } from '@/app/api/v1/auth/login/route'
import { GET as list, POST as add } from '@/app/api/v1/me/passkeys/route'
import { POST as addOptions } from '@/app/api/v1/me/passkeys/options/route'
import { DELETE as remove, PATCH as rename } from '@/app/api/v1/me/passkeys/[id]/route'
import { POST as changePassword } from '@/app/api/v1/me/password/route'
import { DELETE as deleteMe, GET as me } from '@/app/api/v1/me/route'
import { POST as createToken } from '@/app/api/v1/me/tokens/route'
import { clearChallenges } from '@/modules/account/passkeys'
import { resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
beforeAll(async () => {
  h = await freshDb()
  await signUp('admin') // the first account is the admin; the ones below are ordinary users
})
afterAll(() => h.close())
beforeEach(() => resetRateLimits())

async function passkeySignup(email: string, key = new SoftPasskey()) {
  const o = await call(signupOptions, 'POST', '/x', { body: { email, displayName: 'Pia' } })
  expect(o.status).toBe(200)
  const r = await call(signup, 'POST', '/x', { body: { cid: o.json.cid, credential: key.create(o.json.options) } })
  return { r, key, cookie: cookieFrom(r) }
}
async function passkeyLogin(key: SoftPasskey, opts: { origin?: string } = {}) {
  const o = await call(loginOptions, 'POST', '/x', { body: {} })
  return call(loginPasskey, 'POST', '/x', { body: { cid: o.json.cid, credential: key.get(o.json.options, opts) } })
}

describe('passkey sign-up and sign-in', () => {
  it('creates an account with only a passkey and signs it in, straight to setup', async () => {
    const { r, cookie } = await passkeySignup('pia@example.test')
    expect(r.status).toBe(201)
    expect(r.json.user.role).toBe('user')
    expect(r.headers.getSetCookie().some((c) => c.startsWith('on_setup=1;'))).toBe(true)
    expect((await call(me, 'GET', '/x', { cookie })).json.user.email).toBe('pia@example.test')
    // there is no password to guess
    const pw = await call(passwordLogin, 'POST', '/x', { body: { email: 'pia@example.test', password: '' } })
    expect(pw.status).toBe(401)
  })

  it('signs in with the passkey alone, no email typed', async () => {
    const { key } = await passkeySignup('sam@example.test')
    const r = await passkeyLogin(key)
    expect(r.status).toBe(200)
    expect(r.json.user.email).toBe('sam@example.test')
    expect(cookieFrom(r)).toMatch(/^on_session=/)
  })

  it('refuses another origin, a reused challenge and an unknown passkey', async () => {
    const { key } = await passkeySignup('eve-target@example.test')
    expect((await passkeyLogin(key, { origin: 'https://evil.example' })).status).toBe(400)
    const o = await call(loginOptions, 'POST', '/x', { body: {} })
    const assertion = key.get(o.json.options)
    expect((await call(loginPasskey, 'POST', '/x', { body: { cid: o.json.cid, credential: assertion } })).status).toBe(200)
    const again = await call(loginPasskey, 'POST', '/x', { body: { cid: o.json.cid, credential: assertion } })
    expect(again.json.error.code).toBe('challenge_expired')
    const stranger = await passkeyLogin(new SoftPasskey())
    expect(stranger.status).toBe(404)
  })

  it('will not take an email that is already used', async () => {
    const o = await call(signupOptions, 'POST', '/x', { body: { email: 'pia@example.test', displayName: 'Copy' } })
    expect(o.status).toBe(409)
  })

  it('expired challenges are gone', async () => {
    const o = await call(signupOptions, 'POST', '/x', { body: { email: 'late@example.test', displayName: 'Late' } })
    clearChallenges()
    const r = await call(signup, 'POST', '/x', { body: { cid: o.json.cid, credential: new SoftPasskey().create(o.json.options) } })
    expect(r.status).toBe(400)
  })
})

describe('managing passkeys', () => {
  it('a password account adds a passkey and then signs in with it', async () => {
    const u = await signUp('pw')
    const o = await call(addOptions, 'POST', '/x', { cookie: u.cookie })
    const key = new SoftPasskey()
    const r = await call(add, 'POST', '/x', { cookie: u.cookie, body: { cid: o.json.cid, credential: key.create(o.json.options), name: 'Phone‮gnp.exe' } })
    expect(r.status).toBe(201)
    expect(r.json.passkey.name).toBe('Phonegnp.exe') // invisible direction tricks removed
    const l = await call(list, 'GET', '/x', { cookie: u.cookie })
    expect(l.json).toMatchObject({ hasPassword: true, items: [{ name: 'Phonegnp.exe' }] })
    expect((await passkeyLogin(key)).json.user.id).toBe(u.id)
    // with a password left, even the only passkey can go
    expect((await call(remove, 'DELETE', '/x', { cookie: u.cookie, params: { id: key.credentialId } })).status).toBe(200)
  })

  it('never removes the last way in, renames, and lets a passkey-only account set a password', async () => {
    const { key, cookie } = await passkeySignup('only@example.test')
    const id = key.credentialId
    expect((await call(rename, 'PATCH', '/x', { cookie, params: { id }, body: { name: '  Laptop  ' } })).status).toBe(200)
    expect((await call(list, 'GET', '/x', { cookie })).json).toMatchObject({ hasPassword: false, items: [{ name: 'Laptop' }] })
    const last = await call(remove, 'DELETE', '/x', { cookie, params: { id } })
    expect(last.status).toBe(409)
    expect(last.json.error.code).toBe('last_way_in')
    // the first password needs no current one
    expect((await call(changePassword, 'POST', '/x', { cookie, body: { next: 'a brand new password' } })).status).toBe(200)
    expect((await call(passwordLogin, 'POST', '/x', { body: { email: 'only@example.test', password: 'a brand new password' } })).status).toBe(200)
    expect((await call(remove, 'DELETE', '/x', { cookie, params: { id } })).status).toBe(200)
  })

  it('cannot touch someone else\'s passkey, and API tokens cannot manage passkeys', async () => {
    const a = await passkeySignup('a@example.test')
    const b = await signUp('b')
    expect((await call(remove, 'DELETE', '/x', { cookie: b.cookie, params: { id: a.key.credentialId } })).status).toBe(404)
    const tok = await call(createToken, 'POST', '/x', { cookie: b.cookie, body: { name: 'reader', scopes: ['summary:read'] } })
    expect(tok.status).toBe(201)
    const bearer = { authorization: `Bearer ${tok.json.token}` }
    expect((await call(addOptions, 'POST', '/x', { headers: bearer })).status).toBe(403)
    expect((await call(list, 'GET', '/x', { headers: bearer })).status).toBe(403)
  })

  it('a passkey-only account confirms deletion with a passkey tap', async () => {
    const { key, cookie } = await passkeySignup('bye@example.test')
    expect((await call(deleteMe, 'DELETE', '/x', { cookie, body: { password: '' } })).status).toBe(401)
    // someone else's passkey is no proof
    const other = await passkeySignup('other@example.test')
    const o1 = await call(loginOptions, 'POST', '/x', { body: {} })
    expect((await call(deleteMe, 'DELETE', '/x', { cookie, body: { passkey: { cid: o1.json.cid, credential: other.key.get(o1.json.options) } } })).status).toBe(401)
    const o2 = await call(loginOptions, 'POST', '/x', { body: {} })
    expect((await call(deleteMe, 'DELETE', '/x', { cookie, body: { passkey: { cid: o2.json.cid, credential: key.get(o2.json.options) } } })).status).toBe(200)
    expect((await passkeyLogin(key)).status).toBe(404)
  })
})
