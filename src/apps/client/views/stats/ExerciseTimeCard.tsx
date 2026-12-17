import { useMemo, useState } from 'react'
import { EXIDX } from '@forklift/core/exercises'
import { fmtDur } from '@forklift/core/format'
import { exerciseTimeRows } from '../../lib/exercise-time.ts'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { nameIn } from '../../lib/a11y-name.ts'
import { exerciseHistorySheet } from '../../sheets.tsx'
import { BarRow } from '../../components/StatBars.tsx'
import { Button, Segmented } from '../../components/ui.tsx'
import type { State } from '@forklift/core/model'
import { rangeOptions, rangeStart } from './common.ts'

// How long each exercise takes, on average a session, from when its sets were ticked
// (lib/exercise-time.ts): the rest before a set and the setup count, so it is what an exercise
// costs in a workout. Only workouts with tick times count; imported history has none.
const TIME_ROWS = 6
export function ExerciseTimeCard({ S }: { S: State }) {
  const [win, setWin] = useState(90)
  const [all, setAll] = useState(false)
  const rows = useMemo(() => exerciseTimeRows(S.workouts, rangeStart(win)), [S.workouts, win])
  const shown = all ? rows : rows.slice(0, TIME_ROWS)
  const max = rows[0]?.avg ?? 0

  const nameOf = (id: string) => (EXIDX[id] ? exerciseNameFor(EXIDX[id]) : id)
  return (
    <div className="card" data-exercise-time>
      <h2>
        {t('Time per exercise')}{' '}
        <span className="dim">· {t('Average time a session, counted from when its sets were ticked.')}</span>
      </h2>
      <Segmented
        className="seg-range"
        of={t('Time per exercise')}
        value={win}
        onChange={v => {
          setWin(v)
          setAll(false)
        }}
        options={rangeOptions()}
      />
      {rows.length ? (
        <div className="sbar-list">
          {shown.map(r => (
            <BarRow
              key={r.id}
              fill={max ? r.avg / max : 0}
              label={nameOf(r.id)}
              labelClass={exerciseNameClass(EXIDX[r.id])}
              value={fmtDur(Math.max(r.avg, 60000))}
              onClick={() => exerciseHistorySheet(r.id)}
            />
          ))}
        </div>
      ) : (
        <div className="muted small">{t('No timed sets in this period.')}</div>
      )}
      {rows.length > TIME_ROWS && (
        <Button
          className="sbar-more"
          trailingIcon={all ? 'chevronUp' : 'chevronDown'}
          aria-expanded={all}
          aria-label={nameIn(t('Time per exercise'), t(all ? 'Show less' : 'Show more'))}
          onClick={() => setAll(v => !v)}
        >
          {t(all ? 'Show less' : 'Show more')}
        </Button>
      )}
    </div>
  )
}
