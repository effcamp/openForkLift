// Where a popover menu goes (components/Modals.tsx): under the button that opened it, its end edge on
// the button's. With no room below it goes as low as the screen allows, over the button if need be,
// and a long menu always ends at the bottom of the screen: its rows are for a thumb, and growing up
// from the button put the first ones at the very top (issue #346).
const GAP = 6
const EDGE = 8

interface Size {
  width: number
  height: number
}

export function popoverAt(
  button: { top: number; bottom: number; left: number; right: number },
  menu: Size,
  screen: Size,
  rtl = false
): { top: number; left: number } {
  const left = rtl ? button.left : button.right - menu.width
  const within = (v: number, size: number, room: number) => Math.max(EDGE, Math.min(v, room - EDGE - size))
  const long = menu.height > screen.height / 2
  return {
    top: within(long ? screen.height : button.bottom + GAP, menu.height, screen.height),
    left: within(left, menu.width, screen.width)
  }
}
