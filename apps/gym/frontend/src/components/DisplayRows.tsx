// Settings → Look & Home: Motion (lib/display-prefs.ts). Applied here at once and
// kept in the profile too (lib/device-prefs-sync.ts), so another device signed in gets them.
import { useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { savePrefs } from '../lib/device-prefs-sync.ts'
import { t } from '../lib/i18n.ts'
import { readDisplay, applyDisplay, type DisplayPrefs } from '../lib/display-prefs.ts'
import { Row, Segmented } from './ui.tsx'

export default function DisplayRows() {
  const [d, setD] = useState<DisplayPrefs>(() => readDisplay())
  const set = (patch: Partial<DisplayPrefs>) => {
    const next = applyDisplay({ ...d, ...patch }, { save: true })
    setD(next)
    savePrefs(useStore.getState().update)
  }
  return (
    <>
      <Row
        icon="sparkles"
        iconTint="var(--teal)"
        title={t('Motion')}
        subtitle={t('Less: no sliding, bouncing or snow. Things just appear.')}
      >
        <Segmented
          className="seg-inline"
          options={[
            { value: 'system', label: t('Like the phone') },
            { value: 'less', label: t('Less') }
          ]}
          value={d.motion}
          onChange={v => set({ motion: v })}
        />
      </Row>
    </>
  )
}
