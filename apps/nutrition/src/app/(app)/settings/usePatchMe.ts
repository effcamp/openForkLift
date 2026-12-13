'use client'
// Saves a change to the account (PATCH /api/v1/me) and puts the answer into the app's state.
import { useApp } from '@/components/AppProvider'
import { errorText, toast } from '@/components/ui'
import { api } from '@/lib/client/api'
import type { User } from '@/lib/client/types'

export function usePatchMe() {
  const { setUser, t } = useApp()
  return async (body: Record<string, unknown>) => {
    try {
      const r = await api<{ user: User }>('/api/v1/me', { method: 'PATCH', body })
      setUser(r.user)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
}
