// @vitest-environment happy-dom
// Own icons instead of system emoji ("is there any plan to replace system emojis like 🔥, medals
// and ❄️ with custom icons that match the rest of the app?"): every picture the app uses as UI is
// ForkLift's icon, and Settings → Icons → Emoji brings the emoji back for those who want them.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Glyph from './Glyph.tsx'
import { CLIENT, sourceFiles } from '../scripts/source-files.mjs'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const render = el => {
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(el))
  return host
}

describe('Glyph', () => {
  it('carries the icon and the emoji, one of which the stylesheet shows', () => {
    const h = render(<Glyph icon="flame" emoji="🔥" />)
    expect(h.querySelector('.glyph svg[data-icon="flame"]')).toBeTruthy()
    expect(h.querySelector('.glyph .glyph-e').textContent).toBe('🔥')
    expect(h.querySelector('.glyph').getAttribute('aria-hidden')).toBe('true')
    const css = readFileSync(resolve(process.cwd(), 'index.css'), 'utf8')
    expect(css).toMatch(/\.glyph-e\{display:none/)
    expect(css).toMatch(/:root\[data-icons="emoji"\] \.glyph-e\{display:inline\}/)
    expect(css).toMatch(/:root\[data-icons="emoji"\] \.glyph > svg\{display:none\}/)
  })

  it('names itself when it is all there is', () => {
    const h = render(<Glyph icon="flame" emoji="🔥" label="Warm-up" />)
    expect(h.querySelector('.glyph').getAttribute('aria-label')).toBe('Warm-up')
  })
})

// No emoji drawn as UI in the app's own screens: notifications (the system draws those), share
// text, and the words of a translation are left alone; a Glyph's emoji is the opt-in fallback.
describe('no system emoji in the app\'s UI', () => {
  const files = sourceFiles(/\.jsx$/).filter(f => !/^(exercise-desc|instr)\//.test(f))
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2744}\u{2B50}\u{2705}\u{21BB}]/u
  // What may still hold one: a Glyph's emoji= fallback, a t('…') key (its words), a comment.
  const allowed = line => /emoji=|glyph-e|svgEmoji\('|t\('[^']*[\u{1F300}-\u{1FAFF}]|MEDAL_EMOJI|\[\['\w+', '/u.test(line)
  const code = line => line.replace(/\/\*.*?\*\//g, '').replace(/(^|\s)\/\/.*$/, '').replace(/^\s*\*.*$/, '')
  it('only as the emoji fallback of a Glyph, a translated line or a comment', () => {
    const hits = []
    for (const f of files) {
      readFileSync(join(CLIENT, f), 'utf8').split('\n').forEach((l, i) => { if (EMOJI.test(code(l)) && !allowed(code(l))) hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 90)}`) })
    }
    expect(hits).toEqual([])
  })
})
