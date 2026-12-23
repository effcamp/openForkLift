// Settings → Data & backup: what could not be read when it was loaded, and changes made here that lost to a
// later one elsewhere (lib/set-aside.ts), to save as a file or remove. Nothing is drawn while there is none.
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import { MOBILE, shareExport } from '../lib/mobile.ts'
import { confirmSheet, menuSheet } from '../sheets.tsx'
import { Row, Section } from './ui.tsx'

export function SetAsideSection() {
  const list = useStore(s => s.setAsideList)
  // Drawn again, and so read from storage again, when either moves.
  useStore(s => s.asideRev)
  useStore(s => s.user?.id)
  const kept = typeof list === 'function' ? list() : { pieces: [], copies: [] }
  if (!kept.pieces.length && !kept.copies.length) return null
  const save = async () => {
    const json = JSON.stringify(kept, null, 2)
    const name = 'forklift-set-aside-' + todayISO() + '.json'
    if (MOBILE) {
      try {
        await shareExport(json, name)
      } catch {
        /* share sheet dismissed */
      }
      return
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  }
  const remove = () =>
    confirmSheet({
      title: t('Remove the data set aside?'),
      message: t('It is gone for good. Save it as a file first if you might want it.'),
      confirmText: t('Remove'),
      danger: true,
      onConfirm: () => {
        useStore.getState().dropAside()
        useUI.getState().toast(t('Removed'))
      }
    })
  const title = t('Data set aside')
  return (
    <Section>
      <Row
        icon="history"
        iconTint="var(--orange)"
        title={title}
        subtitle={t('It could not be read, or a later change replaced it. Kept on this device as it was.')}
        accessory="chevron"
        onClick={() =>
          menuSheet({
            title,
            items: [
              { icon: 'download', label: t('Save as a file'), onClick: save },
              { icon: 'trash', label: t('Remove'), danger: true, onClick: remove }
            ]
          })
        }
      />
    </Section>
  )
}
