// Every unit folds to one line, supersets as one (#241, #340). In a running workout the current
// one is open and the rest are folded until you open them; a saved or past workout, where you
// came to change the numbers, starts with all of them open. What you opened or folded by hand
// is this screen's own memory, kept by the unit's exercises, so it follows a move. The current
// unit always starts open: whatever was chosen for it before is dropped as the marker arrives.
import { useState } from 'react'
import type { Session } from './session.ts'

export interface Folding {
  isOpen: (key: string) => boolean
  /** Opens or folds these units (Session.unitKeys). */
  setOpen: (keys: string[], open: boolean) => void
  /** The folded units' keys. */
  folded: string[]
}

export function useFolding({ A, editing, unitKeys, units, cur }: Session): Folding {
  const folding = !editing && !A.backfill
  const curKey = unitKeys[units.findIndex(u => u.includes(cur))] ?? ''
  const [foldState, setFoldState] = useState(() => ({ cur: curKey, open: new Map<string, boolean>() }))
  if (foldState.cur !== curKey) {
    const open = new Map(foldState.open)
    open.delete(curKey)
    setFoldState({ cur: curKey, open })
  }
  const openByDefault = (key: string) => !folding || key === curKey
  const isOpen = (key: string) => foldState.open.get(key) ?? openByDefault(key)
  const setOpen = (keys: string[], open: boolean) =>
    setFoldState(prev => {
      const next = new Map(prev.open)
      for (const k of keys) {
        if (open === openByDefault(k)) next.delete(k)
        else next.set(k, open)
      }
      return { ...prev, open: next }
    })
  return { isOpen, setOpen, folded: unitKeys.filter(k => !isOpen(k)) }
}
