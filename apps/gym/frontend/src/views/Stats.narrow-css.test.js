import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const strip = f => readFileSync(resolve(process.cwd(), f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (css, sel) => css.match(new RegExp('(^|})\\s*' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}'))?.[2] || ''

// The middle fatigue zone's name was cut to an ellipsis on a 320px phone (checked in Chrome).
describe('The fatigue bar on a narrow phone', () => {
  const css = strip('src/index.css')
  it('the fatigue zone names are never clipped', () => {
    const z = rule(css, '.fzones .z')
    expect(z).toBeTruthy()
    expect(z).not.toMatch(/overflow:hidden|text-overflow/)
  })
})
