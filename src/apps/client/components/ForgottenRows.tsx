// Settings → Workout → Forgotten workouts (lib/forgotten-workout.ts), this device only.
import { useState } from 'react'
import { t } from '@forklift/core/i18n'
import { readForgottenPrefs, writeForgottenPrefs, ASK_CHOICES, GRACE_CHOICES } from '../lib/forgotten-workout.ts'
import { Section, SelectRow } from './ui.tsx'

const askLabel = (m: number): string => (m ? t('{0} min', m) : t('Off'))

type ForgottenPrefs = ReturnType<typeof readForgottenPrefs>

export default function ForgottenRows() {
  const [p, setP] = useState<ForgottenPrefs>(() => readForgottenPrefs())
  const set = (patch: Partial<ForgottenPrefs>) => {
    setP(writeForgottenPrefs(patch))
  }
  return (
    <Section
      title={t('Forgotten workouts')}
      footer={t(
        'If nobody answers, it finishes by itself and never throws anything away. The end is your last set plus its rest, so the time stays honest. Reopen it from History for a day.'
      )}
    >
      <SelectRow
        icon="clock"
        iconTint="var(--orange)"
        title={t('Ask “Still training?”')}
        sheetTitle={t('Ask “Still training?”')}
        value={p.askMin}
        onChange={v => set({ askMin: v })}
        options={ASK_CHOICES.map((m: number) => ({
          value: m,
          label: askLabel(m),
          subtitle:
            m === 0
              ? t('Never asks and never ends one by itself.')
              : m === 45
                ? t('The default. Long enough for a chat at the water fountain.')
                : undefined
        }))}
      />
      <SelectRow
        icon="timer"
        iconTint="var(--yellow)"
        title={t('Time to answer')}
        sheetTitle={t('Time to answer')}
        value={p.graceMin}
        onChange={v => set({ graceMin: v })}
        options={GRACE_CHOICES.map((m: number) => ({ value: m, label: t('{0} min', m) }))}
      />
    </Section>
  )
}
