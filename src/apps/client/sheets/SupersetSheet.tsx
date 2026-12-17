import { useRef, useState } from 'react'
import { t } from '@forklift/core/i18n'
import Stepper from '../components/Stepper.ts'
import { durationSheet } from '../components/DurationPicker.tsx'
import { SG_NAME_MAX } from '@forklift/core/superset-meta'
import {
  type CircuitCfg,
  type CircuitField,
  cleanCircuit,
  defaultCircuit,
  type ModeField,
  timedModeOf
} from '../lib/circuit.ts'
import { modeName, modeOptions } from '../lib/circuit-copy.ts'
import { REST_MAX, fmtRest, fmtDuration } from '../lib/duration.ts'
import { Button, SelectRow, Row } from '../components/ui.tsx'
import { useStore } from '../store/useStore.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { ui } from './shared.ts'

// A superset's own name and rest between rounds (#292), from the routine editor.
// A group's settings: its name, and how it is done (lib/circuit.ts). A superset at your own pace,
// or on the clock: a circuit, an AMRAP, an EMOM, intervals or the run/walk program. Each type shows
// only what it needs, so an EMOM asks for two numbers and nothing else.
const SUPERSET = {
  value: 'superset',
  label: t('Superset'),
  subtitle: t('Back-to-back, at your own pace. The classic.')
}
/** What a group's settings sheet edits: its name, its rest and its clock. */
export interface GroupMeta {
  name?: string
  rest?: number
  circuit?: CircuitCfg | null
}
/** One of a mode's numbers: a length in seconds opens the time picker, a count has − and +. */
function FieldRow({ field, value, onChange }: { field: ModeField; value: number; onChange: (v: number) => void }) {
  const title = t(field.title)
  const { icon, times, min, max } = field
  if (!times)
    return (
      <Row icon={icon} title={title}>
        <Stepper value={value} min={min} max={max} decimal={false} ariaLabel={title} onChange={onChange} />
      </Row>
    )
  const off = min === 0 ? t('Off') : null
  return (
    <Row
      icon={icon}
      iconTint="var(--orange)"
      title={title}
      value={fmtDuration(value, off ? { off } : {})}
      accessory="chevron"
      onClick={() => durationSheet({ title, value, times, min, max, off, onDone: onChange })}
    />
  )
}

/** The group's own rest after each round. A superset without one rests as long as its longest exercise. */
function RoundRestRow({ rest, clock, onChange }: { rest: number; clock: boolean; onChange: (v: number) => void }) {
  const title = t('Rest after each round')
  const off = clock ? t('Off') : t('Longest exercise rest')
  const footer = clock ? null : t('Without one, the superset rests as long as its longest exercise rest.')
  return (
    <Row
      icon="timer"
      iconTint="var(--orange)"
      title={title}
      value={rest > 0 ? fmtRest(rest) : off}
      accessory="chevron"
      onClick={() => durationSheet({ title, value: rest, max: REST_MAX, off, footer, onDone: onChange })}
    />
  )
}

/** The numbers of the mode the group runs on, as the mode lists them (lib/circuit/modes). */
function ClockRows({ circuit, onChange }: { circuit: CircuitCfg; onChange: (c: CircuitCfg | null) => void }) {
  const mode = timedModeOf(circuit)
  if (!mode) return null
  const values = circuit as Partial<Record<CircuitField, number>>
  const note = mode.note?.(circuit)
  return (
    <>
      {(Object.entries(mode.fields) as [CircuitField, ModeField][]).map(([key, field]) => (
        <FieldRow
          key={key}
          field={field}
          value={values[key] ?? 0}
          onChange={v => onChange(cleanCircuit({ ...circuit, [key]: v }))}
        />
      ))}
      {note && <Row icon="info" title={note.title} subtitle={note.subtitle} />}
    </>
  )
}

function SupersetSettings({
  meta,
  onSave,
  close,
  single = false
}: {
  meta: GroupMeta
  onSave: (meta: GroupMeta) => void
  close: () => void
  single?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const onFocus = useSheetKeyboard(inputRef)
  const [name, setName] = useState(meta.name || '')
  const [rest, setRest] = useState(meta.rest || 0)
  const [circuit, setCircuitCfg] = useState(cleanCircuit(meta.circuit))
  const mode = timedModeOf(circuit)
  // The type it opened with stays a choice, also when it is switched off in Settings.
  const timers = modeOptions(
    useStore(s => s.S),
    timedModeOf(meta.circuit)?.id
  )
  const types = single ? timers : [SUPERSET, ...timers]
  const save = () => {
    onSave({ name: name.trim().slice(0, SG_NAME_MAX), rest, circuit })
    close()
  }
  return (
    <>
      <h3>{modeName(circuit)}</h3>
      <input
        ref={inputRef}
        className="input"
        type="text"
        maxLength={SG_NAME_MAX}
        value={name}
        placeholder={t('Name, e.g. Arm finisher')}
        onFocus={onFocus}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') save()
        }}
      />
      <div style={{ height: 12 }} />
      {types.length > 1 && (
        <div className="list">
          <SelectRow
            icon="stopwatch"
            title={t('How it runs')}
            sheetTitle={t('How it runs')}
            value={mode?.id ?? SUPERSET.value}
            // Superset is no mode's id, so picking it takes the clock off.
            onChange={(v: string) => setCircuitCfg(defaultCircuit(v))}
            options={types}
          />
        </div>
      )}
      {mode && (
        <div className="small dim" style={{ margin: '6px 2px 0' }}>
          {t(mode.hint)}
        </div>
      )}
      <div style={{ height: 12 }} />
      <div className="list">
        {circuit && <ClockRows circuit={circuit} onChange={setCircuitCfg} />}
        {(!mode || mode.roundRest) && <RoundRestRow rest={rest} clock={!!mode} onChange={setRest} />}
      </div>
      {mode && (
        <div className="small dim" style={{ margin: '6px 2px 0' }}>
          {t('Each exercise is a station. Its own reps and weight are what one round asks for.')}
        </div>
      )}
      <div style={{ height: 18 }} />
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
    </>
  )
}
export const supersetSheet = (meta: GroupMeta, onSave: (meta: GroupMeta) => void, opts: { single?: boolean } = {}) =>
  ui().openSheet(close => <SupersetSettings meta={meta} onSave={onSave} close={close} single={!!opts.single} />)
