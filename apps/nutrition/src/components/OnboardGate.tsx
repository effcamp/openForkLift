'use client'
// New accounts start with the setup survey. Accounts from before the survey existed count as set
// up once they have targets; once finished or skipped this does nothing.
//
// While that is still open (or on its way to /welcome) the app's screens wait behind a skeleton:
// a new account must not see an empty Today first and then be thrown into the survey (seen on the
// on-phone app's first start, where the jump takes a moment).
import { useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'
import { useApi } from '@/lib/client/api'
import type { Targets } from '@/lib/client/types'
import { useApp } from './AppProvider'

export function OnboardGate({ children }: { children?: ReactNode }) {
  const { user } = useApp()
  const router = useRouter()
  const flag = user.settings.onboarded
  const targets = useApi<{ current: Targets | null }>(flag === undefined ? '/api/v1/me/targets' : null)
  const pending = flag === false || (flag === undefined && targets.data !== undefined && !targets.data.current)
  // an older account whose targets have not answered yet; on an error the app goes on as before
  const unknown = flag === undefined && targets.data === undefined && !targets.error
  useEffect(() => {
    if (pending) router.replace('/welcome')
  }, [pending, router])
  if (pending || unknown) {
    return (
      <div className="app" aria-busy="true">
        <div className="skeleton" style={{ height: 40, width: '50%', margin: '24px 0' }} />
        <div className="skeleton" style={{ height: 180, marginBottom: 12 }} />
      </div>
    )
  }
  return <>{children}</>
}
