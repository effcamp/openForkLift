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
