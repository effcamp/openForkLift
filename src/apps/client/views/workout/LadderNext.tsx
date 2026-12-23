import { useState } from 'react'
import { t } from '@forklift/core/i18n'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { replaceInRoutine, replaceSlotExercise, routineSlotIndex } from '@forklift/core/routines'
import { useUI } from '../../store/useUI.ts'
import Icon from '../../components/Icon.tsx'
import { Button } from '../../components/ui.tsx'
import { type Live, type LiveEntry, useLiveStore } from './types.ts'
import type { Routine } from '@forklift/core/model'

// The next rung of a skill ladder, offered under the progression line: what it is, and Swap in
// routine, which puts it in this exercise's slot from the next session on (today stays as it is).
export function LadderNext({ entry, idx, next }: { entry: LiveEntry; idx: number; next: string }) {
  const update = useLiveStore(s => s.update)
  const live = useLiveStore(s => s.S)
  const routine = entry?.rid ? (live.routines || []).find((r: Routine) => r.id === entry.rid) : null
  const slot = routineSlotIndex(routine, live.active?.entries, idx)
  const [done, setDone] = useState(false)
  const swap = () => {
    update((s: Live) => {
      const r = (s.routines || []).find(x => x.id === entry.rid)
      const i = routineSlotIndex(r, s.active?.entries, idx)
      const cur = r?.ex[i]
      if (!r || !cur) return
      // Back to the bottom of the range on the new rung, the rule kept.
      const slot = { ...replaceSlotExercise(cur, next, s, r.id), prog: cur.prog || 'ladder' }
      replaceInRoutine(r, s.active?.entries, i, slot)
    })
    setDone(true)
    useUI.getState().toast(t('{0} is in {1} from next time.', exerciseNameText(exOr(next)), routine?.name))
  }
  return (
    <div className="ladder-next" data-ladder-next={next}>
      <Icon name="stairs" className="ladder-next-i" />
      <span className="grow">
        <span className="small dim">{t('Next rung')}</span>
        <b>{exerciseNameText(exOr(next))}</b>
      </span>
      {slot >= 0 && !done && (
        <Button size="sm" variant="tinted" onClick={swap}>
          {t('Swap in routine')}
        </Button>
      )}
      {done && <Icon name="check" className="ladder-next-ok" />}
    </div>
  )
}
