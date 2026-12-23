// "Easy session" (issue #549): a planned workout made easier for today, before it starts, or what is left of one that
// runs. How it is made is core/easy-session.ts. It is switched on nowhere: the next workout is as planned again.
import { hasOpenSets, isSkipped } from '@forklift/core/cut-sets'
import { t } from '@forklift/core/i18n'
import type { Entry, State } from '@forklift/core/model'
import { SHORT_CHOICES } from '@forklift/core/short-session'
import { useMemo, useState } from 'react'
import { Button, Segmented } from '../components/ui.tsx'
import { easyRest, easyStart } from '../lib/easy-session.ts'
import { buildCombinedEntries, deriveSessionName } from '../lib/session-merge.ts'
import { withOut } from '../lib/short-session.ts'
import { sessionMinutes } from '../lib/time-left.ts'
import { changeRest, runInTheWay } from './change-rest.ts'
import { SessionLines } from './SessionLines.tsx'
import { S, ui } from './shared.ts'
import { startFlow } from './StartWorkout.tsx'

/** All of the workout, beside the minutes "Short on time" knows. */
const FULL = 0

interface EasyProps {
  st: State
  title: string
  planned: readonly Entry[]
  initial: number | null
  onStart: (entries: Entry[], minutes: number | null) => void
  onPlanned: () => void
}

function EasyWorkout({ st, title, planned, initial, onStart, onPlanned }: EasyProps) {
  const [minutes, setMinutes] = useState(initial ?? FULL)
  // What you took out or put back yourself, by its place in the list.
  const [own, setOwn] = useState<Record<number, boolean>>({})
  const easy = useMemo(() => easyStart(st, planned, minutes || null), [st, planned, minutes])
  const entries = easy.map((e, i) => withOut(e, own[i] ?? isSkipped(e)))
  const takes = sessionMinutes(st, entries)
  return (
    <div data-easy-workout>
      <h3 style={{ marginBottom: 2 }}>{t('Easy session')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {title}.{' '}
        {t('Lighter, and nothing to failure. A heavy top set is optional. Your next targets stay as they are.')}
      </div>
      <Segmented
        value={minutes}
        onChange={v => {
          setMinutes(v)
          setOwn({})
        }}
        options={[
          { value: FULL, label: t('Full length') },
          ...SHORT_CHOICES.map(m => ({ value: m, label: t('{0} min', m) }))
        ]}
      />
      <output className="small muted sb-total" style={{ display: 'block' }}>
        {minutes && takes > minutes
          ? t('About {0} min, more than you have. Main lifts stay, so take something out yourself.', takes)
          : t('About {0} min.', takes)}
      </output>
      <SessionLines entries={entries} onOut={(i, out) => setOwn(o => ({ ...o, [i]: out }))} />
      <div className="sb-actions">
        <Button
          variant="primary"
          icon="play"
          disabled={!entries.some(hasOpenSets)}
          onClick={() => onStart(entries, minutes || null)}
        >
          {t('Start easy session')}
        </Button>
        <Button variant="ghost" className="dim" onClick={onPlanned}>
          {t('Start as planned')}
        </Button>
        <div className="small dim" style={{ textAlign: 'center' }}>
          {t('Just for today.')}
        </div>
      </div>
    </div>
  )
}

/** Before a planned workout, `minutes` long or all of it. `onPlanned` starts it the normal way. */
export function easyWorkoutSheet(ids: readonly string[], minutes: number | null, onPlanned: () => void) {
  // Built once: a sync while the sheet is open must not move the list under the thumb.
  const st = S()
  const built = buildCombinedEntries(st, ids)
  ui().openSheet(close => (
    <EasyWorkout
      st={st}
      title={deriveSessionName(built.routines.map(r => r.name)) ?? ''}
      planned={built.entries}
      initial={minutes}
      onStart={(entries, min) => {
        close()
        startFlow(built.routineIds, { easy: true, ...(min ? { short: min } : {}), entries })
      }}
      onPlanned={() => {
        close()
        onPlanned()
      }}
    />
  ))
}

/** The rest of the running workout. Only the sets not done yet change, at once, with an Undo. */
export function makeRestEasy() {
  const st = S()
  const { active } = st
  if (!active || runInTheWay() === true) return
  changeRest(active, { entries: easyRest(st, active), easy: true }, () => t('The rest is easy now'))
}
