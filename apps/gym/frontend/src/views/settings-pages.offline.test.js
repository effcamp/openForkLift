// openGym Offline (lib/build-caps.js) in Settings: nothing that needs a network is a page or a
// search hit, and the network log is there in the phone app only.
import { describe, expect, it } from 'vitest'
import { pageVisible } from './settings-pages.js'

const tr = s => s
const phone = { mobile: true, android: true, mod: () => true, user: null }
const offline = { ...phone, offline: true }

describe('Settings in ForkLift Offline', () => {
  it('has no Zepp or token pages, and keeps the network log', () => {
    expect(pageVisible('zepp', offline)).toBe(false)
    expect(pageVisible('api-tokens', { ...offline, user: { id: 'u' }, apiTokens: true })).toBe(false)
    expect(pageVisible('network', offline)).toBe(true)
    expect(pageVisible('network', phone)).toBe(true)
    expect(pageVisible('network', { mobile: false })).toBe(false)
  })

})
