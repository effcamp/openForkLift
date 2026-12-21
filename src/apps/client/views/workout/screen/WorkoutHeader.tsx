// The header pinned over the workout: its name, clock, sets and volume, the ways out, and the exercise chips.
// The whole session scrolls under it: the one thing you want in view while you are in the middle of a long stack.
import { fmtDate, fmtVol } from '@forklift/core/format'
import { isBw, modeOf, sessionVolume, setsDoneActive, setUnitsTotal } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import type { ReactNode, RefObject } from 'react'
import Icon from '../../../components/Icon.tsx'
import LinkSign, { showLinkSign } from '../../../components/LinkSign.tsx'
import { SessionMapButton } from '../../../components/SessionMuscles.tsx'
import WorkoutChips from '../../../components/WorkoutChips.tsx'
import { exitWorkoutEdit, finishWorkout, finishWorkoutSheet } from '../../../sheets.tsx'
import type { LiveEntry } from '../types.ts'
import { useLiveStore as useStore } from '../types.ts'
import { gymShown, gymSwitchable, openGymMenu } from './gym.ts'
import type { Session } from './session.ts'
import { Timeline } from './Timeline.tsx'

// ⌄ leaves the screen and keeps the session running (the tab bar's Resume brings it back);
// in the editor of a saved workout it is the ✕ that closes the editor.
function LeaveButton({ editing, onMinimize }: { editing: boolean; onMinimize: () => void }) {
  const label = editing ? t('Close editor') : t('Minimize')
  return (
    <button
      className="iconbtn"
      aria-label={label}
      title={label}
      onClick={() => (editing ? exitWorkoutEdit() : onMinimize())}
    >
      <Icon name={editing ? 'xmark' : 'chevronDown'} />
    </button>
  )
}

function GymName({ w }: { w: Session }) {
  const name = gymShown(w)
  if (!name) return null
  const inner = (
    <>
      <Icon name="house" />
      {name}
    </>
  )
  if (!gymSwitchable(w)) return <span className="whdr-gym">{inner}</span>
  return (
    <button type="button" className="whdr-gym" onClick={openGymMenu} aria-label={t('Gym: {0}', name)}>
      {inner}
    </button>
  )
}

// The session's volume so far (#774), from the first second whenever it holds something to weigh, so nothing
// moves when the first set is ticked; runs, holds and bodyweight work alone have no tonnage to show.
function volumeOf({ S, A }: Session): string | null {
  const vol = sessionVolume(A, S)
  const weighable = A.entries.some((e: LiveEntry) => {
    const c = { ...e.target, id: e.id }
    return modeOf(c) === 'reps' && !isBw(c)
  })
  return vol > 0 || weighable ? fmtVol(vol, S.unit ?? 'kg') : null
}

/** Running now, so with a clock and a finish: not a past workout being logged, or a saved one edited. */
const isLive = ({ A, editing }: Session): boolean => !A.backfill && !editing

const setsOf = (A: Session['A']): string => setsDoneActive(A) + '/' + setUnitsTotal(A.entries)

// The sets and the volume of a running workout, on one line that never wraps (index.css .whdr-count).
function LiveCount({ w }: { w: Session }) {
  const vol = volumeOf(w)
  return (
    <div className={'sub whdr-count' + (vol ? ' vol' : '')}>
      <span>
        {setsOf(w.A)}
        <span className="whdr-word"> {t('sets')}</span>
      </span>{' '}
      {vol && (
        <span>
          · <span data-session-volume>{vol}</span>
        </span>
      )}
    </div>
  )
}

function Title({ w }: { w: Session }) {
  const { A } = w
  return (
    <div className="whdr-mid">
      <div className="whdr-name">
        <span className="whdr-title">{A.name}</span>
      </div>
      {isLive(w) ? (
        <LiveCount w={w} />
      ) : (
        <div className="sub">
          {fmtDate(A.d, true)} · {t('{0} sets', setsOf(A))}
        </div>
      )}
      <GymName w={w} />
    </div>
  )
}

// Without a clock to go by, the bar fills by the sets, with the volume at its end (#774): one line that never
// wraps, so a growing number cannot reflow the header.
function Progress(w: Session) {
  const { A } = w
  const total = setUnitsTotal(A.entries)
  const bar = (
    <div className="wprog">
      <i style={{ width: (total ? (setsDoneActive(A) / total) * 100 : 0) + '%' }} />
    </div>
  )
  const vol = volumeOf(w)
  if (!vol) return bar
  return (
    <div className="wprog-row">
      {bar}
      <span className="wvol" data-session-volume>
        {vol}
      </span>
    </div>
  )
}

interface HeaderProps {
  w: Session
  headerRef: RefObject<HTMLDivElement | null>
  /** The exercise in view, for its chip. */
  visible: number
  onPick: (chip: { key: string; unit: number[] }) => void
  onMenu: () => void
  onMinimize: () => void
  onDiscard: () => void
}

export function WorkoutHeader({ w, headerRef, visible, onPick, onMenu, onMinimize, onDiscard }: HeaderProps) {
  const { S, A, editing, wc } = w
  const tourSandbox = useStore(s => s.tourSandbox)
  // What the session hits so far (#670). It rides at the end of the chip row, which is taller
  // than it and scrolls sideways anyway, so it costs no height; the header bar has no width to
  // spare on a phone (a second line under the name). With the chips off it sits in the header.
  const map: ReactNode = wc.muscleMap ? <SessionMapButton entries={A.entries} body={S.body} /> : null
  const chips = wc.exerciseChips && A.entries.length > 0
  return (
    <div className="whdr stick" ref={headerRef}>
      <div className="hdr whdr-bar">
        <LeaveButton editing={editing} onMinimize={onMinimize} />
        <Title w={w} />
        {!chips && map}
        {showLinkSign(A, editing, tourSandbox) && <LinkSign />}
        <button
          className="iconbtn"
          data-tour="workout-more"
          aria-label={t('Workout options')}
          title={t('Workout options')}
          onClick={onMenu}
        >
          <Icon name="more" />
        </button>
        {/* A labelled pill rather than a check that looked like a set tick: it opens the Finish sheet (Finish and
          save, Discard, the only way to discard, #751), the editor's Save saves at once. */}
        <button
          className="btn primary pill whdr-finish"
          data-tour="finish"
          aria-label={editing ? t('Save changes') : undefined}
          onClick={() => (editing ? finishWorkout() : finishWorkoutSheet({ onDiscard: onDiscard }))}
        >
          {editing ? t('Save') : t('Finish')}
        </button>
      </div>
      {isLive(w) ? <Timeline {...w} /> : <Progress {...w} />}
      {/* In the header, so any exercise is one tap away from anywhere in a long stack. */}
      {chips && (
        <div className="wchips-row">
          <WorkoutChips entries={A.entries} cur={visible} onPick={onPick} />
          {map}
        </div>
      )}
    </div>
  )
}
