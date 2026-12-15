// The two rests a work set takes by default, main lifts and accessories (#165, lib/rest-defaults.ts):
// the same rows in Settings → Workout and in the workout's own settings sheet.
import { useStore } from '../store/useStore.ts'
import { t } from '../lib/i18n.ts'
import { REST_MAX, fmtRest } from '../lib/duration.ts'
import { accessoryRest, compoundRest } from '../lib/rest-defaults.ts'
import { durationSheet } from './DurationWheel.tsx'
import { Row } from './ui.tsx'
import type { State } from '../types/model.ts'

/** Both rests as one line: "3:00 / 1:30 rest", or one time when they are the same. */
export function restSummary(S: State): string {
  const rests = [...new Set([compoundRest(S), accessoryRest(S)])]
  return rests.some(sec => sec > 0) ? t('{0} rest', rests.map(fmtRest).join(' / ')) : t('No rest timer')
}

function RestRow({ title, value, onPick }: { title: string; value: number; onPick: (s: State, sec: number) => void }) {
  const update = useStore(s => s.update)
  return (
    <Row
      icon="timer"
      iconTint="var(--orange)"
      title={title}
      value={fmtRest(value)}
      accessory="chevron"
      onClick={() =>
        durationSheet({
          title,
          value,
          max: REST_MAX,
          off: t('Off'),
          footer: t('Scroll to 0:00 to turn the rest timer off.'),
          onDone: v => update((s: State) => onPick(s, v))
        })
      }
    />
  )
}

export function RestRows() {
  const S = useStore(s => s.S)
  return (
    <>
      <RestRow
        title={t('Rest after compound lifts')}
        value={compoundRest(S)}
        onPick={(s, sec) => {
          s.compoundRestSec = sec
        }}
      />
      <RestRow
        title={t('Rest after accessories')}
        value={accessoryRest(S)}
        onPick={(s, sec) => {
          // Until it is picked, the compound rest can follow this one (compoundRest). It is written
          // down only when this change would move it: a stored value counts as your own pick in the
          // sync, over one made on another device.
          const compounds = compoundRest(s)
          s.restSec = sec
          if (compoundRest(s) !== compounds) s.compoundRestSec = compounds
        }}
      />
    </>
  )
}
