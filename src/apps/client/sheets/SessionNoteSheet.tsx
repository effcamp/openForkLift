import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { NOTE_MAX } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { Button } from '../components/ui.tsx'
import { useKeepOnClose } from '../lib/use-keep-on-close.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { ui } from './shared.ts'

/* The session note: how the whole workout went, as opposed to how one exercise went. It lives
   on the active session, so buildCompletedWorkout carries it onto the finished workout and it
   shows up again in history — where it stays editable. Written here rather than only after the
   fact because "notes you can write during a workout" is the point; a note you can only add
   once the session is filed is a different, smaller feature. */
function SessionNote({ close }: { close: () => void }) {
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const A = st.active
  const [note, setNote] = useState(A?.note || '')
  useEffect(() => {
    if (!A) close()
  }, [!A])

  const write = () => {
    const text = note.trim().slice(0, NOTE_MAX)
    update(s => {
      if (!s.active) return
      if (text) s.active.note = text
      else delete s.active.note
    })
  }
  const leave = useKeepOnClose(note, write)
  if (!A) return null

  const save = () => {
    leave()
    write()
    close()
  }

  return (
    <>
      <h3>{t('Session note')}</h3>
      <textarea
        ref={noteRef}
        className="input"
        rows={4}
        maxLength={NOTE_MAX}
        value={note}
        placeholder={t('How the session went as a whole.')}
        onFocus={onNoteFocus}
        onChange={e => setNote(e.target.value)}
      />
      <div style={{ height: 18 }} />
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
    </>
  )
}
export const sessionNoteSheet = () => ui().openSheet(close => <SessionNote close={close} />)
