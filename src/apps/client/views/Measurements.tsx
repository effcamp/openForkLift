import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { editGymRecords, useMeasurements } from '../store/gym-records.ts'
import { useUI } from '../store/useUI.ts'
import DateField from '../components/DateField.tsx'
import {
  SHOWN_FIELDS,
  isFieldOn,
  isOwnField,
  MEASUREMENT_KEYS,
  emptyMeasurement,
  enabledMeasurementFields,
  fromMeasurementDisplay,
  latestMeasurement,
  measurementEntryHasValues,
  measurementSeries,
  measurementUnit,
  measurementValue,
  normalizeMeasurementEntry,
  toMeasurementDisplay,
  normalizeMeasurementsState,
  CUSTOM_MEASUREMENT_UNITS,
  customMeasurementUnits,
  measurementUnitLabel,
  zeroIsReading,
  lengthUnitOf,
  BP_KEY,
  pairKeys,
  bpOf,
  bpText,
  bpSeries,
  bpProblem,
  MEASUREMENT_NOTE_MAX,
  type CustomMeasurement,
  type MeasurementEntry,
  onePerDay,
  type MeasurementField
} from '@forklift/core/measurements'
import { moveRound, roundSpots } from '@forklift/core/measure-round'
import { bandOf, changeBetween, errorOf, type MeasuredChange } from '@forklift/core/measure-error'
import { newReadingId } from '@forklift/core/weigh-ins'
import { CheckinReminderRow } from '../components/CheckinReminder.tsx'
import { fmtDate, fmtNum, todayISO, uid } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { nameIn } from '../lib/a11y-name.ts'
import { scaleGlance } from '../lib/scale-course.ts'
import LineChart, { type ChartPoint } from '../components/LineChart.tsx'
import Icon from '../components/Icon.tsx'
import { Button, NumberField, Row, Section, Segmented, SelectRow, Switch, TextField } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { confirmSheet } from '../sheets.tsx'
import type { State } from '@forklift/core/model'
import './measure-round.css'

/** A field's value as the form holds it, in display units; null for empty. */
type FormValues = Record<string, number | null | undefined>

// Every write leaves the list in its one-entry-per-day shape (normalizeMeasurementsState).
const update = (fn: (s: State) => void) =>
  editGymRecords(s => {
    fn(s)
    normalizeMeasurementsState(s)
  })
/** The measurements, one entry for each day. */
function useDays(): MeasurementEntry[] {
  const all = useMeasurements()
  return useMemo(() => onePerDay(all), [all])
}
const toast = (message: string) => useUI.getState().toast(message)

// The label after a number: empty for a unitless field (#718).
const fieldUnit = (field: MeasurementField | undefined, profileUnit: string) =>
  measurementUnitLabel(measurementUnit(profileUnit, field))
const unitOptions = (units: readonly string[]) =>
  units.map(value => ({ value, label: value === 'none' ? t('No unit') : value }))
const withUnit = (value: number, unit: string) => (unit ? fmtNum(value) + ' ' + unit : fmtNum(value))
const shownValue = (entry: MeasurementEntry | null | undefined, field: MeasurementField, profileUnit: string) => {
  const value = measurementValue(entry, field.key)
  if (value == null) return null
  return toMeasurementDisplay(value, profileUnit, field)
}

// Editing must expose populated fields even if the user disabled them after logging.
function formFields(S: State, source: MeasurementEntry | null | undefined): MeasurementField[] {
  const fields = [...enabledMeasurementFields(S)]
  if (!source) return fields
  for (const f of SHOWN_FIELDS) {
    if (measurementValue(source, f.key) != null && !fields.some(x => x.key === f.key)) fields.push(f)
  }
  for (const o of source.other || []) {
    if (o.value != null && !fields.some(x => x.key === 'other:' + o.id)) {
      // Under the field's name now: a reading keeps the name it was logged under (#1009 renames).
      const def = (S.customMeasurements ?? []).find(c => c.id === o.id)
      fields.push({ key: 'other:' + o.id, label: def?.name || o.name, unit: o.unit, custom: true, group: 'Other' })
    }
  }
  return fields
}

function dateProblem(date: string, sourceDate: string | null, measurements: MeasurementEntry[]) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) return t('Choose a valid date')
  if (date !== sourceDate && measurements.some(e => e.d === date))
    return t('That date already has measurements. Edit it instead.')
  return null
}

// Blood pressure (#313) is one reading of two numbers: both or neither, the top one higher.
function bpMessage(values: FormValues) {
  const bpWhy = bpProblem({ sys: values.bpSys ?? null, dia: values.bpDia ?? null, pulse: values.pulse ?? null })
  if (!bpWhy) return null
  if (bpWhy === 'pair') return t('Blood pressure takes both numbers, like 120 over 80.')
  if (bpWhy === 'order') return t('The first number is the higher one, like 120 over 80.')
  if (bpWhy === 'pulse') return t('That pulse looks off. Check it again?')
  return t('That blood pressure looks off. Check it again?')
}

// A field's number as stored: empty, or a zero that is no reading, is null; else to one decimal.
function readingOf(raw: number | null | undefined, shown: string) {
  return raw == null || (raw === 0 && !zeroIsReading(shown)) ? null : Math.round(raw * 10) / 10
}

function percentProblem(field: MeasurementField, value: number | null, shown: string) {
  if (shown !== '%' || value == null || !(value < 0 || value > 100)) return null
  return field.key === 'bodyFat'
    ? t('Body fat must be between 0 and 100%.')
    : t('{0} must be between 0 and 100%.', field.label)
}

function putReading(base: MeasurementEntry, field: MeasurementField, value: number | null, lengths: string) {
  if (field.custom) {
    const id = field.key.slice(6)
    let item = base.other.find(o => o.id === id)
    // One of the app's own (the flexed arms) before the profile has it.
    if (!item) base.other.push((item = { id, name: field.label, value: null }))
    item.value = fromMeasurementDisplay(value, lengths, field)
    if (field.unit) item.unit = field.unit
  } else if (field.key === 'bodyFat') base.bodyFat = value
  else base[field.key] = value == null ? null : fromMeasurementDisplay(value, lengths, field)
}

/** The day's entry the form describes, or what is wrong with it. */
function entryFrom(
  S: State,
  source: MeasurementEntry | null | undefined,
  date: string,
  fields: MeasurementField[],
  values: FormValues,
  note: string
): MeasurementEntry | string {
  const base = source
    ? normalizeMeasurementEntry(source, S.customMeasurements)
    : emptyMeasurement(date, S.customMeasurements)
  base.d = date
  base.id ??= newReadingId()
  const lengths = lengthUnitOf(S)
  for (const field of fields) {
    const shown = measurementUnit(lengths, field)
    const value = readingOf(values[field.key], shown)
    const why = percentProblem(field, value, shown)
    if (why) return why
    putReading(base, field, value, lengths)
  }
  const cleanNote = note.trim().slice(0, MEASUREMENT_NOTE_MAX)
  if (cleanNote) base.note = cleanNote
  else delete base.note
  if (!measurementEntryHasValues(base) && !cleanNote) return t('Enter at least one measurement')
  // `t` is when the check-in was last saved: the newer one of a day wins a sync merge, the
  // way a weigh-in's does. The chart places it by its date, not by this.
  base.t = Date.now()
  return base
}

function MeasurementLog({ sourceDate, close }: { sourceDate: string | null; close: () => void }) {
  const S = useStore(s => s.S)
  const measurements = useDays()
  const source = sourceDate ? measurements.find(e => e.d === sourceDate) : null
  const fields = formFields(S, source)
  // today until a day is picked, the new one when the sheet is still open after midnight
  const [day, setDay] = useState(source?.d ?? null)
  const date = day ?? todayISO()
  const [values, setValues] = useState<FormValues>(() =>
    Object.fromEntries(fields.map(f => [f.key, shownValue(source, f, lengthUnitOf(S))]))
  )
  const [note, setNote] = useState(source?.note || '')

  const save = () => {
    const why = dateProblem(date, sourceDate, measurements) ?? bpMessage(values)
    if (why) return toast(why)
    const base = entryFrom(S, source, date, fields, values, note)
    if (typeof base === 'string') return toast(base)
    update(state => {
      state.measurements ??= []
      if (sourceDate) {
        state.measurements = state.measurements.filter(e => e.d !== sourceDate)
        moveRound(state, sourceDate, date)
      }
      state.measurements.push(base)
    })
    close()
    toast(t('Measurements saved'))
  }
  const setValue = (key: string, value: number | null) => setValues(v => ({ ...v, [key]: value }))

  return (
    <>
      <h3>{source ? t('Edit measurements') : t('Log measurements')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Fill only what you measured today. Empty fields stay empty.')}
      </div>
      <label className="measure-date">
        <span>{t('Date')}</span>
        <DateField value={date} max={todayISO()} onChange={setDay} label={t('Date')} />
      </label>
      {fields.length ? (
        <div className="measure-form">
          {fields.map(field =>
            field.key === 'bpDia' && fields.some(f => f.key === 'bpSys') ? null : field.key === 'bpSys' ? (
              <BpField key="bp" values={values} setValue={setValue} />
            ) : (
              <label className="measure-field" key={field.key}>
                <span>{t(field.label)}</span>
                <span className="measure-input">
                  <NumberField
                    nullable
                    decimal={!field.kind || field.kind === 'percent'}
                    value={values[field.key]}
                    onChange={(value: number | null) => setValue(field.key, value)}
                  />
                  <i>{fieldUnit(field, lengthUnitOf(S))}</i>
                </span>
              </label>
            )
          )}
        </div>
      ) : (
        <div className="empty small">{t('Choose at least one measurement first.')}</div>
      )}
      <textarea
        className="input measure-note"
        rows={2}
        maxLength={MEASUREMENT_NOTE_MAX}
        value={note}
        aria-label={t('Note')}
        placeholder={t('A note for this check-in (optional), like “after the holidays”.')}
        onChange={e => setNote(e.target.value)}
      />
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={save} disabled={!fields.length && !note.trim()}>
        {t('Save')}
      </Button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={close}>
        {t('Cancel')}
      </Button>
    </>
  )
}

function BpField({ values, setValue }: { values: FormValues; setValue: (key: string, value: number | null) => void }) {
  return (
    <div className="measure-field measure-bp" role="group" aria-label={t('Blood pressure')}>
      <span>{t('Blood pressure')}</span>
      <span className="measure-input">
        <NumberField
          nullable
          decimal={false}
          value={values.bpSys}
          aria-label={t('Systolic')}
          placeholder="120"
          onChange={(value: number | null) => setValue('bpSys', value)}
        />
        <span className="bp-slash" aria-hidden="true">
          /
        </span>
        <NumberField
          nullable
          decimal={false}
          value={values.bpDia}
          aria-label={t('Diastolic')}
          placeholder="80"
          onChange={(value: number | null) => setValue('bpDia', value)}
        />
        <i>mmHg</i>
      </span>
    </div>
  )
}

export function measurementLogSheet(sourceDate: string | null = null) {
  return useUI.getState().openSheet((close: () => void) => <MeasurementLog sourceDate={sourceDate} close={close} />)
}

const setLengths = (value: string) =>
  update(state => {
    state.measureUnit = value
  })
const removeCustom = (field: CustomMeasurement) =>
  confirmSheet({
    title: t('Delete “{0}”?', field.name),
    message: t('Removes the field and every reading logged in it. The other measurements stay.'),
    confirmText: t('Delete'),
    danger: true,
    onConfirm: () =>
      update(state => {
        state.customMeasurements = (state.customMeasurements ?? []).filter(c => c.id !== field.id)
        for (const e of state.measurements ?? [])
          if (Array.isArray(e.other)) e.other = e.other.filter(o => o.id !== field.id)
      })
  })
const switchKeys = (keys: readonly string[], on: boolean) =>
  update(state => {
    // The flexed arms go with the relaxed ones until they are switched themselves: said here, so that they stay as they are.
    for (const f of SHOWN_FIELDS) {
      const id = f.key.slice(6)
      if (!f.custom || state.customMeasurements?.some(c => c.id === id)) continue
      if (keys.some(k => k === f.key || k === id.replace('Flexed', '')))
        (state.customMeasurements ??= []).push({ id, name: f.label, enabled: isFieldOn(state, f.key) })
    }
    const set = new Set(state.measurementEnabled ?? [])
    for (const k of keys) {
      const own = state.customMeasurements?.find(c => 'other:' + c.id === k)
      if (own) {
        own.enabled = on
        continue
      }
      if (on) set.add(k)
      else set.delete(k)
    }
    state.measurementEnabled = [...set]
  })
const toggleCustom = (id: string, on: boolean) =>
  update(state => {
    const item = state.customMeasurements?.find(c => c.id === id)
    if (item) item.enabled = on
  })
const setCustomUnit = (id: string, value: string) =>
  update(state => {
    const item = state.customMeasurements?.find(c => c.id === id)
    if (item && (customMeasurementUnits(item, state.measurements) as readonly string[]).includes(value))
      item.unit = value
  })
const nameTaken = (S: State, clean: string, id: string | null) =>
  (S.customMeasurements ?? []).some(c => c.id !== id && c.name.toLowerCase() === clean.toLowerCase()) ||
  SHOWN_FIELDS.some(f => f.label.toLowerCase() === clean.toLowerCase())
const groups = [...new Set(SHOWN_FIELDS.map(f => f.group))]

function ManageMeasurements({ close }: { close: () => void }) {
  const S = useStore(s => s.S)
  const measurements = useDays()
  const [name, setName] = useState('')
  // A new field's unit: what was picked here, else the lengths' own (#932: it used to start at
  // the weight unit's and forget a pick on every reopen, which read as the unit not sticking).
  const [unitPick, setUnit] = useState<string | null>(null)
  const unit = unitPick || measurementUnit(lengthUnitOf(S), null)
  const lengths = lengthUnitOf(S)
  // A custom field's name (#1009): its readings hang on its id, so a new name keeps every one of
  // them. Empty or taken leaves it as it was.
  const [renaming, setRenaming] = useState<string | null>(null)
  const rename = (field: CustomMeasurement, value: string) => {
    setRenaming(null)
    const clean = String(value || '')
      .trim()
      .slice(0, 60)
    if (!clean || clean === field.name) return
    if (nameTaken(S, clean, field.id)) {
      toast(t('A custom measurement with that name already exists.'))
      return
    }
    update(state => {
      const item = state.customMeasurements?.find(c => c.id === field.id)
      if (item) item.name = clean
    })
  }
  const add = () => {
    const clean = name.trim()
    if (!clean) return
    if (nameTaken(S, clean, null)) {
      toast(t('A custom measurement with that name already exists.'))
      return
    }
    update(state => {
      ;(state.customMeasurements ??= []).push({ id: uid(), name: clean.slice(0, 60), enabled: true, unit })
    })
    setName('')
  }
  return (
    <>
      <h3>{t('Choose measurements')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Keep the logging form focused on the measurements you actually track.')}
      </div>
      {/* Lengths in cm or inches, whatever the weight unit (#932). Stored in cm, so a switch only
        changes how they read. */}
      <div className="sect-b" style={{ marginBottom: 18 }}>
        <SelectRow
          icon="ruler"
          iconTint="var(--teal)"
          title={t('Lengths in')}
          value={lengths}
          onChange={setLengths}
          options={unitOptions(['cm', 'in'])}
        />
      </div>
      {groups.map(group => (
        <Section title={t(group)} key={group} className="measure-options">
          {/* A pair is one switch for all of its keys: blood pressure and the pulse beside it (#313). */}
          {group === 'Health' && <BpSwitch S={S} />}
          {SHOWN_FIELDS.filter(f => f.group === group && !f.pair).map(field => (
            <div className="lrow" key={field.key}>
              <span className="lrow-m">
                <span className="lrow-t">{t(field.label)}</span>
              </span>
              <Switch checked={isFieldOn(S, field.key)} onChange={(on: boolean) => switchKeys([field.key], on)} />
            </div>
          ))}
          {group === 'Other' &&
            (S.customMeasurements ?? [])
              .filter(field => !isOwnField(field.id))
              .map(field => (
                <CustomFieldRow
                  key={field.id}
                  S={S}
                  field={field}
                  measurements={measurements}
                  renaming={renaming === field.id}
                  setRenaming={setRenaming}
                  rename={rename}
                />
              ))}
        </Section>
      ))}
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Logged values keep their type. Add a new measurement to use a different type.')}
      </div>
      <AddCustom unit={unit} setUnit={setUnit} name={name} setName={setName} add={add} />
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}

function BpSwitch({ S }: { S: State }) {
  return (
    <div className="lrow">
      <span className="lrow-m">
        <span className="lrow-t">{t('Blood pressure and pulse')}</span>
        <span className="lrow-s">{t('Systolic over diastolic in mmHg, pulse in bpm')}</span>
      </span>
      <Switch
        checked={pairKeys('bp').every(k => (S.measurementEnabled ?? []).includes(k))}
        onChange={(on: boolean) => switchKeys(pairKeys('bp'), on)}
      />
    </div>
  )
}

function CustomFieldRow({
  S,
  field,
  measurements,
  renaming,
  setRenaming,
  rename
}: {
  S: State
  field: CustomMeasurement
  measurements: MeasurementEntry[]
  renaming: boolean
  setRenaming: (id: string | null) => void
  rename: (field: CustomMeasurement, value: string) => void
}) {
  return (
    <div>
      <div className="lrow">
        {renaming ? (
          <span className="lrow-m">
            <TextField
              autoFocus
              defaultValue={field.name}
              maxLength={60}
              aria-label={t('Rename “{0}”', field.name)}
              onBlur={e => rename(field, e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') e.currentTarget.blur()
                else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  e.currentTarget.value = field.name
                  e.currentTarget.blur()
                }
              }}
            />
          </span>
        ) : (
          <span className="lrow-m">
            <span className="lrow-t">{field.name}</span>
            <span className="lrow-s">{t('Custom')}</span>
          </span>
        )}
        {!renaming && (
          <button
            type="button"
            className="iconbtn"
            aria-label={t('Rename “{0}”', field.name)}
            onClick={() => setRenaming(field.id)}
          >
            <Icon name="pencil" />
          </button>
        )}
        <button
          type="button"
          className="iconbtn"
          aria-label={t('Remove “{0}”', field.name)}
          onClick={() => removeCustom(field)}
        >
          <Icon name="trash" />
        </button>
        <Switch checked={field.enabled !== false} onChange={(on: boolean) => toggleCustom(field.id, on)} />
      </div>
      <SelectRow
        title={t('Measurement unit')}
        value={measurementUnit(lengthUnitOf(S), field)}
        options={unitOptions(customMeasurementUnits(field, measurements))}
        onChange={(value: string) => setCustomUnit(field.id, value)}
      />
    </div>
  )
}

function AddCustom({
  unit,
  setUnit,
  name,
  setName,
  add
}: {
  unit: string
  setUnit: (u: string) => void
  name: string
  setName: (n: string) => void
  add: () => void
}) {
  return (
    <>
      <h4 className="sec">{t('Custom measurement')}</h4>
      <div className="sect-b">
        <SelectRow
          title={t('Measurement unit')}
          value={unit}
          onChange={setUnit}
          options={unitOptions(CUSTOM_MEASUREMENT_UNITS)}
        />
      </div>
      <div className="row" style={{ gap: 8, alignItems: 'stretch' }}>
        <TextField
          value={name}
          maxLength={60}
          placeholder={t('Custom measurement')}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') add()
          }}
        />
        <Button icon="plus" onClick={add} disabled={!name.trim()}>
          {t('Add')}
        </Button>
      </div>
    </>
  )
}

export function manageMeasurementsSheet() {
  return useUI.getState().openSheet((close: () => void) => <ManageMeasurements close={close} />)
}

// The series hold only logged days, so every point has its number.
const chartPoints = (points: { t: number; d: string; y: number | null }[] = []) => points as ChartPoint[]

// What the chart can show: the fields switched on, any with a reading, and blood pressure as one.
function chartFields(S: State): MeasurementField[] {
  const out = enabledMeasurementFields(S)
  for (const field of SHOWN_FIELDS) {
    if (latestMeasurement(S, field.key) && !out.some(f => f.key === field.key)) out.push(field)
  }
  // Systolic and diastolic chart as one: blood pressure, both lines (#313). The pulse stays its own.
  const sys = out.findIndex(f => f.key === 'bpSys' || f.key === 'bpDia')
  if (sys >= 0) out.splice(sys, 0, { key: BP_KEY, label: 'Blood pressure', group: 'Health', kind: 'mmHg' })
  for (let i = out.length - 1; i >= 0; i--) if (out[i]?.key === 'bpSys' || out[i]?.key === 'bpDia') out.splice(i, 1)
  for (const custom of S.customMeasurements ?? []) {
    const key = 'other:' + custom.id
    if (latestMeasurement(S, key) && !out.some(f => f.key === key))
      out.push({ key, label: custom.name, unit: custom.unit, custom: true, group: 'Other' })
  }
  return out
}

/** The chosen field's lines over the range, its latest reading, and what became of it since the first one in the range (or the
    one before, when it is alone in there). Where nobody knows the error there is no change to name, only the one before. */
function chartOf(
  // Its days are one entry each (useDays); the stored ones may be several.
  S: State & { measurements: MeasurementEntry[] },
  key: string | null,
  field: MeasurementField | undefined,
  range: number
) {
  const isBp = key === BP_KEY
  const lengthUnit = lengthUnitOf(S)
  const error = key && !isBp ? errorOf(S, key) : null
  const points = (key && !isBp ? measurementSeries(S, key, range) : []).map(p =>
    key && error ? { ...p, e: toMeasurementDisplay(bandOf(S, key, p.d, error), lengthUnit, null) ?? 0 } : p
  )
  const bpLines = isBp ? bpSeries(S, range) : null
  const unit = isBp ? 'mmHg' : fieldUnit(field, lengthUnit)
  const all = key ? measurementSeries(S, isBp ? 'bpSys' : key) : []
  const latest = all.at(-1)
  const previous = isBp ? undefined : all.at(-2)
  const since = points.length > 1 ? points[0] : previous
  const change = key && error && latest && since ? changeBetween(S, key, since.d, latest.d, error) : null
  const latestBp = isBp && latest ? bpOf(S.measurements.find(e => e.d === latest.d)) : null
  return { isBp, points, bpLines, unit, lengthUnit, latest, previous, error, change, latestBp }
}
type Chart = ReturnType<typeof chartOf>

const removeEntry = (entry: MeasurementEntry) =>
  confirmSheet({
    title: t('Delete measurements?'),
    message: t('Deletes the measurements logged on {0}.', fmtDate(entry.d, true)),
    confirmText: t('Delete'),
    danger: true,
    onConfirm: () => {
      update(state => {
        state.measurements = (state.measurements ?? []).filter(e => e.d !== entry.d)
        moveRound(state, entry.d, null)
      })
      toast(t('Measurements deleted'))
    }
  })

/** The way to what a scale says, which has a page of its own (ScaleStats.tsx). Not there without a scale. */
function FromScaleRow({ S }: { S: State }) {
  const nav = useNavigate()
  const { bodyweight, bodyComp, bwDaily } = S
  const glance = useMemo(() => scaleGlance({ bodyweight, bodyComp, bwDaily }), [bodyweight, bodyComp, bwDaily])
  if (glance === null) return null
  return (
    <div className="sect-b" style={{ marginBottom: 14 }}>
      <Row
        title={t('From your scale')}
        subtitle={glance || undefined}
        accessory="chevron"
        onClick={() => void nav('/stats/scale?from=measurements')}
      />
    </div>
  )
}

export default function Measurements() {
  const S = useStore(s => s.S)
  const measurements = useDays()
  const [range, setRange] = useState(90)
  const available = useMemo(() => chartFields(S), [S])
  const fallback = available.find(f => f.key === 'waist')?.key || available[0]?.key || null
  const [selected, setSelected] = useState<string | null>(fallback)
  const key = available.some(f => f.key === selected) ? selected : fallback
  const field = available.find(f => f.key === key)
  const c = useMemo(() => chartOf({ ...S, measurements }, key, field, range), [S, measurements, key, field, range])
  const recent = [...measurements].reverse()

  return (
    <div className="narrow">
      <PageHeader back="/stats" from={t('Stats')} title={t('Body measurements')} sub={t('Circumference & composition')}>
        <button className="iconbtn" onClick={manageMeasurementsSheet} aria-label={t('Choose measurements')}>
          <Icon name="gear" />
        </button>
      </PageHeader>

      <RoundCard S={S} />

      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <LatestReading c={c} field={field} />
          <Button size="sm" icon="plus" onClick={() => measurementLogSheet()}>
            {t('Log')}
          </Button>
        </div>
        {available.length > 0 && (
          <div className="sect-b measure-select">
            <SelectRow
              title={t('Measurement')}
              sheetTitle={t('Choose measurement')}
              value={key ?? ''}
              onChange={setSelected}
              options={available.map(f => ({ value: f.key, label: t(f.label) }))}
            />
          </div>
        )}
        <Segmented
          className="seg-range"
          value={range}
          onChange={setRange}
          options={[
            { value: 30, label: '1M' },
            { value: 90, label: '3M' },
            { value: 365, label: '1Y' },
            { value: 0, label: t('All') }
          ]}
        />
        <MeasureChart c={c} field={field} />
      </div>

      <FromScaleRow S={S} />

      {/* Check-in reminders (components/CheckinReminder.tsx): how often, bundled into one notification. */}
      {S.checkinShortcut !== false && (
        <div className="sect-b" style={{ marginBottom: 14 }}>
          <CheckinReminderRow page />
        </div>
      )}

      {!available.length && (
        <div className="card">
          <div className="muted small">
            {t('Choose the measurements you want to track, then log your first check-in.')}
          </div>
          <div style={{ height: 10 }} />
          <Button onClick={manageMeasurementsSheet}>{t('Choose measurements')}</Button>
        </div>
      )}

      <div className="row between" style={{ margin: '18px 2px 10px' }}>
        <h4 className="sec" style={{ margin: 0 }}>
          {t('Measurement history')}
        </h4>
        <Button size="sm" variant="ghost" icon="gear" onClick={manageMeasurementsSheet}>
          {t('Fields')}
        </Button>
      </div>
      {recent.length ? (
        <div className="list">
          {recent.map(entry => (
            <HistoryEntry key={entry.d} S={S} entry={entry} />
          ))}
        </div>
      ) : (
        <div className="empty small">{t('No measurements yet')}</div>
      )}
    </div>
  )
}

/** The way into the guided round (views/MeasureRound.tsx), and back into the one of today that was left halfway. */
function RoundCard({ S }: { S: State }) {
  const nav = useNavigate()
  const spots = roundSpots(S, todayISO())
  const done = spots.filter(s => s.state === 'done').length
  const open = spots.some(s => s.state === 'open')
  return (
    <div className="card measure-round-card">
      <Icon name="ruler" />
      <div>
        <b>{t('Measure step by step')}</b>
        <div className="small muted">
          {spots.length
            ? t('{0} of {1} spots measured today', done, spots.length)
            : t('One spot at a time, with a picture of where the tape goes.')}
        </div>
      </div>
      <Button size="sm" variant="primary" onClick={() => void nav('/measurements/round')}>
        {open ? t('Go on') : spots.length ? t('Open') : t('Start')}
      </Button>
    </div>
  )
}

/** A day, with its year when that is not this one. */
const dayOfReading = (d: string) => fmtDate(d, true, d.slice(0, 4) !== todayISO().slice(0, 4))

/** What became of a spot, said only where it is more than the measuring error. */
function ChangeLine({ change, unit }: { change: MeasuredChange; unit: 'cm' | 'in' }) {
  const shown = (cm: number) => toMeasurementDisplay(cm, unit, null) ?? 0
  const day = dayOfReading(change.from.d)
  // The difference of the two values as they are on the screen. An inch is rounded more coarsely than the centimetres it was
  // decided in, and "2.3 in, more than 2.3 in" would be nonsense.
  const by = Math.round((shown(change.to.value) - shown(change.from.value)) * 10) / 10
  const limit = shown(change.limit)
  return (
    <div className="small" style={{ marginTop: 3, color: 'var(--label-2)' }}>
      {change.beyond
        ? t(
            '{0} since {1}, more than the measuring error of about {2}',
            (by > 0 ? '+' : '−') + withUnit(Math.abs(by), unit),
            day,
            withUnit(Math.min(limit, Math.abs(by) - 0.1), unit)
          )
        : t('Since {0} no change beyond the measuring error of about {1}', day, withUnit(limit, unit))}
    </div>
  )
}

function LatestReading({ c, field }: { c: Chart; field: MeasurementField | undefined }) {
  const { latest, latestBp, previous, change, unit } = c
  return (
    <div>
      <div className="muted small">
        {field ? t(field.label) : t('Body measurements')}
        {latest && ' · ' + dayOfReading(latest.d)}
      </div>
      <div className="big" style={{ marginTop: 3 }}>
        {latest ? (
          <>
            {latestBp ? bpText(latestBp) : fmtNum(latest.y)}{' '}
            <span className="muted" style={{ fontSize: 'var(--fs-callout)' }}>
              {unit}
            </span>
          </>
        ) : (
          '–'
        )}
      </div>
      {latestBp?.pulse != null && (
        <div className="small" style={{ marginTop: 3, color: 'var(--label-2)' }}>
          {t('Pulse {0} bpm', latestBp.pulse)}
        </div>
      )}
      {change ? (
        <ChangeLine change={change} unit={c.lengthUnit} />
      ) : (
        previous &&
        latest && (
          <div className="small" style={{ marginTop: 3, color: 'var(--label-2)' }}>
            {t('Before: {0}, on {1}', withUnit(Number(previous.y), unit), dayOfReading(previous.d))}
          </div>
        )
      )}
    </div>
  )
}

function MeasureChart({ c, field }: { c: Chart; field: MeasurementField | undefined }) {
  const { isBp, bpLines, points, unit, error } = c
  return (
    <>
      <div className="chart">
        {isBp ? (
          <LineChart
            points={chartPoints(bpLines?.sys)}
            h={170}
            unit={unit}
            ariaLabel={t('Blood pressure')}
            series={[
              { points: chartPoints(bpLines?.sys), color: 'var(--red)', label: t('Systolic') },
              { points: chartPoints(bpLines?.dia), color: 'var(--blue)', label: t('Diastolic') }
            ]}
          />
        ) : (
          <LineChart
            points={chartPoints(points)}
            h={170}
            unit={unit}
            color="var(--teal)"
            ariaLabel={field ? t(field.label) : t('Body measurements')}
          />
        )}
      </div>
      {error && points.length > 0 && (
        <div className="small muted">
          {error.own
            ? t(
                'Shaded: how much measuring alone can differ, from your own repeated measurements. Two days that overlap may be the same.'
              )
            : t(
                'Shaded: how much measuring alone can differ, a general figure for this spot. Two days that overlap may be the same.'
              )}
        </div>
      )}
      {isBp && (
        <div className="cal-legend" style={{ justifyContent: 'center' }}>
          <span>
            <i style={{ background: 'var(--red)' }} />
            {t('Systolic')}
          </span>
          <span>
            <i style={{ background: 'var(--blue)' }} />
            {t('Diastolic')}
          </span>
        </div>
      )}
    </>
  )
}

function HistoryEntry({ S, entry }: { S: State; entry: MeasurementEntry }) {
  // Blood pressure is one reading, though two numbers (#313).
  const count =
    MEASUREMENT_KEYS.filter(k => k !== 'bpDia' && entry[k] != null).length +
    (entry.other || []).filter(o => o.value != null).length
  const bp = bpOf(entry)
  const previewFields = enabledMeasurementFields(S)
    .filter(f => !f.pair)
    .map(f => ({ field: f, value: shownValue(entry, f, lengthUnitOf(S)) }))
    .filter((x): x is { field: MeasurementField; value: number } => x.value != null)
    .slice(0, bp ? 2 : 3)
  return (
    <div className="card measure-history">
      <div className="row between">
        <div>
          <b>{fmtDate(entry.d, true)}</b>
          <div className="small dim" style={{ marginTop: 2 }}>
            {t(count === 1 ? '{0} measurement' : '{0} measurements', count)}
          </div>
        </div>
        <div className="row" style={{ gap: 4 }}>
          <button
            className="iconbtn"
            onClick={() => measurementLogSheet(entry.d)}
            aria-label={nameIn(fmtDate(entry.d, true), t('Edit'))}
          >
            <Icon name="pencil" />
          </button>
          <button
            className="iconbtn"
            style={{ color: 'var(--red)' }}
            onClick={() => removeEntry(entry)}
            aria-label={nameIn(fmtDate(entry.d, true), t('Delete'))}
          >
            <Icon name="trash" />
          </button>
        </div>
      </div>
      {(previewFields.length > 0 || bp) && (
        <div className="measure-preview">
          {bp && bpText(bp) && (
            <span>
              {t('Blood pressure')} <b>{bpText(bp)}</b>
            </span>
          )}
          {bp?.pulse != null && (
            <span>
              {t('Pulse')} <b>{bp.pulse}</b>
            </span>
          )}
          {previewFields.map(({ field: f, value }) => (
            <span key={f.key}>
              {t(f.label)} <b>{withUnit(value, fieldUnit(f, lengthUnitOf(S)))}</b>
            </span>
          ))}
        </div>
      )}
      {entry.note && <div className="measure-note-line">{entry.note}</div>}
    </div>
  )
}
