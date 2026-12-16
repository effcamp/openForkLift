// A toast that wraps (the Coach's refusal of an http:// address runs to four lines) drew as a
// circle about 170 by 230 CSS px over the list and the button under it: its corners were a pill's
// 99px on a box that tall, and the box only ever got half the screen's width to wrap in (Android
// QA, v1.3.9). One line still has to read as a pill.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
const rule = css.match(/\n#toast\{([^}]*)\}/)[1]
const px = v => {
  const token = v.match(/^var\((--[\w-]+)\)$/)
  const value = token ? css.match(new RegExp(`${token[1]}:\\s*([^;]+);`))[1].trim() : v
  return parseFloat(value)
}

describe('the toast', () => {
  it('rounds its corners like a pill on one line, not like a circle on four', () => {
    const radius = px(rule.match(/border-radius:([^;]+);/)[1].trim())
    const pad = parseFloat(rule.match(/padding:(\d+)px/)[1])
    // the type scale is in rem (redesign 1.4.5, P1): 1rem is 16 CSS px at the default text size
    const fs = px(rule.match(/font-size:([^;]+);/)[1].trim())
    const size = /font-size:var\(--fs-/.test(rule) ? fs * 16 : fs
    const oneLine = 2 * pad + size * 1.29   // body line-height
    expect(radius).toBeGreaterThanOrEqual(oneLine / 2)   // one line: fully rounded ends
    expect(radius).toBeLessThanOrEqual(oneLine / 2 + 4)  // four lines: a box with round corners
  })

  // left:50% leaves a box without a width half the screen to wrap in: the same message stood as
  // a column about 206 CSS px wide and as tall.
  it('wraps a long message across the screen, not in half of it', () => {
    expect(rule).toMatch(/left:50%/)
    expect(rule).toMatch(/width:max-content;max-width:88vw/)
  })

  // The screenshot offer sits at the top; during a rest, the rest bar's rule gave it a bottom as
  // well, and it covered the whole screen (#340).
  it('lets go of the bottom edge when it sits at the top, in every state of the page', () => {
    const rules = [...css.matchAll(/\n([^\n{}]*#toast(?:\.at-top)?(?:,[^\n{}]*)?)\{([^}]*)\}/g)]
    const bottoms = rules.filter(r => /(^|;)bottom:calc/.test(r[2]) && r[1] !== '#toast')
    expect(bottoms.length).toBeGreaterThan(1)
    const top = rules.find(r => r[1].includes('.at-top'))
    expect(top[2]).toMatch(/bottom:auto/)
    for (const b of bottoms) expect(top[1].split(',')).toContain(b[1] + '.at-top')
  })
})
