// @vitest-environment happy-dom
// The trail of a problem report (lib/trail.ts): what it names, and what it must never hold.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '@forklift/core/i18n'
import { _resetTrail, cleanRoute, errorText, note, noteRequest, scrub, tapText, trail } from './trail.ts'

beforeEach(() => _resetTrail())
const texts = () => trail().map(l => l.text)

describe('a tap', () => {
  const tap = (html: string, at = '*') => {
    document.body.innerHTML = html
    return tapText(document.body.querySelector(at))
  }
  it('is named by the words the app wrote', () => {
    t('Scan a nutrition label')
    expect(tap('<button class="row big"><i></i><b>Scan a nutrition label</b></button>', 'i')).toBe(
      'tap button.row "Scan a nutrition label"'
    )
    t('Close')
    expect(tap('<button aria-label="Close"><svg></svg></button>')).toBe('tap button "Close"')
  })
  it('says nothing of what is the person’s: a food, a note, a number', () => {
    t('{0} kg', 82.5)
    for (const own of ['Peanut butter', '82.5 kg', 'my knee hurts'])
      expect(tap(`<button class="item">${own}</button>`)).toBe('tap button.item')
    expect(tap('<input value="secret" aria-label="Secret plan">')).toBe('tap input')
  })
  it('outside anything tappable is not kept', () => {
    expect(tap('<p>text</p>')).toBeNull()
  })
})

it('scrubs addresses, tokens, e-mails and what JSON.parse quotes', () => {
  expect(scrub('GET https://gym.home.example:8443/api/x?token=abc failed', 'https://localhost')).toBe(
    'GET <server>/api/x failed'
  )
  expect(scrub('at f (https://localhost/assets/index-a1.js:1:20)', 'https://localhost')).toBe(
    'at f (/assets/index-a1.js:1:20)'
  )
  expect(scrub('me@example.com at 192.0.2.7, Bearer abc')).toBe('<email> at <ip>, Bearer <token>')
  expect(scrub('Failed to connect to gym.home.example/192.0.2.7:443')).toBe('Failed to connect to <server>')
  expect(scrub('Unable to resolve host "gym.home.example": No address')).toBe(
    'Unable to resolve host <server>: No address'
  )
  expect(scrub('Chrome/143.0.0.0 Mobile')).toBe('Chrome/143.0.0.0 Mobile')
  expect(scrub('gym.home.example/192.0.2.7 refused')).toBe('gym.home.example/<ip> refused')
  expect(scrub('fls_0123456789abcdefghijABCDEFGHIJ')).toBe('<id>')
  expect(scrub(`Unexpected token 'w', "weight 82"... is not valid JSON`)).toBe(
    "Unexpected token 'w', <text> is not valid JSON"
  )
})

it('a route keeps the screen and the names of what was asked, not the values', () => {
  expect(cleanRoute('/food/add', '?q=peanut butter&date=2026-12-15')).toBe('/food/add?q&date')
  expect(cleanRoute('/food/barcode/0628915123456')).toBe('/food/barcode/<id>')
  expect(cleanRoute('/plan/r/k3j2')).toBe('/plan/r/k3j2')
})

it('an error is its message and the top of its stack; an object is not written out', () => {
  expect(errorText(new TypeError('x is not a function'))).toMatch(/^TypeError: x is not a function at /)
  expect(errorText({ weight: 82 })).toBe('an object')
  expect(errorText({ code: 'E1', message: 'no window', data: { w: 82 } })).toBe('E1 no window')
  expect(errorText(82)).toBe('number')
})

it('requests keep path, status and time; repeats are one line; the oldest go first', () => {
  noteRequest('GET', '/api/trpc/food.day?input=%7B%22date%22%7D', 200, 12.4)
  noteRequest('POST', '/api/trpc/food.diary.day,food.targets.current?batch=1', null, 20000)
  noteRequest('GET', '/api/media/' + 'a1'.repeat(32), 404, 3)
  expect(texts()).toEqual([
    'GET /api/trpc/food.day 200 12 ms',
    'POST /api/trpc/food.diary.day,food.targets.current no answer 20000 ms',
    'GET /api/media/<id> 404 3 ms'
  ])
  note('online', 5)
  note('online', 9)
  expect(trail().at(-1)).toEqual({ at: 9, text: 'online' })
  for (let i = 0; i < 200; i++) note('line ' + i)
  expect(trail()).toHaveLength(150)
  expect(texts().at(-1)).toBe('line 199')
})

it('is still there after the app was killed', async () => {
  vi.resetModules()
  const first = await import('./trail.ts')
  first.startTrail()
  first.note('opening the camera')
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
  vi.resetModules()
  const second = await import('./trail.ts')
  second.startTrail()
  const after = second.trail().map(l => l.text)
  expect(after.slice(-3)).toEqual(['opening the camera', 'app to the background', '--- app started ---'])
})
