import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { Button } from '../components/ui.tsx'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { ui } from './shared.ts'

function RenameWorkout({ close }: { close: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const onFocus = useSheetKeyboard(inputRef)
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const A = st.active
  const [name, setName] = useState(A?.name || '')
  useEffect(() => {
    if (!A) close()
  }, [!A])
  if (!A) return null

  const trimmed = name.trim().slice(0, 60)
  const canSave = trimmed.length > 0

  const save = () => {
    if (!canSave) return
    update(s => {
      if (!s.active) return
      s.active.name = trimmed
      s.active.customName = true
    })
    close()
  }

  return (
    <>
      <h3>{t('Rename workout')}</h3>
      <input
        ref={inputRef}
        className="input"
        type="text"
        autoFocus
        maxLength={60}
        value={name}
        placeholder={t('Workout title')}
        onFocus={onFocus}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && canSave) save()
        }}
      />
      <div style={{ height: 18 }} />
      <Button variant="primary" disabled={!canSave} onClick={save}>
        {t('Save')}
      </Button>
    </>
  )
}
export const renameWorkoutSheet = () => ui().openSheet(close => <RenameWorkout close={close} />)
