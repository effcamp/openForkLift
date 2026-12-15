/** navigator.connection, where the browser has it. */
interface NavLike {
  onLine?: boolean
  connection?: { saveData?: boolean; type?: string; effectiveType?: string }
}

/** Whether the connection is one to spend a few megabytes on without asking. */
export function prefetchAllowed(nav: NavLike | null | undefined = globalThis.navigator): boolean {
  if (!nav || nav.onLine === false) return false
  const c = nav.connection
  if (!c) return true
  if (c.saveData) return false
  if (c.type === 'cellular') return false
  if (/(^|-)2g$/.test(c.effectiveType || '')) return false
  return true
}
