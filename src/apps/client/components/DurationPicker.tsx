// The time picker (#166): the value big in the middle with − and + beside it, a row of times under
// it, and "Custom…" for any other one. It took the place of two scroll wheels, on which one step
// was hard to hit with a thumb.
//
// A time in the row is picked and saved with one tap. − and + move by one step (hold one to keep
// going) and a typed time shows as it is typed; those are saved with Done. Closing the sheet any
// other way leaves the setting as it was.
//
// Which times, and how big a step, depends on what is being timed: lib/duration.ts has a set for
// each (REST_TIMES, REST_PAUSE_TIMES, ...).
//
// For a keyboard and a screen reader the value is a spinbutton: arrows step, Page Up and Page Down
// move by four steps, Home and End go to the ends, and it says the whole time ("1 minute 30 seconds").
//
//   durationSheet({ title, value, times: REST_TIMES, max, off, onDone: sec => … })
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '@forklift/core/i18n'
import { useUI } from '../store/useUI.ts'
import {
  REST_MAX,
  REST_TIMES,
  clampDuration,
  durationText,
  fmtDuration,
  parseDuration,
  stepDuration,
  type Times
} from '../lib/duration.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { Button, Stepper } from './ui.tsx'

interface DurationSheetOptions {
  title: string
  /** Where it opens, in seconds. */
  value: number
  /** The times on offer and the steps between them. */
  times?: Times
  min?: number
  max?: number
  /** What 0 is called ("Off", "No timer"); gives it a place in the row. */
  off?: string | null
  footer?: ReactNode
  /** The time, in seconds. `touched` is false for Done on a picker nobody changed. */
  onDone: (sec: number, touched: boolean) => void
}

function DurationSheet({
  title,
  value,
  times = REST_TIMES,
  min = 0,
  max = REST_MAX,
  off = null,
  footer,
  onDone,
  close
}: DurationSheetOptions & { close: () => void }) {
  const [v, setV] = useState(clampDuration(value, min, max))
  const [touched, setTouched] = useState(false)
  // What is typed under Custom…; null while that field is closed.
  const [text, setText] = useState<string | null>(null)
  // What was set before the typing started: an emptied field goes back to it.
  const before = useRef({ v, touched })
  const input = useRef<HTMLInputElement>(null)
  // Measured from the block around the field, which stays when Custom… closes the field again.
  const block = useRef<HTMLDivElement>(null)
  const onFocus = useSheetKeyboard(block)
  const typing = text !== null
  useEffect(() => {
    if (typing) input.current?.focus()
  }, [typing])

  const save = (sec: number, changed: boolean) => {
    close()
    onDone(sec, changed)
  }
  const set = (sec: number) => {
    setV(clampDuration(sec, min, max))
    setTouched(true)
    // The field no longer says what is set.
    if (typing) {
      before.current = { v: clampDuration(sec, min, max), touched: true }
      setText('')
    }
  }
  const type = (raw: string) => {
    setText(raw)
    const sec = parseDuration(raw, times.digits)
    setV(sec === null ? before.current.v : clampDuration(sec, min, max))
    setTouched(sec === null ? before.current.touched : true)
  }
  const key = (e: KeyboardEvent) => {
    const go = (dir: 1 | -1, steps: number) => {
      let to = v
      for (let i = 0; i < steps; i++) to = stepDuration(to, dir, times)
      return to
    }
    const to = (
      {
        ArrowUp: () => go(1, 1),
        ArrowDown: () => go(-1, 1),
        PageUp: () => go(1, 4),
        PageDown: () => go(-1, 4),
        Home: () => min,
        End: () => max
      } as Record<string, (() => number) | undefined>
    )[e.key]
    if (!to) return
    e.preventDefault()
    set(to())
  }

  const chips = [...(off !== null && min <= 0 ? [0] : []), ...times.presets.filter(s => s >= min && s <= max && s > 0)]
  return (
    <>
      <h3>{title}</h3>
      <Stepper
        className={'dp' + (off !== null && v === 0 ? ' word' : '')}
        value={v}
        min={min}
        max={max}
        onStep={(n, _step, dir) => stepDuration(n, dir, times)}
        onChange={set}
        ariaLabel={title}
        display={
          <span
            className="dp-read"
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- it shows a time such as 1:30, which no number input does
            role="spinbutton"
            tabIndex={0}
            aria-label={title}
            aria-valuenow={v}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuetext={durationText(v, { off })}
            onKeyDown={key}
          >
            {fmtDuration(v, { off })}
          </span>
        }
      />
      <div ref={block} className="kb-lift">
        <div className="chips fit dp-times">
          {chips.map(sec => (
            <button
              key={sec}
              type="button"
              className={'chip nocap' + (sec === v && !typing ? ' on' : '')}
              aria-pressed={sec === v && !typing}
              aria-label={durationText(sec, { off })}
              onClick={() => save(sec, true)}
            >
              {fmtDuration(sec, { off })}
            </button>
          ))}
          <button
            type="button"
            className={'chip nocap' + (typing ? ' on' : '')}
            aria-expanded={typing}
            onClick={() => {
              before.current = { v, touched }
              setText(typing ? null : '')
            }}
          >
            {t('Custom…')}
          </button>
        </div>
        {typing && (
          <input
            ref={input}
            className="input dp-type"
            type="text"
            inputMode="numeric"
            enterKeyHint="done"
            autoComplete="off"
            maxLength={8}
            value={text}
            placeholder={t('Type {0} for {1}', ...times.example)}
            aria-label={t('Type {0} for {1}', ...times.example)}
            onFocus={onFocus}
            onChange={e => type(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter') return
              // Closing hands the focus back to the row, and this Enter would press it again.
              e.preventDefault()
              save(v, touched)
            }}
          />
        )}
      </div>
      {footer && <p className="dim small dp-foot">{footer}</p>}
      <Button variant="primary" onClick={() => save(v, touched)}>
        {t('Done')}
      </Button>
      <div style={{ height: 8 }} />
    </>
  )
}

/** Opens the picker in a bottom sheet; `onDone` runs with a time within [min, max]. */
export function durationSheet(options: DurationSheetOptions) {
  return useUI.getState().openSheet((close: () => void) => <DurationSheet {...options} close={close} />)
}
