import { useEffect, useState } from 'react'
import { MOBILE } from './mobile.ts'
import { loadHealth, onHealthChange, type HealthFile } from './health-sync.ts'

/** The phone's health store's file, read once and followed while the screen is up. Null in a browser. */
export function useHealthFile(): HealthFile | null {
  const [h, setH] = useState<HealthFile | null>(null)
  useEffect(() => {
    if (!MOBILE) return undefined
    let gone = false
    loadHealth()
      .then(f => {
        if (!gone) setH(f)
        return undefined
      })
      .catch(() => {})
    const off = onHealthChange(f => {
      if (!gone) setH(f)
    })
    return () => {
      gone = true
      off()
    }
  }, [])
  return h
}
