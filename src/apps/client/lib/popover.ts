// Where a popover menu goes (components/Modals.tsx): under the button that opened it, its end edge on
// the button's, or above it when there is no room below. Always whole on the screen.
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
  const below = button.bottom + GAP
  const fits = below + menu.height <= screen.height - EDGE
  const top = fits ? below : button.top - GAP - menu.height
  const left = rtl ? button.left : button.right - menu.width
  const within = (v: number, size: number, room: number) => Math.max(EDGE, Math.min(v, room - EDGE - size))
  return { top: within(top, menu.height, screen.height), left: within(left, menu.width, screen.width) }
}
