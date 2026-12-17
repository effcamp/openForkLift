import { useState } from 'react'
import { t } from '@forklift/core/i18n'
import { Button } from '../components/ui.tsx'
import { parseWeightList } from '@forklift/core/dumbbells'
import { toast } from './shared.ts'

// Several weights in one go (#926): typed one per line, or pasted from a list or a sheet, comma
// or space separated (core/dumbbells.ts parseWeightList). Folded away behind one button until
// wanted, so the single field stays the simple way in.
export function WeightListPaste({ unit, onAdd }: { unit: string; onAdd: (ws: number[]) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  if (!open)
    return (
      <Button variant="ghost" icon="list" onClick={() => setOpen(true)} style={{ marginBottom: 8 }}>
        {t('Add several at once')}
      </Button>
    )
  const add = () => {
    const ws = parseWeightList(text)
    if (!ws.length) {
      toast(t('Enter a valid weight'))
      return
    }
    onAdd(ws)
    setText('')
    setOpen(false)
    toast(t('Added to the list'))
  }
  return (
    <div style={{ marginBottom: 8 }}>
      {/* The full keyboard, not the number pad: an iPhone's number pad has no Return, no space and
        no second separator, so a list could not be typed on it at all (#926). */}
      <textarea
        className="input"
        rows={4}
        autoFocus
        inputMode="text"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={text}
        onChange={e => setText(e.target.value)}
        aria-label={t('Weights ({0})', unit)}
        placeholder={t('One per line, or like this: 5, 11.3, 18.1')}
        style={{ marginBottom: 8 }}
      />
      <div className="row" style={{ gap: 8 }}>
        <Button
          variant="ghost"
          className="dim"
          onClick={() => {
            setOpen(false)
            setText('')
          }}
        >
          {t('Cancel')}
        </Button>
        <Button variant="primary" icon="plus" onClick={add}>
          {t('Add all')}
        </Button>
      </div>
    </div>
  )
}
