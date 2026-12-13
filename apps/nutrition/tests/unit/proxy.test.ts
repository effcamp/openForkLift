import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'

const req = (path: string, cookie = '') => new NextRequest(new URL(path, 'http://localhost'), { headers: cookie ? { cookie } : {} })
const target = (r: Response) => r.headers.get('location')

describe('proxy', () => {
  it('sends signed-out visitors to sign in', () => {
    expect(target(proxy(req('/stats')))).toBe('http://localhost/login?next=%2Fstats')
    expect(target(proxy(req('/login')))).toBeNull()
  })
  it('sends a new account to the setup survey before any screen renders (B8)', () => {
    expect(target(proxy(req('/', 'on_session=x; on_setup=1')))).toBe('http://localhost/welcome')
    expect(target(proxy(req('/welcome', 'on_session=x; on_setup=1')))).toBeNull()
    expect(target(proxy(req('/', 'on_session=x; on_setup=')))).toBeNull()
    expect(target(proxy(req('/', 'on_session=x')))).toBeNull()
  })
})
