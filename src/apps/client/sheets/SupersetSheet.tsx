import { useRef, useState } from 'react'
import { t } from '@forklift/core/i18n'
import Stepper from '../components/Stepper.ts'
import { durationSheet } from '../components/DurationPicker.tsx'
import { SG_NAME_MAX } from '@forklift/core/superset-meta'
import { type CircuitCfg, cleanCircuit, defaultCircuit, RUNWALK, RUNWALK_WARM } from '../lib/circuit.ts'
import { modeName, MODE_HINT } from '../lib/circuit-copy.ts'
import { CAP_TIMES, EVERY_TIMES, INTERVAL_TIMES, REST_MAX, fmtRest, fmtDuration, type Times } from '../lib/duration.ts'
import { Button, SelectRow, Row } from '../components/ui.tsx'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { ui } from './shared.ts'

// A superset's own name and rest between rounds (#292), from the routine editor.
// A group's settings: its name, and how it is done (lib/circuit.ts). A superset at your own pace,
// or on the clock: a circuit, an AMRAP, an EMOM, intervals or the run/walk program. Each type shows
// only what it needs, so an EMOM asks for two numbers and nothing else.
const CIRCUIT_TYPES = ['superset', 'circuit', 'amrap', 'emom', 'intervals', 'runwalk']
const typeOf = (c: CircuitCfg | null): string =>
  !c ? 'superset' : 'program' in c && c.program === 'runwalk' ? 'runwalk' : c.mode
/** What a group's settings sheet edits: its name, its rest and its clock. */
export interface GroupMeta {
  name?: string
  rest?: number
  circuit?: CircuitCfg | null
}
/** The numbers a clock's rows edit; each mode has some of them (lib/circuit.ts CircuitCfg). */
type CircuitField = 'rounds' | 'gap' | 'cap' | 'every' | 'count' | 'work' | 'rest' | 'level'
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
  const type = typeOf(circuit)
  const patch = (p: Partial<Record<CircuitField, number>>) => setCircuitCfg(c => cleanCircuit({ ...c, ...p }))
  // A row is only drawn for its own mode's fields, so the field is there whenever it is read.
  const valueOf = (field: CircuitField) => (circuit as Partial<Record<CircuitField, number>> | null)?.[field] ?? 0
  const save = () => {
    onSave({ name: name.trim().slice(0, SG_NAME_MAX), rest, circuit })
    close()
  }
  const pick = (v: string) => setCircuitCfg(v === 'superset' ? null : defaultCircuit(v))
  const typeName = (v: string) =>
    v === 'superset' ? t('Superset') : modeName(v === 'runwalk' ? { program: 'runwalk' } : { mode: v })
  const timeRow = (
    icon: string,
    title: string,
    field: CircuitField,
    times: Times,
    { min = 0, max = REST_MAX, off = null as string | null } = {}
  ) => (
    <Row
      icon={icon}
      iconTint="var(--orange)"
      title={title}
      value={fmtDuration(valueOf(field), off ? { off } : {})}
      accessory="chevron"
      onClick={() =>
        durationSheet({ title, value: valueOf(field), times, min, max, off, onDone: v => patch({ [field]: v }) })
      }
    />
  )
  const countRow = (icon: string, title: string, field: CircuitField, min: number, max: number) => (
    <Row icon={icon} title={title}>
      <Stepper
        value={valueOf(field)}
        min={min}
        max={max}
        decimal={false}
        ariaLabel={title}
        onChange={v => patch({ [field]: v })}
      />
    </Row>
  )
  const roundRest = (
    <Row
      icon="timer"
      iconTint="var(--orange)"
      title={t('Rest after each round')}
      value={rest > 0 ? fmtRest(rest) : type === 'superset' ? t('Longest exercise rest') : t('Off')}
      accessory="chevron"
      onClick={() =>
        durationSheet({
          title: t('Rest after each round'),
          value: rest,
          max: REST_MAX,
          off: type === 'superset' ? t('Longest exercise rest') : t('Off'),
          footer:
            type === 'superset' ? t('Without one, the superset rests as long as its longest exercise rest.') : null,
          onDone: setRest
        })
      }
    />
  )
  return (
    <>
      <h3>{type === 'superset' ? t('Superset') : typeName(type)}</h3>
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
      <div className="list">
        <SelectRow
          icon="stopwatch"
          title={t('How it runs')}
          sheetTitle={t('How it runs')}
          value={type}
          onChange={pick}
          options={CIRCUIT_TYPES.filter(v => !(single && v === 'superset')).map(v => ({
            value: v,
            label: typeName(v),
            subtitle: t(MODE_HINT[v])
          }))}
        />
      </div>
      {circuit && (
        <div className="small dim" style={{ margin: '6px 2px 0' }}>
          {t(MODE_HINT[type])}
        </div>
      )}
      <div style={{ height: 12 }} />
      <div className="list">
        {type === 'superset' && roundRest}
        {type === 'circuit' && (
          <>
            {countRow('repeat', t('Rounds'), 'rounds', 1, 50)}
            {timeRow('timer', t('Rest between stations'), 'gap', INTERVAL_TIMES, { max: 300, off: t('Off') })}
            {roundRest}
          </>
        )}
        {type === 'amrap' && timeRow('stopwatch', t('Time cap'), 'cap', CAP_TIMES, { min: 60, max: 3600 })}
        {type === 'emom' && (
          <>
            {timeRow('stopwatch', t('A new interval every'), 'every', EVERY_TIMES, { min: 10, max: 600 })}
            {countRow('repeat', t('Intervals'), 'count', 1, 99)}
          </>
        )}
        {type === 'intervals' && (
          <>
            {timeRow('bolt', t('Work'), 'work', INTERVAL_TIMES, { min: 5, max: 3600 })}
            {timeRow('timer', t('Rest'), 'rest', INTERVAL_TIMES, { max: 600, off: t('Off') })}
            {countRow('repeat', t('Rounds'), 'rounds', 1, 50)}
            {roundRest}
          </>
        )}
        {type === 'runwalk' && (
          <>
            {countRow('figureRun', t('Level'), 'level', 1, RUNWALK.length)}
            <Row
              icon="info"
              title={t(
                'Run {0}, walk {1}, {2} times',
                fmtDuration(valueOf('work')),
                fmtDuration(valueOf('rest')),
                valueOf('rounds')
              )}
              subtitle={t('After a {0} warm-up walk.', fmtDuration(RUNWALK_WARM))}
            />
          </>
        )}
      </div>
      {circuit && (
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
