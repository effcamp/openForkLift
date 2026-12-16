import { describe, expect, it } from 'vitest'
import { popoverAt } from './popover.ts'

const screen = { width: 360, height: 780 }
const menu = { width: 220, height: 168 }
const button = (top: number, left = 306) => ({ top, bottom: top + 36, left, right: left + 36 })

describe('popoverAt', () => {
  it('hangs under its button, end edge on end edge', () => {
    expect(popoverAt(button(400), menu, screen)).toEqual({ top: 442, left: 122 })
  })
  it('ends at the bottom of the screen when there is no room below', () => {
    expect(popoverAt(button(650), menu, screen)).toEqual({ top: 604, left: 122 })
  })
  it('always ends there when it is long, wherever its button is', () => {
    const long = { width: 220, height: 448 }
    expect(popoverAt(button(500), long, screen).top).toBe(324)
    expect(popoverAt(button(110), long, screen).top).toBe(324)
  })
  it('stays on the screen', () => {
    expect(popoverAt(button(400, 10), menu, screen).left).toBe(8)
    expect(popoverAt(button(40), menu, { width: 360, height: 170 }).top).toBe(8)
  })
  it('starts at the button in a right-to-left language', () => {
    expect(popoverAt(button(400, 18), menu, screen, true)).toEqual({ top: 442, left: 18 })
  })
})
