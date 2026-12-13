// The boot screen (src/lib/bootScreen.ts) and when it may leave (src/lib/client/boot.ts).
import { describe, expect, it } from 'vitest'
import { BOOT_BUILT_MS, BOOT_CSS, BOOT_MARKUP, BOOT_WAVE_DELAY_MS, BOOT_WAVE_MS } from '../../src/lib/bootScreen'
import { bootWait } from '../../src/lib/client/boot'

describe('boot screen', () => {
  it('has the kiwi, twelve seeds and a line for text', () => {
    expect(BOOT_MARKUP).toContain('id="boot"')
    expect(BOOT_MARKUP).toContain('id="boot-text"')
    expect(BOOT_MARKUP.match(/class="s s\d+"/g)).toHaveLength(12)
    expect(BOOT_CSS).toContain('prefers-reduced-motion')
    expect(BOOT_CSS).toContain('.reduce-motion #boot')
  })

  it('leaves once the kiwi is built, and only at the end of a wave', () => {
    expect(bootWait(100, false)).toBe(BOOT_BUILT_MS - 100)
    expect(bootWait(BOOT_WAVE_DELAY_MS, false)).toBe(0)
    expect(bootWait(BOOT_WAVE_DELAY_MS + BOOT_WAVE_MS - 300, false)).toBe(300)
    // far from the end of a wave: no waiting, the fade covers it
    expect(bootWait(BOOT_WAVE_DELAY_MS + 500, false)).toBe(0)
    expect(bootWait(BOOT_WAVE_DELAY_MS + BOOT_WAVE_MS + 50, false)).toBe(0)
  })

  it('leaves at once with less motion or no clock', () => {
    expect(bootWait(500, true)).toBe(0)
    expect(bootWait(NaN, false)).toBe(0)
  })
})
