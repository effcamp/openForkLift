'use client'
// Settings → Account, admins only: let one more person in on a server that takes no sign-ups.
// A code works once and is shown once, right after it is made.
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { SwipeRow } from '@/components/SwipeRow'
import { Row, Section, Sheet, errorText, toast } from '@/components/ui'
import { api, invalidate, useApi } from '@/lib/client/api'

interface Invite {
  id: string
  note: string | null
  expiresAt: string
  usedBy: string | null
  state: 'open' | 'used'
}
interface Fresh {
  code: string
  link: string
}

const INVITE_DAYS = 7

export function Invites() {
  const { t, fmt } = useApp()
  const list = useApi<{ items: Invite[]; registrationOpen: boolean }>('/api/v1/admin/invites')
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<Fresh | null>(null)

  async function create() {
    setBusy(true)
    try {
      setFresh(await api<Fresh>('/api/v1/admin/invites', { body: { note: note.trim() || undefined, days: INVITE_DAYS } }))
      invalidate('/api/v1/admin/invites')
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }
  async function revoke(id: string) {
    try {
      await api(`/api/v1/admin/invites/${encodeURIComponent(id)}`, { method: 'DELETE' })
      invalidate('/api/v1/admin/invites')
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast(t('settings.inviteCopied'))
    } catch {
      toast(text)
    }
  }
  function close() {
    setOpen(false)
    setFresh(null)
    setNote('')
  }

  const items = list.data?.items ?? []
  return (
    <>
      <Section title={t('settings.invites')} footer={list.data?.registrationOpen ? t('settings.invitesHintOpen') : t('settings.invitesHint', { days: INVITE_DAYS })}>
        {items.map((i) => {
          const title = i.note || t('settings.inviteUnnamed')
          const subtitle = i.state === 'used' ? t('settings.inviteUsed', { name: i.usedBy ?? '?' }) : t('settings.inviteOpen', { date: fmt.date(i.expiresAt.slice(0, 10)) })
          return i.state === 'open' ? (
            <SwipeRow key={i.id} onDelete={() => revoke(i.id)} deleteLabel={t('settings.inviteRevoke')}>
              <Row icon="person" tint="var(--teal)" title={title} subtitle={subtitle} />
            </SwipeRow>
          ) : (
            <Row key={i.id} icon="checkCircle" tint="var(--grey)" title={title} subtitle={subtitle} />
          )
        })}
        <Row title={<span className="text-acc-ink">{t('settings.inviteNew')}</span>} onClick={() => setOpen(true)} />
      </Section>

      <Sheet open={open} onClose={close} title={t('settings.inviteNew')}>
        {fresh ? (
          <>
            <p className="text-center num text-[1.625rem] font-bold tracking-[0.06em] my-3" aria-label={t('auth.invite')}>{fresh.code}</p>
            <p className="small muted text-center mb-3">{t('settings.inviteReady')}</p>
            <input className="field on2 num text-[0.8125rem] mb-3" readOnly value={fresh.link} aria-label={t('settings.inviteCopy')} onFocus={(e) => e.target.select()} />
            <button className="btn primary" onClick={() => void copy(fresh.link)}>{t('settings.inviteCopy')}</button>
            <button className="btn plain mt-2" onClick={close}>{t('common.done')}</button>
          </>
        ) : (
          <>
            <label className="lbl" htmlFor="inv-note">{t('settings.inviteFor')}</label>
            <input id="inv-note" className="field on2 mb-3" maxLength={60} value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
            <button className="btn primary" disabled={busy} onClick={() => void create()}>{busy ? t('common.loading') : t('settings.inviteCreate')}</button>
          </>
        )}
      </Sheet>
    </>
  )
}
