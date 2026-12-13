import { describe, expect, it } from 'vitest'
import { deviceRows, signFace } from './device-link-status.js'

const run = over => deviceRows({ server: null, ...over })
const face = over => signFace(run(over))

describe('deviceRows: the sync server', () => {
  it('maps the server tones', () => {
    expect(run({ server: { tone: 'ok' } }).rows[0]).toMatchObject({ id: 'server', state: 'ok', warn: false })
    expect(run({ server: { tone: 'wait' } }).rows[0]).toMatchObject({ state: 'wait', warn: false })
    expect(run({ server: { tone: 'wait', waited: true, action: 'retry' } }).rows[0]).toMatchObject({ state: 'wait', warn: true, fix: 'server', action: 'retry' })
    expect(run({ server: { tone: 'off', action: 'retry', pending: true } }).rows[0].pending).toBe(true)
    for (const tone of ['off', 'bad']) expect(run({ server: { tone, action: 'retry' } }).rows[0]).toMatchObject({ state: 'offline', warn: true, fix: 'server', action: 'retry' })
    expect(run({ server: { tone: 'quiet' } }).rows).toEqual([])
    expect(run({ server: null }).rows).toEqual([])
  })
  it('rolls up to none, ok or warn, and never checks', () => {
    expect(run({}).overall).toBe('none')
    expect(run({ server: { tone: 'ok' } }).overall).toBe('ok')
    expect(run({ server: { tone: 'off' } }).overall).toBe('warn')
    expect(run({ server: { tone: 'ok' } }).checking).toBe(false)
  })
})

describe('signFace: the one symbol in the top bar', () => {
  it('the cloud, lit when synced and unlit while changes wait', () => {
    expect(face({ server: { tone: 'ok' } })).toMatchObject({ device: 'cloud', state: 'live' })
    expect(face({ server: { tone: 'wait' } })).toMatchObject({ device: 'cloud', state: 'delayed' })
  })
  it('a server in trouble', () => {
    expect(face({ server: { tone: 'off', action: 'retry' } })).toMatchObject({ device: 'cloud', state: 'trouble' })
  })
  it('nothing linked: a dim phone', () => {
    expect(face({})).toMatchObject({ device: 'phone', state: 'none' })
  })
})
