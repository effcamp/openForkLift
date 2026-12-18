import { useStore } from '../store/useStore.ts'
import { exView, storedBar } from '@forklift/core/ex-unit'
import { isBodyweightEq, exOr } from '@forklift/core/exercises'
import { fmtNum, fmtPlate } from '@forklift/core/format'
import { usesBar, hasBarOverride, isNoBar, barTypeWeight, ownBarDefault, barPicks } from '@forklift/core/bar'
import {
  withLoadKind,
  loadKindFor,
  BAR_LIFTS,
  hasOwnPlateUse,
  inventoryFor,
  platesFor,
  withPlateUse,
  baseWeightFor
} from '@forklift/core/plates'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import Stepper from '../components/Stepper.ts'
import { Button, Switch, Segmented, Row } from '../components/ui.tsx'
import { canHaveStack } from '@forklift/core/dumbbells'
import type { ReactNode } from 'react'
import type { ExCfg, Exercise } from '@forklift/core/model'
import { barDefaultsSheet } from './BarDefaultsSheet.tsx'
import { StackEditor } from './StackEditor.tsx'
import { update, toast, ui } from './shared.ts'

// What the picked way of loading means.
const kindNote = (kind: string): string =>
  kind === 'pairs'
    ? t('Plates split over both sides of a bar.')
    : kind === 'single'
      ? t('One stack: a belt, a landmine, a plate-loaded machine, a sled.')
      : t('No plate line under the sets.')

// Where the base weight comes from, and how to go back to the default.
function baseNote({
  noBar,
  bar,
  explicit,
  mine,
  def
}: {
  noBar: boolean
  bar: boolean
  explicit: boolean
  mine: boolean
  def: string
}): string {
  if (noBar) return t('Plates are counted from 0. Turn this off for the default ({0}).', def)
  if (!bar) return t('The machine or sled itself, before any plate goes on. 0 if it is all plates.')
  return explicit
    ? t('Set to 0 to go back to the default ({0}).', def)
    : mine
      ? t('Your bar for this type, set in Your bars.')
      : t('Default for this bar type.')
}

/* ============================ plate loading ============================ */
// One editor for every place an exercise's loading shows up (exercise detail, exercise config,
// mid-workout sheet). Three things, all per exercise and display-only (core/plates.ts):
//   • how the weight is loaded — per side of a bar, one stack, or not plate-loaded at all
//     (S.loadKind; absent = derived from the equipment, so most exercises never store it);
//   • the base weight before any plate goes on — the bar (S.barWeights, profile unit, core/bar.ts;
//     stepping down to 0 clears the override and falls back to the bar type's default), or a
//     sled's / machine's own weight for anything else;
//   • "No bar" for a bar exercise: an explicit 0 (issue #138 — a counterbalanced Smith machine),
//     so the whole total is plates. Distinct from the stepper's 0, which means "default".
// `cfg` is the routine/session config the caller has (its `bodyweight` flag turns a dumbbell
// exercise into "added weight", i.e. a single stack) — the default kind is derived from the
// same thing the workout screen derives it from, so what the editor shows as chosen is what
// the rows do. Without one, the equipment alone decides.
export function BarWeightEditor({ ex, cfg, extra }: { ex: Exercise; cfg?: Partial<ExCfg> | null; extra?: ReactNode }) {
  // In the exercise's own unit (#657): a pinned barbell's bar is 45 lb on a kg profile.
  const st = exView(
    useStore(s => s.S),
    ex.id
  )
  const bar = usesBar(ex)
  const ctx = { ...(cfg || {}), id: ex.id }
  const kind = loadKindFor(st, ctx)
  const explicit = hasBarOverride(st, ex.id)
  const noBar = bar && isNoBar(st, ex.id)
  // What "default" means for this bar: your bar for the type (Settings > Equipment > Your bars),
  // else the built-in one.
  const def = barTypeWeight(st, ex.eq ?? '')
  const mine = bar && ownBarDefault(st, ex.eq ?? '') !== null
  const base = baseWeightFor(st, ex)
  // The kinds a pick would only be restating. With a `cfg` there is one: the same default the
  // rows derive. Without one the equipment decides — and for body-weight equipment that answer
  // ('single', the load being whatever you hang on) is not the one a routine logging the total
  // derives ('none', bodyweight: false), so the segment sits lit on a kind the rows do not use
  // and the pick that would fix it is the only way to say so: both readings are consulted, and
  // it is stored unless it is the default under either. Everything else keeps the plain rule —
  // a dumbbell's cfg-less 'none' is what a dumbbell row derives, and storing it would freeze
  // 'none' onto the exercise everywhere, override the 'single' an added-weight entry derives,
  // and leave no pick that takes the key off again.
  const defaults = cfg
    ? [loadKindFor(null, ctx)]
    : isBodyweightEq(ex.id)
      ? [true, false].map(b => loadKindFor(null, { id: ex.id, bodyweight: b }))
      : [loadKindFor(null, ctx)]
  // Picking what the equipment already implies puts the exercise back on it (a stamped null,
  // core/plates.ts), so a later change of the equipment's own default still reaches it.
  const setKind = (k: string) =>
    update(s => {
      s.loadKind = withLoadKind(s.loadKind, ex.id, defaults.every(d => d === k) ? null : k)
    })
  const setBar = (v: number | null) =>
    update(s => {
      s.barWeights = s.barWeights || {}
      const n = Math.max(0, Math.round((v || 0) * 100) / 100)
      if (n > 0) s.barWeights[ex.id] = storedBar(s, ex.id, n) as number
      else delete s.barWeights[ex.id]
    })
  // A quick pick of the type's own weight takes the override off, so the exercise keeps following
  // your bars instead of freezing today's number onto it.
  const pickBar = (v: number | null) => (v === def ? setBar(0) : setBar(v))
  // "No bar" is a stored 0, which is a different thing from no entry at all: a counterbalanced
  // Smith carriage weighs nothing in your hands, so the plate math and the drop-set steps must
  // start from what you logged (issue #138). Clearing it goes back to the bar type's default.
  const setNoBar = (on: boolean) =>
    update(s => {
      s.barWeights = s.barWeights || {}
      if (on) s.barWeights[ex.id] = 0
      else delete s.barWeights[ex.id]
    })
  return (
    <>
      <Segmented
        className="seg-inline"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'pairs', label: t('Per side') },
          { value: 'single', label: t('Single stack') },
          { value: 'none', label: t('Off') }
        ]}
      />
      <div className="small dim" style={{ margin: '8px 0 12px' }}>
        {kindNote(kind)}
      </div>
      {kind !== 'none' && (
        <>
          {bar && (
            <div className="list menu-list" style={{ marginBottom: 6 }}>
              <Row icon="barbell" title={t('No bar')} subtitle={t('The weight you log is all plates.')}>
                <Switch checked={noBar} onChange={setNoBar} />
              </Row>
            </div>
          )}
          {!noBar && (
            <div className="row cfgrow" style={{ marginBottom: 6 }}>
              <Stepper
                label={bar ? t('Bar ({0})', st.unit) : t('Base weight ({0})', st.unit)}
                value={base}
                step={2.5}
                onChange={setBar}
              />
            </div>
          )}
          {bar && !noBar && (
            <div
              className="chips"
              style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 6 }}
            >
              {[...new Set([def, ...barPicks(st.unit)])].map(w => (
                <button
                  key={w}
                  className={'chip nocap' + (base === w ? ' on' : '')}
                  aria-pressed={base === w}
                  onClick={() => pickBar(w)}
                >
                  {fmtNum(w) + ' ' + st.unit}
                </button>
              ))}
            </div>
          )}
          <div className="small dim" style={{ marginBottom: bar ? 10 : 18 }}>
            {baseNote({ noBar, bar, explicit, mine, def: fmtNum(def) + ' ' + st.unit })}
            {extra ? ' ' + extra : ''}
          </div>
          {/* The profile-wide side of it: one bar weight per type, for every exercise without its own. */}
          {bar && (
            <div className="list menu-list" style={{ marginBottom: 18 }}>
              <Row
                icon="barbell"
                title={t('Your bars')}
                subtitle={t('Set the bar once for every exercise of a type.')}
                accessory="chevron"
                onClick={() => barDefaultsSheet()}
              />
            </div>
          )}
          <PlateUseEditor ex={ex} bar={bar} />
        </>
      )}
    </>
  )
}

// The plate sizes this exercise is loaded with (core/plates.ts plateUseFor): a squat without the
// 2.5s, a bench with them. Its own pick, else the one for every bar lift, else all you own.
function PlateUseEditor({ ex, bar }: { ex: Exercise; bar: boolean }) {
  const st = exView(
    useStore(s => s.S),
    ex.id
  )
  const unit = st.unit === 'lb' ? 'lb' : 'kg'
  const used = platesFor(st, ex.id).map(p => p.w)
  const save = (key: string, sizes: number[] | null) =>
    update(s => {
      s.plateUse = withPlateUse({ unit, plateUse: s.plateUse }, key, sizes)
      // The shared pick replaces this exercise's own, so a later change of it reaches this one too.
      if (key === BAR_LIFTS) s.plateUse = withPlateUse({ unit, plateUse: s.plateUse }, ex.id, null)
    })
  const toggle = (w: number) => {
    const next = used.includes(w) ? used.filter(x => x !== w) : [...used, w]
    if (next.length) save(ex.id, next)
    else toast(t('Keep at least one plate size.'))
  }
  return (
    <>
      <h4 className="sec">{t('Plates you use ({0})', unit)}</h4>
      <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 6 }}>
        {inventoryFor(st).map(({ w }) => (
          <button
            key={w}
            className={'chip nocap' + (used.includes(w) ? ' on' : '')}
            aria-pressed={used.includes(w)}
            onClick={() => toggle(w)}
          >
            {fmtPlate(w)}
          </button>
        ))}
      </div>
      <div className="small dim" style={{ marginBottom: 10 }}>
        {t('Back-off, drop and warm-up sets only land on weights these plates make.')}
      </div>
      {bar && hasOwnPlateUse(st, ex.id) && (
        <Button
          onClick={() => {
            save(BAR_LIFTS, used)
            toast(t('Set for every barbell lift without its own plates'))
          }}
          style={{ marginBottom: 18 }}
        >
          {t('Use these for every barbell lift')}
        </Button>
      )}
    </>
  )
}

// Mid-workout sheet behind the ⋯ menu's "Plate loading" — same values, same editor.
function BarWeightSheet({ exId, cfg, close }: { exId: string; cfg?: Partial<ExCfg> | null; close: () => void }) {
  const ex = exOr(exId)
  return (
    <>
      <h3>{t('Plate loading')}</h3>
      <div className={`muted small ${exerciseNameClass(ex)}`} style={{ marginBottom: 12 }}>
        {exerciseNameFor(ex)}
      </div>
      <BarWeightEditor ex={ex} cfg={cfg} extra={t('Applies to this exercise everywhere, not just this plan.')} />
      {canHaveStack(ex) && (
        <>
          <h4 className="sec">{t('Weight stack')}</h4>
          <StackEditor ex={ex} />
        </>
      )}
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
export const barWeightSheet = (exId: string, cfg?: Partial<ExCfg> | null) =>
  ui().openSheet(close => <BarWeightSheet exId={exId} cfg={cfg} close={close} />)
