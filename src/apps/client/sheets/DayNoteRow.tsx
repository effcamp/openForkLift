import { fmtDate } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { type DayNote as DayNoteData, DAY_NOTE_LABEL, DAY_NOTE_ICON } from '@forklift/core/day-notes'
import { dayNoteSheet } from './DayNoteSheet.tsx'

/* a day off with a note (#261), as History lists it between the workouts */
export function DayNoteRow({ iso, note }: { iso: string; note: DayNoteData }) {
  return (
    <div className="item day-note-row" {...tappable(() => dayNoteSheet(iso))}>
      <span
        className="lrow-i"
        style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19, background: 'var(--surface-3)' }}
      >
        <Icon name={note.tag ? DAY_NOTE_ICON[note.tag] : 'note'} />
      </span>
      <div className="grow">
        <div className="tt">{note.tag ? t(DAY_NOTE_LABEL[note.tag]) : t('Day note')}</div>
        <div className="ss">{[fmtDate(iso, true), note.text].filter(Boolean).join(' · ')}</div>
      </div>
      <Icon name="chevronRight" className="chev" />
    </div>
  )
}
