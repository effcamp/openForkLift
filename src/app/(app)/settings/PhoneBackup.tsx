'use client'
// Settings → Privacy & data, in the on-phone app only: the whole database as one file, and the way
// back. With no server there is no other copy, so this is the person's safety net.
import { useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Row, Section, toast, errorText } from '@/components/ui'
import { ApiError } from '@/lib/client/api'
import { saveFromApi } from '@/lib/client/saveFile'
import { apiFetch } from '@/lib/client/transport'

export function PhoneBackup() {
  const { t } = useApp()
  const [busy, setBusy] = useState<'save' | 'restore' | null>(null)
  const input = useRef<HTMLInputElement>(null)

  async function save() {
    setBusy('save')
    try {
      await saveFromApi('/api/local/backup', 'opennutrition-backup.tar.gz')
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(null)
    }
  }

  async function restore(file: File) {
    if (!window.confirm(t('local.restoreConfirm'))) return
    setBusy('restore')
    try {
      const res = await apiFetch('/api/local/restore', { method: 'POST', body: file, headers: { 'content-type': 'application/gzip' } })
      if (!res.ok) throw new ApiError(res.status, res.status === 400 ? 'not_a_backup' : 'internal', '')
      toast(t('local.restored'))
      // every screen reads from the restored database: start over
      setTimeout(() => window.location.replace('/'), 900)
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'not_a_backup' ? t('local.notABackup') : errorText(e, t), true)
      setBusy(null)
    }
  }

  return (
    <Section title={t('local.backupTitle')} footer={t('local.backupHint')}>
      <Row icon="download" tint="var(--blue)" title={busy === 'save' ? t('common.loading') : t('local.backup')} onClick={busy ? undefined : () => void save()} />
      <Row icon="clock" tint="var(--orange)" title={busy === 'restore' ? t('common.loading') : t('local.restore')} onClick={busy ? undefined : () => input.current?.click()} />
      <input
        ref={input}
        type="file"
        accept=".gz,.tgz,application/gzip,application/x-gzip,application/octet-stream"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void restore(f)
        }}
      />
    </Section>
  )
}
