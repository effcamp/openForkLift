import { useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { exView } from '@forklift/core/ex-unit'
import { fmtPlate } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { nameIn } from '../lib/a11y-name.ts'
import Icon from '../components/Icon.tsx'
import { Button, NumberField } from '../components/ui.tsx'
import { cleanWeights, stackOf, withStack, stackFromStep, stackCountTo } from '@forklift/core/dumbbells'
import type { Exercise } from '@forklift/core/model'
import { GymOfList } from './EquipmentLists.tsx'
import { WeightListPaste } from './WeightListPaste.tsx'
import { update, toast } from './shared.ts'

// A machine's own weight stack (issue #688, core/dumbbells.ts): the weights its pin really
// selects, for this exercise everywhere. With a list, progression, deloads, warm-ups, drops and the
// + and − buttons land on these instead of on the increment, like the dumbbell list (#376). Tap a
// weight to take it off, the field adds one, and the quick fill writes an even stack to edit from.
export function StackEditor({ ex }: { ex: Exercise }) {
  // Listed in the exercise's own unit (#657), and kept in it: the stack carries its unit.
  const st = exView(
    useStore(s => s.S),
    ex.id
  )
  const unit = st.unit === 'lb' ? 'lb' : 'kg'
  const list = stackOf(st, ex.id)
  const [draft, setDraft] = useState<number | null>(null)
  const [first, setFirst] = useState<number | null>(null)
  const [step, setStep] = useState<number | null>(null)
  const [top, setTop] = useState<number | null>(null)
  const save = (ws: number[]) =>
    update(s => {
      s.stackWeights = withStack({ unit, stackWeights: s.stackWeights }, ex.id, ws)
    })
  const add = () => {
    const w = cleanWeights([draft])[0]
    if (!w) {
      toast(t('Enter a valid weight'))
      return
    }
    save([...list, w])
    setDraft(null)
  }
  // The quick fill stays after the first block (#926): a stack with a second, finer run on top
  // (LifeFitness and friends) is two fills, the second one added to the first.
  // From, step and the heaviest plate (#1163); without a top it is ten plates, as it always was.
  const fill = () => {
    const ws = stackFromStep(first, step, top == null ? 10 : stackCountTo(first, step, top))
    if (!ws.length) {
      toast(t('Enter a valid weight'))
      return
    }
    save(list.length ? [...list, ...ws] : ws)
    if (list.length) {
      setFirst(null)
      setStep(null)
      setTop(null)
    }
  }
  return (
    <>
      <GymOfList kind="stackWeights" exId={ex.id} />
      <div className="small dim" style={{ marginBottom: 10 }}>
        {t(
          'The weights this machine really has, odd steps and all. Progression, deloads, warm-ups and the + and − buttons land only on these.'
        )}
      </div>
      {list.length > 0 ? (
        <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 12 }}>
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
          {t('No list yet, so this exercise steps by its increment as usual.')}
        </div>
      )}
      {/* Two ways in, each with a line saying which (#1163): one weight, or a whole run at once. */}
      <div className="small dim" style={{ margin: '0 0 6px' }}>
        {t('Add one weight:')}
      </div>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        {/* Named with their section for a screen reader (P4): the same sheet has a Weight and a
          Step field for progression and for the 1RM, and they would all be called the same. */}
        <NumberField
          className="input"
          decimal
          value={draft ?? ''}
          onChange={v => setDraft(v)}
          aria-label={nameIn(t('Weight stack'), t('Weight ({0})', unit))}
          placeholder={t('Weight ({0})', unit)}
          onKeyDown={e => {
            if (e.key === 'Enter') add()
          }}
        />
        <Button
          icon="plus"
          aria-label={nameIn(t('Weight stack'), t('Add'))}
          onClick={add}
          style={{ flex: '0 0 auto', width: 'auto' }}
        >
          {t('Add')}
        </Button>
      </div>
      <WeightListPaste unit={unit} onAdd={ws => save([...list, ...ws])} />
      {/* An evenly spaced stack in three numbers, to fix the odd ones on after; with a list already
        there, the same three numbers add a run on top of it. */}
      <div className="small dim" style={{ margin: '6px 0 8px' }}>
        {list.length > 0 ? t('Add an even run on top:') : t('Or fill in a whole run, lightest to heaviest:')}
      </div>
      <>
        <div className="row" style={{ gap: 8, marginBottom: 8 }}>
          <NumberField
            className="input"
            decimal
            value={first ?? ''}
            onChange={setFirst}
            aria-label={nameIn(t('Weight stack'), t('First ({0})', unit))}
            placeholder={t('First ({0})', unit)}
          />
          <NumberField
            className="input"
            decimal
            value={step ?? ''}
            onChange={setStep}
            aria-label={nameIn(t('Weight stack'), t('Step ({0})', unit))}
            placeholder={t('Step ({0})', unit)}
          />
        </div>
        <div className="row" style={{ gap: 8, marginBottom: 8 }}>
          <NumberField
            className="input"
            decimal
            value={top ?? ''}
            onChange={setTop}
            aria-label={nameIn(t('Weight stack'), t('Up to ({0})', unit))}
            placeholder={t('Up to ({0})', unit)}
          />
          <Button onClick={fill} style={{ flex: '0 0 auto', width: 'auto' }}>
            {list.length ? t('Add these') : t('Fill in')}
          </Button>
        </div>
      </>
      {list.length > 0 && (
        <Button variant="danger" onClick={() => save([])} style={{ marginBottom: 8 }}>
          {t('Clear the list')}
        </Button>
      )}
      <div style={{ height: 10 }} />
    </>
  )
}
