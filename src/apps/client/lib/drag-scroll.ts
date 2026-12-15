// Scrolling a list while a row is dragged to its edge (shared by lib/use-list-reorder.ts and the
// routine editor's superset-aware drag): the nearest scrollable parent, and how far to scroll it
// this frame for a pointer at `clientY` (faster the closer it is to the edge).
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value))

const isWindow = (h: HTMLElement | Window): h is Window => h === window

export function scrollHostFor(node: Element): HTMLElement | Window {
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const overflowY = window.getComputedStyle(parent).overflowY
    if (/(auto|scroll)/.test(overflowY) && parent.scrollHeight > parent.clientHeight) return parent
  }
  return window
}

export function autoScrollStep(host: HTMLElement | Window, clientY: number): number {
  const edge = 64
  const maxStep = 14
  let top: number, bottom: number, scrollTop: number, maxScroll: number
  if (isWindow(host)) {
    const root = document.scrollingElement ?? document.documentElement
    top = window.visualViewport?.offsetTop || 0
    bottom = top + (window.visualViewport?.height || window.innerHeight || root.clientHeight)
    scrollTop = window.scrollY || root.scrollTop || 0
    maxScroll = Math.max(root.scrollHeight, document.body?.scrollHeight || 0) - (bottom - top)
  } else {
    const rect = host.getBoundingClientRect()
    top = rect.top
    bottom = rect.bottom
    scrollTop = host.scrollTop
    maxScroll = host.scrollHeight - host.clientHeight
  }
  if (clientY < top + edge && scrollTop > 0) return -Math.ceil(maxStep * clamp((top + edge - clientY) / edge, 0, 1))
  if (clientY > bottom - edge && scrollTop < maxScroll)
    return Math.ceil(maxStep * clamp((clientY - bottom + edge) / edge, 0, 1))
  return 0
}
