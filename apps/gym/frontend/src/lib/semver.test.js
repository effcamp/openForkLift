// lib/semver.js: the version order What's new reads (lib/whats-new.js).
import { describe, expect, it } from 'vitest'
import { compareSemver } from './semver.js'

describe('compareSemver', () => {
  it('orders by major, minor, then patch', () => {
    expect(compareSemver('1.3.0', '1.2.11')).toBe(1)
    expect(compareSemver('1.2.11', '1.3.0')).toBe(-1)
    expect(compareSemver('2.0.0', '1.9.9')).toBe(1)
    expect(compareSemver('1.4.6', '1.4.6')).toBe(0)
  })
  it('ignores a leading v and build metadata', () => {
    expect(compareSemver('v1.3.8', '1.3.8')).toBe(0)
    expect(compareSemver('1.3.8+2026-09-18.2', '1.3.8')).toBe(0)
    expect(compareSemver('1.3.9', '1.3.8+2026-09-18.2')).toBe(1)
  })
  it('reads a missing part as 0', () => {
    expect(compareSemver('1.4', '1.4.0')).toBe(0)
  })
})
