// Body composition (lib/health-read.ts bodyCompSummary): the latest of each value a scale gave, with the
// change over about a month. A scale of ours and openScale's history have them on their weigh-ins. What came
// from the phone's health hub (switch in Settings → Integrations → Health Connect) is in S.bodyComp.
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

/** Where the values shown are from. What the hub does not have is on a weigh-in. */
function origin(rows: readonly BodyCompRow[], bodyComp: Record<string, BodyCompRecord> | null | undefined): string {
  const hub = Object.values(bodyComp ?? {}).filter(e => rows.some(r => e?.k === r.kind && e.t === r.t))
  if (!hub.length) return t('From your scale')
  if (rows.some(r => !hub.some(e => e.k === r.kind && e.t === r.t))) return t('From your scale and Health Connect')
  return hub.some(e => e.src === 'ah') ? t('From Apple Health') : t('From Health Connect')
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
  const from = origin(rows, bodyComp)
  return (
    <div className="card hc-body">
      <div className="muted small">{from}</div>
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
        {from === t('From your scale')
          ? t('Worked out by your scale. They belong to their weigh-in, and go when you delete it.')
          : t('Straight from your scale, read-only. Change it where it was measured.')}
      </div>
    </div>
  )
}
