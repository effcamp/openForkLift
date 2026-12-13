'use client'
// One line about the day: "dinner out", "felt flat at training". Shown on Today, in the export and
// on the coach link, where it explains a number better than the number does.
import { useState } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { Sheet, errorText, toast } from './ui'
import { api, invalidate } from '@/lib/client/api'

export function DayNote({ date, note }: { date: string; note: string | null | undefined }) {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')

  async function save(value: string) {
    try {
      await api(`/api/v1/diary/${date}/note`, { method: 'PUT', body: { text: value } })
      invalidate(`/api/v1/diary/${date}`)
      setOpen(false)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }

  return (
    <>
      <button className="lrow tap w-full text-left card !py-2.5 mt-3" onClick={() => { setText(note ?? ''); setOpen(true) }}>
        <span className="lrow-i" style={{ '--tint': 'var(--yellow)' } as React.CSSProperties}><Icon name="note" /></span>
        <span className="lrow-m">
          <span className="lrow-t">{note ? t('note.title') : t('note.add')}</span>
          <span className="lrow-s whitespace-pre-line">{note || t('note.hint')}</span>
        </span>
        <span className="lrow-c"><Icon name="pencil" /></span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('note.title')}>
        <textarea
          className="field mb-3 w-full"
          rows={4}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('note.hint')}
          aria-label={t('note.title')}
          autoFocus
        />
        <div className="flex gap-2">
          {note && <button className="btn danger" onClick={() => save('')}><Icon name="trash" /> {t('common.delete')}</button>}
          <button className="btn primary flex-1" onClick={() => save(text)} disabled={text.trim() === (note ?? '')}>{t('common.save')}</button>
        </div>
      </Sheet>
    </>
  )
}
