import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { loadUpload, onUploadChange, uploadOn, type UploadStatus } from './health-upload.ts'
import { MOBILE } from './mobile.ts'

/** Whether this phone sends its health data to the server, for the account signed in. Null until known, and in a browser. */
export function useHealthUpload(): boolean | null {
  const user = useStore(s => s.user)
  const [u, setU] = useState<UploadStatus | null>(null)
  useEffect(() => {
    if (!MOBILE) return undefined
    let gone = false
    loadUpload()
      .then(f => {
        if (!gone) setU(f)
        return undefined
      })
      .catch(() => {})
    const off = onUploadChange(f => {
      if (!gone) setU(f)
    })
    return () => {
      gone = true
      off()
    }
  }, [])
  return u && uploadOn(u, user)
}

/** Calls `cb` whenever the phone is through with sending something new. */
export function onHealthSent(cb: () => void): () => void {
  if (!MOBILE) return () => {}
  let before: number | null = null
  const off = onUploadChange(s => {
    if (s.sending) before ??= s.sent
    else {
      if (before !== null && s.sent !== before) cb()
      before = null
    }
  })
  return () => void off()
}
