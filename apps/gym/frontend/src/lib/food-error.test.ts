import { describe, expect, it } from 'vitest'
import { foodMessage } from './food-error.ts'

const fail = (status?: number, code?: string, message = 'Invalid input') =>
  Object.assign(new Error(message), { status, code })

describe('foodMessage', () => {
  it('says what the status means, never what the server wrote for developers', () => {
    expect(foodMessage(fail(401))).toMatch(/Sign in/)
    expect(foodMessage(fail(503, 'nutrition-not-ready'))).toMatch(/not available/)
    expect(foodMessage(fail(404, 'not_found'))).toMatch(/not there/)
    expect(foodMessage(fail(409, 'already_taken'))).toMatch(/did not take that/)
    expect(foodMessage(fail(400))).toMatch(/did not take that/)
    expect(foodMessage(fail(500))).toMatch(/went wrong/)
    expect(foodMessage(fail(502, 'fetch_failed'))).toMatch(/went wrong/)
  })
  it('says a server from before these calls does not have the diary', () => {
    expect(foodMessage(fail(404, 'no-trpc'))).toMatch(/not available/)
    expect(foodMessage(fail(404))).toMatch(/not available/)
  })
  it("keeps the app's own words for no server or no answer", () => {
    expect(foodMessage(fail(0, 'not-paired', 'This phone is not connected to a server.'))).toBe(
      'This phone is not connected to a server.'
    )
    expect(foodMessage(fail(undefined, 'timeout', 'The server did not answer in time.'))).toMatch(/in time/)
    expect(foodMessage(fail(undefined, undefined, 'Failed to fetch'))).toMatch(/Could not reach/)
  })
})
