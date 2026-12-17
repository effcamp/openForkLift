import { fmtNum } from '@forklift/core/format'
import {
  barTypeWeight,
  ownBarDefault,
  barPicks,
  withBarDefault,
  withStandardBars,
  defaultBarWeight,
  BAR_TYPES
} from '@forklift/core/bar'
import { t } from '@forklift/core/i18n'
import { nameIn } from '../lib/a11y-name.ts'
import Stepper from '../components/Stepper.ts'
import { Button } from '../components/ui.tsx'
import { useListUnit, GymOfList } from './EquipmentLists.tsx'
import { update, ui } from './shared.ts'

// Your bars (Settings > Equipment, and the plate-loading editor): one weight per bar type for the
// profile's unit (S.barDefaults, core/bar.ts), for every exercise of that type without a bar of its
// own. A short 15 kg olympic bar is set here once instead of on every lift. Logged weights stay
// totals, so history keeps its meaning; only the plate math and the drop steps move.
function BarDefaultsSheet({ close }: { close: () => void }) {
  const [st, unit, switcher] = useListUnit()
  const set = (eq: string, w: number | null) =>
    update(s => {
      s.barDefaults = withBarDefault({ unit, barDefaults: s.barDefaults }, eq, w)
    })
  const any = BAR_TYPES.some(eq => ownBarDefault(st, eq) !== null)
  const name = (eq: string) => {
    const n = t(eq)
    return n.charAt(0).toLocaleUpperCase() + n.slice(1)
  }
  return (
    <>
      <h3>{t('Your bars')}</h3>
      <GymOfList kind="barDefaults" />
      {switcher}
      <div className="muted small" style={{ marginBottom: 14 }}>
        {t(
          'What the bars at your gym weigh. Every exercise with that bar counts plates from it, unless you gave the exercise its own. Logged weights stay totals.'
        )}
      </div>
      {BAR_TYPES.map(eq => {
        const w = barTypeWeight(st, eq)
        const builtIn = defaultBarWeight(eq, unit)
        return (
          <div key={eq} style={{ marginBottom: 12 }}>
            <div className="row cfgrow" style={{ marginBottom: 6 }}>
              <Stepper
                label={name(eq) + ' (' + unit + ')'}
                value={w ?? 0}
                step={unit === 'lb' ? 5 : 2.5}
                onChange={v => set(eq, v)}
              />
            </div>
            <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto' }}>
              {[...new Set([builtIn, ...barPicks(unit)])].map(p => (
                <button
                  key={p}
                  className={'chip nocap' + (w === p ? ' on' : '')}
                  aria-pressed={w === p}
                  aria-label={nameIn(name(eq), fmtNum(p) + ' ' + unit)}
                  onClick={() => set(eq, p)}
                >
                  {fmtNum(p) + ' ' + unit}
                </button>
              ))}
            </div>
          </div>
        )
      })}
      <div className="small dim" style={{ margin: '4px 0 14px' }}>
        {t(
          'Most lifts in the library use “{0}”, a few use “{1}”. A short bar for all of them means setting both.',
          name('barbell'),
          name('olympic barbell')
        )}
      </div>
      {any && (
        <Button
          onClick={() =>
            update(s => {
              s.barDefaults = withStandardBars({ unit, barDefaults: s.barDefaults }) ?? undefined
              if (!Object.keys(s.barDefaults ?? {}).length) delete s.barDefaults
            })
          }
          style={{ marginBottom: 8 }}
        >
          {t('Back to the standard bars')}
        </Button>
      )}
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
export const barDefaultsSheet = () => ui().openSheet(close => <BarDefaultsSheet close={close} />)
