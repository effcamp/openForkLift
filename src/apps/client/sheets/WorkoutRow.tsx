import { useStore } from '../store/useStore.ts'
import { workoutGymLabel } from '../lib/gym-inventory.ts'
import { fmtDate, fmtVol, durPart } from '@forklift/core/format'
import { sessionVolume, setsDone } from '@forklift/core/history'
import { isEasy, isShort } from '@forklift/core/cut-sets'
import { t, tn } from '@forklift/core/i18n'
import { workoutMediaCount } from '../components/WorkoutMedia.tsx'
import Icon from '../components/Icon.tsx'
import { glyphOf } from '../lib/glyphs.ts'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import type { Workout } from '@forklift/core/model'

/* shared small workout row (used in lists) */
export function WorkoutRow({ w, onClick, tour }: { w: Workout; onClick: () => void; tour?: string }) {
  const st = useStore(s => s.S)
  const glyph = glyphOf(st.routines.find(r => r.id === w.routineId)?.emoji)
  const mediaN = workoutMediaCount(w)
  // The gym it was done at, with two gyms or more (#1097): the same house as the workout's gym chip.
  const gym = workoutGymLabel(st, w)
  return (
    <div className="item" data-tour={tour} {...tappable(onClick)}>
      <span className="lrow-i" style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19 }}>
        <Icon name={glyph} />
      </span>
      <div className="grow">
        <div className="tt">{w.name}</div>
        <div className="ss">
          {[
            fmtDate(w.d, true),
            ...durPart(w.end! - w.start!),
            tn('{0} set', '{0} sets', setsDone(w)),
            fmtVol(sessionVolume(w, st), st.unit),
            ...(isEasy(w) ? [t('Easy')] : []),
            ...(isShort(w) ? [t('Short')] : [])
          ].join(' · ')}
        </div>
        {gym && (
          <div className="ss wrow-gym">
            <Icon name="house" />
            {gym}
          </div>
        )}
      </div>
      {mediaN > 0 && (
        <span
          className="wrow-media"
          title={tn('{0} photo or video', '{0} photos or videos', mediaN)}
          aria-label={tn('{0} photo or video', '{0} photos or videos', mediaN)}
        >
          <Icon name="image" />
          {mediaN}
        </span>
      )}
      {w.prs && w.prs.length > 0 && (
        <span className="pr">
          <Icon name="trophy" />
          {w.prs.length} PR
        </span>
      )}
      <Icon name="chevronRight" className="chev" />
    </div>
  )
}
