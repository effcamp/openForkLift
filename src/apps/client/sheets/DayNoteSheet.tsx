import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { fmtDate } from '@forklift/core/format'
import { NOTE_MAX } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import { useKeepOnClose } from '../lib/use-keep-on-close.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import {
  type DayNote as DayNoteData,
  type DayNoteTag,
  DAY_NOTE_TAGS,
  DAY_NOTE_LABEL,
  DAY_NOTE_ICON,
  dayNoteOf,
  canTagDay,
  withDayNote
} from '@forklift/core/day-notes'
import { update, toast, ui } from './shared.ts'

// The day's note: a line of text, and on today or an earlier day a quick pick (sick, travelling)
// that also lets the missed-day nudge skip it. Saving an empty note takes it away (a stamped
// clear, core/day-notes.ts withDayNote), and so does Remove.
function DayNote({ iso, close }: { iso: string; close: () => void }) {
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const st = useStore(s => s.S)
  const had = dayNoteOf(st, iso)
  const tags = canTagDay(iso)
  const [tag, setTag] = useState<DayNoteTag | null>(had?.tag || null)
  const [text, setText] = useState(had?.text || '')
  const write = (v: DayNoteData | null) => {
    update(s => {
      s.dayNotes = withDayNote(s.dayNotes, iso, v)
    })
  }
  const keep = () => {
    const clean = text.trim().slice(0, NOTE_MAX)
    if (!tag && !clean && !had) return
    write({ tag, text: clean })
    toast(tag || clean ? t('Noted') : t('Note removed'))
  }
  const leave = useKeepOnClose({ tag, text }, keep)
  const save = () => {
    leave()
    keep()
    close()
  }
  const remove = () => {
    leave()
    write(null)
    close()
    toast(t('Note removed'))
  }
  return (
    <>
      <h3>{fmtDate(iso, true)}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {tags
          ? t('A note about this day. Pick a reason too, and the missed-day nudge lets this one go.')
          : t('A note about this day.')}
      </div>
      {tags && (
        <div className="chips" style={{ margin: '0 0 12px' }}>
          {DAY_NOTE_TAGS.map(k => (
            <button
              key={k}
              className={'chip nocap ichip' + (tag === k ? ' on' : '')}
              aria-pressed={tag === k}
              onClick={() => setTag(tag === k ? null : k)}
            >
              <Icon name={DAY_NOTE_ICON[k]} />
              {t(DAY_NOTE_LABEL[k])}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={noteRef}
        className="input"
        rows={3}
        maxLength={NOTE_MAX}
        value={text}
        placeholder={tags ? t('Anything else? (optional)') : t('Dinner out, a trip, anything')}
        onFocus={onNoteFocus}
        onChange={e => setText(e.target.value)}
      />
      <div style={{ height: 18 }} />
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
      {had && (
        <>
          <div style={{ height: 10 }} />
          <Button variant="ghost" icon="trash" onClick={remove}>
            {t('Remove note')}
          </Button>
        </>
      )}
    </>
  )
}
export const dayNoteSheet = (iso: string) => ui().openSheet(close => <DayNote iso={iso} close={close} />)
