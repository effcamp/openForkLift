// Bug bash 2026-12-22: at 360 px the tick circle of a left/right set with the RIR column on was cut off, by the 8 px
// the tick stands clear by; at larger text also at 412 px. No layout in these tests, so the rules are read as text.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('the tick of a left/right set with an effort column', () => {
  it('gives its distance back on a narrow phone, and the header with it', () => {
    expect(css).toMatch(/@media \(max-width:373px\)\{\s*\.setrow\.side\.eff3>\.chk,\.sethead\.per-side\.eff3>\.ck-sp:last-child\{margin-inline-start:2px\}/)
    expect(css).toMatch(/@media \(min-width:360px\) and \(max-width:367px\)\{\s*\.setrow\.side \.effcell,\.setrow\.side \.effcell-stp,\.sethead\.per-side \.eff-sp\{min-width:56px\}/)
  })
  it('keeps its place when larger text widens the numbers', () => {
    expect(css).toContain('.setrow.side.eff3 .stp:not(.plain),.sethead.per-side.eff3:not(.plain) .w-sp,.sethead.per-side.eff3:not(.plain) .r-sp{--btn-floor:min(18px, calc(18px - (var(--num-k) - 1) * 20px))}')
  })
})
