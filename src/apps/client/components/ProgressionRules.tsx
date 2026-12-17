import { useStore } from '../store/useStore.ts'
import { t, tn } from '@forklift/core/i18n'
import {
  isRuleOff,
  offeredRules,
  POLICY_DESC,
  POLICY_NAME,
  profileRule,
  routinesOnRule,
  switchRule,
  SWITCHABLE_RULES
} from '@forklift/core/progression'
import { Row, Section, SelectRow, Switch } from './ui.tsx'
import type { State } from '@forklift/core/model'

/* Settings → Workout → Fine-tuning: the progression rules (core/progression.ts). Which one an exercise
   follows when its routine says nothing, and which ones the app offers at all. */

/** The rules as choices, without the ones switched off; `current` is always one of them. */
export const ruleOptions = (S: State, current?: string) =>
  offeredRules(S, 'reps', current).map(id => ({
    value: id,
    label: t(POLICY_NAME[id] ?? id),
    subtitle: t(POLICY_DESC[id] ?? '')
  }))

export function DefaultRuleRows({ onRules }: { onRules: () => void }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const offered = SWITCHABLE_RULES.filter(id => !isRuleOff(S, id)).length
  return (
    <>
      {/* The rule of every reps exercise whose routine sets none (core/progression.ts profileRule).
        Absent reads as linear, the way the app always behaved. A routine's or an exercise's own rule
        still wins. */}
      <SelectRow
        icon="chartLine"
        iconTint="var(--blue)"
        title={t('Default progression')}
        value={profileRule(S)}
        onChange={v =>
          update((s: State) => {
            s.progDefault = v
          })
        }
        options={ruleOptions(S, profileRule(S))}
      />
      <Row
        icon="slider"
        iconTint="var(--blue)"
        title={t('Progression rules')}
        subtitle={t('Switch off the ones you don’t use')}
        value={t('{0} of {1}', offered, SWITCHABLE_RULES.length)}
        accessory="chevron"
        onClick={onRules}
      />
    </>
  )
}

// "Used in Bench A, Squat B", so nobody wonders what a switch would change.
function usedIn(S: State, id: string): string {
  const names = routinesOnRule(S, id).map(r => r.name)
  if (!names.length) return ''
  if (names.length <= 3) return t('Used in {0}.', names.join(', '))
  return tn('Used in {0} routine.', 'Used in {0} routines.', names.length)
}

export function ProgressionRules() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  return (
    <Section
      footer={t('A rule you switch off is no longer offered. Routines that already use it keep going as before.')}
    >
      {SWITCHABLE_RULES.map(id => {
        const name = t(POLICY_NAME[id] ?? id)
        return (
          <Row key={id} title={name} subtitle={[t(POLICY_DESC[id] ?? ''), usedIn(S, id)].filter(Boolean).join(' ')}>
            <Switch
              aria-label={name}
              checked={!isRuleOff(S, id)}
              onChange={on => update((s: State) => switchRule(s, id, on))}
            />
          </Row>
        )
      })}
    </Section>
  )
}
