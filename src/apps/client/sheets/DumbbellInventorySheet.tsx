import { useState } from 'react'
import { fmtPlate } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { Button, Switch, Row, NumberField } from '../components/ui.tsx'
import {
  dumbbellsOf,
  withDumbbells,
  ownsNoDumbbells,
  withNoDumbbells,
  presetWeights,
  cleanWeights
} from '@forklift/core/dumbbells'
import { useListUnit, GymOfList } from './EquipmentLists.tsx'
import { WeightListPaste } from './WeightListPaste.tsx'
import { update, toast, ui } from './shared.ts'

// The dumbbells you own, for the profile's unit (Settings → Equipment → Dumbbells, issue #376):
// a list of single bells, kept per unit like the plates (core/dumbbells.ts). With one, progression,
// deloads, warm-ups, drops and the stepper of every dumbbell lift land on these; an empty list
// puts them back on the increment. Tapping a weight takes it off, the field adds one, and the
// quick fill writes the usual rack for the unit to edit from. Every change is stamped.
function DumbbellInventorySheet({ close }: { close: () => void }) {
  const [st, unit, switcher] = useListUnit()
  const list = dumbbellsOf(st)
  const [draft, setDraft] = useState<number | null>(null)
  const save = (ws: number[]) =>
    update(s => {
      s.dumbbells = withDumbbells({ unit, dumbbells: s.dumbbells }, ws)
    })
  const none = ownsNoDumbbells(st)
  const setNone = (on: boolean) =>
    update(s => {
      s.dumbbells = withNoDumbbells(s, on)
    })
  const preset = presetWeights(unit)
  const add = () => {
    const w = cleanWeights([draft])[0]
    if (!w) {
      toast(t('Enter a valid weight'))
      return
    }
    save([...list, w])
    setDraft(null)
  }
  return (
    <>
      <h3>{t('Dumbbells')}</h3>
      <GymOfList kind="dumbbells" />
      {switcher}
      <div className="muted small" style={{ marginBottom: 14 }}>
        {t(
          'The weights you own, one bell each. Progression, deloads, warm-ups and the + and − buttons of dumbbell lifts land only on these.'
        )}
      </div>
      {/* An empty list means "any weight", not "none", so owning none is its own switch (Discord,
        deamondo). On, the list has nothing to say and steps aside; it is kept for the day you buy a pair. */}
      <div className="list menu-list" style={{ marginBottom: 12 }}>
        <Row
          icon="dumbbell"
          title={t('I own no dumbbells')}
          subtitle={t('Dumbbell lifts stay out of the library, the picker and the Coach’s plans.')}
        >
          <Switch checked={none} onChange={setNone} />
        </Row>
      </div>
      {!none && (
        <>
          {list.length > 0 ? (
            <div
              className="chips"
              style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 12 }}
            >
              {list.map(w => (
                <button
                  key={w}
                  className="chip on nocap"
                  aria-label={t('Remove {0}', fmtPlate(w) + ' ' + unit)}
                  onClick={() => save(list.filter(x => x !== w))}
                >
                  {fmtPlate(w)} <Icon name="xmark" />
                </button>
              ))}
            </div>
          ) : (
            <div className="small dim" style={{ marginBottom: 12 }}>
              {t('No list yet, so dumbbell lifts step by their increment as usual.')}
            </div>
          )}
          <div className="row" style={{ gap: 8, marginBottom: 12 }}>
            <NumberField
              className="input"
              decimal
              value={draft ?? ''}
              onChange={v => setDraft(v)}
              aria-label={t('Weight ({0})', unit)}
              placeholder={t('Weight ({0})', unit)}
              onKeyDown={e => {
                if (e.key === 'Enter') add()
              }}
            />
            <Button icon="plus" onClick={add} style={{ flex: '0 0 auto', width: 'auto' }}>
              {t('Add')}
            </Button>
          </div>
          <WeightListPaste unit={unit} onAdd={ws => save([...list, ...ws])} />
          <Button onClick={() => save(preset)} style={{ marginBottom: 8 }}>
            {t(
              'Fill in {0} to {1} {2}, every {3}',
              fmtPlate(preset[0]),
              fmtPlate(preset.at(-1)),
              unit,
              fmtPlate(preset[1]! - preset[0]!)
            )}
          </Button>
          {list.length > 0 && (
            <Button variant="danger" onClick={() => save([])} style={{ marginBottom: 8 }}>
              {t('Clear the list')}
            </Button>
          )}
        </>
      )}
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
export const dumbbellInventorySheet = () => ui().openSheet(close => <DumbbellInventorySheet close={close} />)
