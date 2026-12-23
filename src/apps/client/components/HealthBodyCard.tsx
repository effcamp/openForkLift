// Body composition from the phone's health hub (lib/health-read.ts bodyCompSummary): the latest body
// fat, lean mass, bone mass, body water and BMR a scale saved there, with the change over about a
// month. Read on the phone (switch in Settings → Integrations → Health Connect) into the profile's
// S.bodyComp, which syncs, so every device signed in to the account shows it. Read-only.
import { bodyCompSummary, bodyCompLists, LB_PER_KG } from '../lib/health-read.ts'
import { fmtDate, fmtNum, isoOf } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import type { BodyCompRecord, Weighin, WeightUnit } from '@forklift/core/model'

const LABEL: Record<string, string> = {
  fat: 'Body fat',
  lean: 'Lean mass',
  bone: 'Bone mass',
  water: 'Body water',
  bmr: 'Basal metabolic rate',
  muscle: 'Muscle',
  visceral: 'Visceral fat',
  ohm: 'Resistance'
}

/** One row's number and unit in the profile's weight unit: { v, unit }. */
export function bodyCompValue(kind: string, v: number, unit: WeightUnit | undefined): { v: number; unit: string } {
  if (kind === 'fat' || kind === 'muscle') return { v: Math.round(v * 10) / 10, unit: '%' }
  if (kind === 'visceral') return { v: Math.round(v * 10) / 10, unit: '' }
  if (kind === 'ohm') return { v: Math.round(v), unit: 'Ω' }
  if (kind === 'bmr') return { v: Math.round(v), unit: 'kcal' }
  const lb = unit === 'lb'
  return { v: Math.round((lb ? v * LB_PER_KG : v) * 10) / 10, unit: lb ? 'lb' : 'kg' }
}

interface BodyCompRow {
  kind: string
  t: number
  v: number
  change: number | null
}

export default function HealthBodyCard({
  unit,
  bodyComp,
  bodyweight
}: {
  unit: WeightUnit | undefined
  bodyComp: Record<string, BodyCompRecord> | null | undefined
  /** The days of weigh-ins, for what a scale measured with one. */
  bodyweight?: Weighin[] | undefined
}) {
  const rows: BodyCompRow[] = bodyCompSummary(bodyCompLists(bodyComp, bodyweight))
  if (!rows.length) return null
  const ios = Object.values(bodyComp ?? {}).some(e => e?.src === 'ah')
  return (
    <div className="card hc-body">
      <div className="muted small">{ios ? t('From Apple Health') : t('From Health Connect')}</div>
      <div className="hc-body-grid">
        {rows.map(r => {
          const now = bodyCompValue(r.kind, r.v, unit)
          const ch = r.change == null || r.change === 0 ? null : bodyCompValue(r.kind, Math.abs(r.change), unit)
          return (
            <div className="hc-body-cell" key={r.kind}>
              <span className="hc-body-k">{t(LABEL[r.kind] ?? r.kind)}</span>
              <b>
                {fmtNum(now.v)} <i>{now.unit}</i>
              </b>
              <span className="hc-body-s">
                {ch
                  ? t(
                      '{0} in a month',
                      ((r.change ?? 0) > 0 ? '+' : '−') + [fmtNum(ch.v), ch.unit].filter(Boolean).join(' ')
                    )
                  : fmtDate(isoOf(new Date(r.t)), true)}
              </span>
            </div>
          )
        })}
      </div>
      <div className="small dim" style={{ marginTop: 10 }}>
        {t('Straight from your scale, read-only. Change it where it was measured.')}
      </div>
    </div>
  )
}
