import type { CSSProperties, ReactNode } from 'react'
import { hasOpenSets } from '@forklift/core/cut-sets'
import { t } from '@forklift/core/i18n'
import { exNoteFor, pinnedNoteFor } from '@forklift/core/history'
import { fmtDate } from '@forklift/core/format'
import Icon from '../../components/Icon.tsx'
import { gymNoteFor } from '../../lib/journal.ts'
import type { Block } from './block.ts'

const ICON: CSSProperties = { fontSize: 'var(--fs-footnote)', marginInlineEnd: 5, verticalAlign: '-2px' }

function Note({
  icon,
  children,
  ...rest
}: {
  icon: string
  children: ReactNode
  className?: string
  title?: string
  style?: CSSProperties
}) {
  return (
    <div {...rest} className={'exnote' + (rest.className ? ' ' + rest.className : '')}>
      <Icon name={icon} style={ICON} />
      {children}
    </div>
  )
}

// Rows set for this one workout by a coach or planner (#972, core/session-targets.ts).
function PlannedRows({ by }: { by?: string }) {
  return (
    <div className="exnote" style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
      <Icon name="calendar" style={{ fontSize: 'var(--fs-footnote)', flex: 'none', transform: 'translateY(1px)' }} />
      <span>
        {by
          ? t('Today’s rows come from {0}. Your routine stays as it is.', by)
          : t('Today’s rows were planned for this day. Your routine stays as it is.')}
      </span>
    </div>
  )
}

/**
 * The notes that can apply to one exercise. They are not interchangeable, so each keeps its own line and its
 * own icon: the plan's instruction (from the routine), the standing fact about the movement, what is pinned
 * at this gym ("seat 4"), the message you pinned to yourself last session, and today's own.
 */
export function ExerciseNotes({ b }: { b: Block }) {
  const { S, entry, cfg } = b
  const standing = exNoteFor(S, entry.id)
  const gym = gymNoteFor(S, entry.id)
  // Only while there is still work left: once the exercise is finished, a note telling you what to do in it
  // is behind you, and the block is already long.
  const pinned = hasOpenSets(entry) ? pinnedNoteFor(S, entry.id) : null
  return (
    <>
      {cfg.note && <div className="exnote">{cfg.note}</div>}
      {standing && <Note icon="info">{standing}</Note>}
      {gym && (
        <Note icon="mapPin" className="gym-pin" title={t('Pinned at {0}', gym.gym.name || t('My gym'))}>
          {gym.text}
        </Note>
      )}
      {pinned && (
        <Note icon="pin" style={{ color: 'var(--yellow)' }}>
          {t('From {0}:', fmtDate(pinned.d, true))} {pinned.note}
        </Note>
      )}
      {entry.note && <div className="exnote">{entry.note}</div>}
      {entry.sessionTarget && <PlannedRows by={entry.sessionTarget.by} />}
    </>
  )
}
