import { useState } from 'react'
import { fmtPlate } from '@forklift/core/format'
import {
  plateSizesFor,
  isPlateSize,
  isStandardPlate,
  withoutPlateSize,
  DEFAULT_PAIRS,
  pairsOf,
  ownsPlates,
  withPlatePairs,
  withStandardPlates
} from '@forklift/core/plates'
import { t } from '@forklift/core/i18n'
import Stepper from '../components/Stepper.ts'
import Icon from '../components/Icon.tsx'
import { Button, NumberField } from '../components/ui.tsx'
import { useListUnit, GymOfList } from './EquipmentLists.tsx'
import { update, toast, ui } from './shared.ts'

// The plates you own, as pairs per size, for the profile's unit (Settings → Equipment → Plates).
// The first edit copies the standard set into S.plates[unit] and changes one count in it, so the
// list you see is always the list the set rows load from. "Back to the standard set" empties the
// unit's list again. Both are stamped (core/plates.ts), so the last change wins a sync.
function PlateInventorySheet({ close }: { close: () => void }) {
  const [st, unit, switcher] = useListUnit()
  const own = ownsPlates(st)
  const setPairs = (w: number, n: number) =>
    update(s => {
      s.plates = withPlatePairs({ unit, plates: s.plates }, w, n)
    })
  const reset = () =>
    update(s => {
      s.plates = withStandardPlates({ unit, plates: s.plates })
    })
  // A size of the gym's own (#886): 3 and 4 kg plates, 0.25 kg micro plates. It joins the list
  // with a rack's worth of pairs, to count down from, and a size of its own can be taken out again.
  const [draft, setDraft] = useState<number | null>(null)
  const sizes = plateSizesFor(st)
  const addSize = () => {
    const w = Number(draft)
    if (!isPlateSize(w)) {
      toast(t('Plates come in steps of 0.25. Try another size.'))
      return
    }
    if (sizes.includes(w) && pairsOf(st, w) > 0) {
      toast(t('That size is already on the list.'))
      return
    }
    setPairs(w, DEFAULT_PAIRS)
    setDraft(null)
  }
  const removeSize = (w: number) =>
    update(s => {
      s.plates = withoutPlateSize({ unit, plates: s.plates }, w)
    })
  return (
    <>
      <h3>{t('Plates')}</h3>
      <GymOfList kind="plates" />
      {switcher}
      <div className="muted small" style={{ marginBottom: 14 }}>
        {t(
          'Pairs of each size you own. Every set row loads from this list, so a home gym with one pair of 45s is never told to use two.'
        )}
      </div>
      {sizes.map(w => (
        <div className="row cfgrow" key={w} style={{ marginBottom: 6, alignItems: 'center', gap: 4 }}>
          <Stepper
            label={fmtPlate(w) + ' ' + unit}
            value={pairsOf(st, w)}
            step={1}
            decimal={false}
            unit={t('pairs')}
            onChange={n => setPairs(w, n)}
          />
          {!isStandardPlate(st, w) && (
            <button
              type="button"
              className="iconbtn"
              aria-label={t('Remove {0}', fmtPlate(w) + ' ' + unit)}
              onClick={() => removeSize(w)}
            >
              <Icon name="xmark" />
            </button>
          )}
        </div>
      ))}
      <div className="row" style={{ gap: 8, margin: '10px 0 6px' }}>
        <NumberField
          className="input"
          decimal
          value={draft ?? ''}
          onChange={setDraft}
          aria-label={t('Another size ({0})', unit)}
          placeholder={t('Another size ({0})', unit)}
          onKeyDown={e => {
            if (e.key === 'Enter') addSize()
          }}
        />
        <Button icon="plus" onClick={addSize} style={{ flex: '0 0 auto', width: 'auto' }}>
          {t('Add')}
        </Button>
      </div>
      <div className="small dim" style={{ margin: '4px 0 14px' }}>
        {own
          ? t('Your own list for {0}.', unit)
          : t('The standard set, plenty of each. Change any count to make it yours.')}
      </div>
      {own && (
        <Button onClick={reset} style={{ marginBottom: 8 }}>
          {t('Back to the standard set')}
        </Button>
      )}
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
export const plateInventorySheet = () => ui().openSheet(close => <PlateInventorySheet close={close} />)
