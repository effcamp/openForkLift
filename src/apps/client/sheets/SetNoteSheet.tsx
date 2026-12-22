import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { Button } from '../components/ui.tsx'
import { setNoteOf, withSetNote, SET_NOTE_MAX } from '@forklift/core/set-notes'
import { useKeepOnClose } from '../lib/use-keep-on-close.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { ui } from './shared.ts'

// A note on one set (core/set-notes.ts): the set menu's Note, or a tap on the note under the row.
// Saved on the row, so it goes with the workout when it is finished, and with the set when the
// set is removed.
function SetNote({
  entryIdx,
  setIdx,
  title,
  close
}: {
  entryIdx: number
  setIdx: number
  title?: string | null
  close: () => void
}) {
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const row = useStore(s => s.S.active?.entries?.[entryIdx]?.sets?.[setIdx])
  const update = useStore(s => s.update)
  const [had] = useState(() => setNoteOf(row))
  const [note, setNote] = useState(had)

  useEffect(() => {
    if (!row) close()
  }, [!row])

  const write = (text: string) =>
    update(s => {
      const rows = s.active?.entries?.[entryIdx]?.sets
      if (rows?.[setIdx]) rows[setIdx] = withSetNote(rows[setIdx], text)
    }, true)
  const leave = useKeepOnClose(note, () => write(note))
  if (!row) return null

  const save = (text: string) => {
    leave()
    write(text)
    close()
  }

  return (
    <>
      <h3>{title || t('Set note')}</h3>
      <textarea
        ref={noteRef}
        className="input"
        rows={2}
        maxLength={SET_NOTE_MAX}
        value={note}
        placeholder={t('Grip slipped, a little twinge, felt easy…')}
        aria-label={t('Set note')}
        onFocus={onNoteFocus}
        onChange={event => setNote(event.target.value)}
      />
      <div style={{ height: 18 }} />
      <Button variant="primary" onClick={() => save(note)}>
        {t('Save')}
      </Button>
      {had && (
        <>
          <div style={{ height: 8 }} />
          <Button variant="ghost" className="dim" icon="trash" onClick={() => save('')}>
            {t('Remove note')}
          </Button>
        </>
      )}
    </>
  )
}

export const setNoteSheet = (entryIdx: number, setIdx: number, title?: string | null) =>
  ui().openSheet(close => <SetNote entryIdx={entryIdx} setIdx={setIdx} title={title} close={close} />)
