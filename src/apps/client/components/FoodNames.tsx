// "You call it": one field on a food's page for the names this person knows it by ("chickpeas" for a can that
// only says "pois chiches"). The first is shown in place of the real name, for them alone; a search finds it by all.
import { useState, type ChangeEvent } from 'react'
import { t } from '@forklift/core/i18n'
import { alsoCalled, namesTyped, savedNames } from '../lib/food-names.ts'
import { useUnsaved } from '../lib/unsaved.ts'
import { nameFood, useFoodNames, useNamesWaiting } from '../store/useFoodNames.ts'
import { useUI } from '../store/useUI.ts'
import { Button, TextArea } from './ui.tsx'

const COMMA = ', '
/** About this many letters fit on a line at 360 px. */
const LINE = 34

export function FoodNamesField({ foodId }: { foodId: string }) {
  const { names: all, known, served } = useFoodNames(true)
  const waits = useNamesWaiting(s => s.waiting.some(w => w.foodId === foodId))
  // what is typed, and the names there were when that began
  const [typed, setTyped] = useState<{ text: string; before: readonly string[] } | null>(null)
  const now = all.get(foodId)?.names ?? []
  const text = typed?.text ?? now.join(COMMA)
  const own = namesTyped(text).names
  const { names, problem } = namesTyped((typed ? savedNames(own, typed.before, now) : own).join(COMMA))
  const changed = typed !== null && names.join(COMMA) !== now.join(COMMA)
  useUnsaved(changed)
  // Only once the server said which there are, or this phone holds some: none is written over unseen.
  if (!served || (!known && !waits && typed === null)) return null
  const same = alsoCalled(all, foodId, names)
  const save = () => {
    nameFood(foodId, names, [...(typed?.before ?? []), ...now])
    setTyped(null)
    useUI.getState().toast(names.length ? t('Names saved') : t('Names removed'))
  }
  return (
    <section className="fnote">
      <h2 className="sect-t">
        <label htmlFor="fnames">{t('You call it')}</label>
      </h2>
      <TextArea
        id="fnames"
        className="fnames"
        rows={Math.min(5, Math.max(1, Math.ceil(text.length / LINE)))}
        value={text}
        placeholder={t('chickpeas, garbanzos')}
        aria-describedby="fnames-help"
        onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
          const { value } = e.target
          setTyped(was => ({ text: value, before: was?.before ?? now }))
        }}
      />
      <p id="fnames-help" className="muted small fnames-help">
        {t(
          'Your own names, with commas between. The first is the one shown, the others only help to find it. Only you see them.'
        )}
      </p>
      {same.map(o => (
        <p key={o.name + o.called} className="muted small fnames-help">
          {t('You call {0} “{1}” too. A search shows the one you eat more first.', o.name, o.called)}
        </p>
      ))}
      {problem && (
        <p className="small food-miss fnames-help" role="alert">
          {problem}
        </p>
      )}
      {changed && (
        <Button size="sm" variant="primary" disabled={!!problem} onClick={save}>
          {t('Save names')}
        </Button>
      )}
    </section>
  )
}
