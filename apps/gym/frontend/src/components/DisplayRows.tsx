// Settings → Look & Home: Motion (lib/display-prefs.js). Applied here at once and
// kept in the profile too (lib/device-prefs-sync.js), so another device signed in gets them.
import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { savePrefs } from '../lib/device-prefs-sync.js'
import { t } from '../lib/i18n.js'
import { readDisplay, applyDisplay } from '../lib/display-prefs.js'
import { Row, Segmented } from './ui.tsx'

interface DisplayPrefs {
  motion: 'system' | 'less'
  text: string
}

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
