import { EXIDX } from '@forklift/core/exercises'
import { t, exerciseNameFor } from '@forklift/core/i18n'
import { Row } from '../../components/ui.tsx'
import { BackupsSheet } from '../BackupsSheet.tsx'
import { ui } from '../shared.ts'
import type { SectionProps } from './draft.ts'

// Planned substitutes for this slot, in the routine editor: what the swap sheet offers first
// when the machine is taken.
export function Backups({ d }: SectionProps) {
  const { ex, c, setC, routine } = d
  const subs = c.subs || []
  const known = subs.map(id => EXIDX[id]).filter(Boolean)
  return (
    <>
      <div className="sect-b" style={{ marginBottom: 6 }}>
        <Row
          icon="swap"
          iconTint="var(--teal)"
          title={t('Backups')}
          accessory="chevron"
          value={subs.length ? String(known.length) : t('None')}
          subtitle={known.map(exerciseNameFor).join(', ') || undefined}
          onClick={() =>
            ui().openSheet(done => (
              <BackupsSheet
                ex={ex}
                slot={c}
                routine={routine}
                subs={subs}
                configs={c.subCfg}
                onChange={(subs, subCfg) => setC(x => ({ ...x, subs, subCfg }))}
                close={done}
              />
            ))
          }
        />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('Machine taken? Pick what you’d do instead, and a swap mid-workout offers these first.')}
      </div>
    </>
  )
}
