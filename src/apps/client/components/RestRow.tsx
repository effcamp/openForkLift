// One of an exercise's rests in its settings (sheets/ExConfigSheet.tsx): a row that says the rest in
// force, and three choices behind it: the default, no timer, or a time of its own.
import { t } from '@forklift/core/i18n'
import type { ExCfg } from '@forklift/core/model'
import { durationSheet } from './DurationPicker.tsx'
import { Row } from './ui.tsx'
import { menuSheet } from '../sheets.tsx'
import { REST_MAX, fmtRest, type Times } from '../lib/duration.ts'

/** The rests an exercise can set, by the start of their two fields (`restSec` and `restOff`, ...). */
export type RestKind = 'rest' | 'nextRest' | 'warmupRest' | 'sideRest'

/** The settings with that rest at `to`: seconds, 'off' for no timer, or null for the default (no field). */
export function withRest(c: ExCfg, kind: RestKind, to: number | 'off' | null): ExCfg {
  const sec = `${kind}Sec` as const,
    off = `${kind}Off` as const
  const rest = Object.fromEntries(Object.entries(c).filter(([k]) => k !== sec && k !== off)) as ExCfg
  if (to === null) return rest
  return to === 'off' ? { ...rest, [off]: true } : { ...rest, [sec]: to }
}

export function RestRow({
  c,
  setC,
  kind,
  title,
  note,
  icon = 'timer',
  tint,
  byDefault,
  start,
  times
}: {
  c: ExCfg
  setC: (change: (c: ExCfg) => ExCfg) => void
  kind: RestKind
  title: string
  note: string
  icon?: string
  tint: string
  /** What the default is called. Null when the default is no timer: the row then opens the picker itself. */
  byDefault: string | null
  /** Where the picker opens. */
  start: number
  times?: Times
}) {
  const sec = c[`${kind}Sec`] ?? 0
  // The work rest's own time wins over "no timer"; for the others it is the other way round.
  const isOff = c[`${kind}Off`] === true && !(kind === 'rest' && sec > 0)
  const own = !isOff && sec > 0
  const set = (to: number | 'off' | null) => setC(x => withRest(x, kind, to))
  const pick = () =>
    durationSheet({
      title,
      value: start,
      ...(times ? { times } : {}),
      max: REST_MAX,
      off: t('No timer'),
      onDone: v => set(v > 0 ? v : byDefault === null ? null : 'off')
    })
  const value = own ? fmtRest(sec) : byDefault === null || isOff ? t('No timer') : byDefault
  return (
    <>
      <div className="sect-b cfg-rest" style={{ marginBottom: 6 }}>
        <Row
          icon={icon}
          iconTint={tint}
          title={title}
          accessory="chevron"
          value={value}
          onClick={() =>
            byDefault === null
              ? pick()
              : menuSheet({
                  title,
                  items: [
                    { icon: 'timer', label: byDefault, on: !own && !isOff, onClick: () => set(null) },
                    { icon: 'pause', label: t('No timer'), on: isOff, onClick: () => set('off') },
                    { icon: 'clock', label: t('Pick a time'), on: own, onClick: pick }
                  ]
                })
          }
        />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {note}
      </div>
    </>
  )
}
