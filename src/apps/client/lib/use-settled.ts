import { useEffect, useState } from 'react'

/** `value` once it has stayed the same for `ms`: what is typed, when the typing pauses. `start` is
 * what it is until then. */
export function useSettled(value: string, ms: number, start = ''): string {
  const [settled, setSettled] = useState(start)
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return settled
}
