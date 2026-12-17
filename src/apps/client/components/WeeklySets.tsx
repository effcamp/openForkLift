// Weekly sets per muscle against a target range (lib/muscle-targets.ts): the optional Home line
// and the sheet that sets each muscle's range. On Stats the ranges are drawn in the Muscles card
// (Stats.tsx MusclesCard), the bars beside the map.
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import {
  weeklyMuscleSets,
  mostRoom,
  targetOf,
  withTarget,
  TARGET_MUSCLES,
  TARGET_MAX,
  type MuscleSetsRow
} from '../lib/muscle-targets.ts'
import { MUSCLE_NAME } from '@forklift/core/muscles'
import Icon from './Icon.tsx'
import { Button, Stepper } from './ui.tsx'
import type { State } from '@forklift/core/model'

const NAMES: Record<string, string | undefined> = MUSCLE_NAME
const muscleName = (slug: string) => NAMES[slug] ?? slug

type MuscleRow = MuscleSetsRow

/** Home (Settings → Look & Home → Weekly sets on Home): the muscle with the most room this week. */
export function WeeklySetsHomeLine({ S, onOpen }: { S: State; onOpen: () => void }) {
  const today = todayISO()
  const rows: MuscleRow[] = weeklyMuscleSets(S, today)
  if (!rows.some(r => r.sets > 0)) return null
  const room = mostRoom(rows)

  return (
    <button type="button" className="wsets-home small" onClick={onOpen}>
      <Icon name="figureStrength" />
      <span>
        {room
          ? t('Most room this week: {0}, {1} of {2}–{3} sets', t(room.name), fmtNum(room.sets), room.lo, room.hi)
          : t('Every main muscle is in range this week. Tidy.')}
      </span>
      <Icon name="chevronRight" className="chev" />
    </button>
  )
}

function TargetsEditor() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const set = (slug: string, range: [number, number]) =>
    update((s: State) => {
      const next = withTarget(s.muscleTargets, slug, range)
      if (Object.keys(next).length) s.muscleTargets = next
      else delete s.muscleTargets
    })
  const own = !!S.muscleTargets && Object.keys(S.muscleTargets).length > 0
  return (
    <>
      <h3>{t('Weekly sets per muscle')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t(
          'Starting points from hypertrophy research: below the low end is room for more, past the high end extra sets stop paying. Tweak them to fit you.'
        )}
      </div>
      {TARGET_MUSCLES.map((slug: string) => {
        const [lo, hi] = targetOf(S, slug) as [number, number]
        return (
          <div key={slug} className="wsets-edit">
            <div className="wsets-edit-n">{t(muscleName(slug))}</div>
            <div className="wsets-edit-r">
              <Stepper
                ariaLabel={t('{0}: low end', t(muscleName(slug)))}
                value={lo}
                step={1}
                min={0}
                max={TARGET_MAX}
                decimal={false}
                onChange={v => set(slug, [v, Math.max(v, hi)])}
              />
              <span className="dim" aria-hidden="true">
                –
              </span>
              <Stepper
                ariaLabel={t('{0}: high end', t(muscleName(slug)))}
                value={hi}
                step={1}
                min={0}
                max={TARGET_MAX}
                decimal={false}
                onChange={v => set(slug, [Math.min(lo, v), v])}
              />
            </div>
          </div>
        )
      })}
      {own && (
        <>
          <div style={{ height: 12 }} />
          <Button
            variant="ghost"
            icon="reset"
            onClick={() =>
              update((s: State) => {
                delete s.muscleTargets
              })
            }
          >
            {t('Back to the defaults')}
          </Button>
        </>
      )}
    </>
  )
}
export const muscleTargetsSheet = () => useUI.getState().openSheet(() => <TargetsEditor />)
