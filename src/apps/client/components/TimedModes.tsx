import { t } from '@forklift/core/i18n'
import { useStore } from '../store/useStore.ts'
import { modeOptions } from '../lib/circuit-copy.ts'
import { isTimerOff, offeredTimers, routinesOnTimer, switchTimer, TIMED_MODES } from '../lib/circuit.ts'
import { usedIn } from '../lib/used-in.ts'
import { Row, Section, SelectRow, Switch } from './ui.tsx'
import type { State } from '@forklift/core/model'

/* The timed modes (lib/circuit/modes) as a routine picks one, and which ones the app offers at all. */

/**
 * Plan → routine → Routine type: set by set, or the whole routine on the clock as one circuit. With every
 * timed mode switched off there is nothing to choose, so a regular routine has no such row.
 */
export function RoutineTypeRow({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const timers = modeOptions(
    useStore(s => s.S),
    value
  )
  if (!timers.length) return null
  return (
    <SelectRow
      icon="stopwatch"
      title={t('Routine type')}
      sheetTitle={t('Routine type')}
      value={value}
      onChange={onChange}
      options={[
        { value: 'regular', label: t('Regular'), subtitle: t('Set by set, at your own pace. Supersets welcome.') },
        ...timers
      ]}
    />
  )
}

/** Settings → Workout → Fine-tuning: how many are offered, and the way to their switches. */
export function TimedModesRow({ onOpen }: { onOpen: () => void }) {
  const S = useStore(s => s.S)
  return (
    <Row
      icon="stopwatch"
      iconTint="var(--orange)"
      title={t('Timed workouts')}
      subtitle={t('Switch off the ones you don’t use')}
      value={t('{0} of {1}', offeredTimers(S).length, TIMED_MODES.length)}
      accessory="chevron"
      onClick={onOpen}
    />
  )
}

export function TimedModes() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  return (
    <Section
      footer={t(
        'A type you switch off is no longer offered for routines and supersets. Routines that already use it keep going as before.'
      )}
    >
      {TIMED_MODES.map(({ id, name, hint }) => (
        <Row key={id} title={t(name)} subtitle={[t(hint), usedIn(routinesOnTimer(S, id))].filter(Boolean).join(' ')}>
          <Switch
            aria-label={t(name)}
            checked={!isTimerOff(S, id)}
            onChange={on => update((s: State) => switchTimer(s, id, on))}
          />
        </Row>
      ))}
    </Section>
  )
}
