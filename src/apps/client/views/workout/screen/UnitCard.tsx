// One exercise or superset in the workout's list: its header line, and its sets or, folded, one line each.
import { circuitLine } from '../../../lib/circuit-copy.ts'
import { circuitOf } from '../../../lib/circuit.ts'
import { isSkipped, liveRows } from '@forklift/core/cut-sets'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { exerciseNameClass, exerciseNameFor, t, tn } from '@forklift/core/i18n'
import { supersetMeta } from '@forklift/core/superset-meta'
import CircuitCard from '../../../components/CircuitCard.tsx'
import Icon from '../../../components/Icon.tsx'
import { Button } from '../../../components/ui.tsx'
import { nameIn } from '../../../lib/a11y-name.ts'
import { fmtRest } from '../../../lib/duration.ts'
import type { useListReorder } from '../../../lib/use-list-reorder.ts'
import { ExerciseBlock } from '../ExerciseBlock.tsx'
import type { LiveEntry } from '../types.ts'
import { blockProps } from './block-props.ts'
import { pairAt, unpairAt } from './entry-edits.ts'
import type { Flow } from './flow.ts'
import { focusUnit } from './moves.ts'
import { allDone, doneSets, type Session } from './session.ts'
import { bringBack } from './skip-exercise.ts'
import type { Folding } from './use-folding.ts'
import type { ListScroll } from './use-list-scroll.ts'

export interface UnitProps {
  w: Session
  flow: Flow
  fold: Folding
  list: ListScroll
  reorder: ReturnType<typeof useListReorder>
  /** A timed set is running: it writes by index, so nothing moves. */
  working: boolean
  /** Which unit of the list. */
  at: number
}

const labelOf = ({ units }: Session, at: number) =>
  units[at]!.length > 1 ? t('Superset {0} / {1}', at + 1, units.length) : t('Exercise {0} / {1}', at + 1, units.length)
// A superset's heading: its own name and rest between rounds when it has them (#292).
const supersetTitle = (entries: LiveEntry[], u: number[]) => {
  const m = supersetMeta(entries, u, { onTarget: true })
  // A circuit says what it is: "Finisher · AMRAP · 12:00 on the clock" (lib/circuit.ts).
  const circ = circuitOf(entries, u, { onTarget: true })
  if (circ) return m.name ? `${m.name} · ${circuitLine(circ)}` : circuitLine(circ)
  if (m.rest > 0) return t('{0} · back-to-back, {1} rest after each round', m.name || t('Superset'), fmtRest(m.rest))
  return m.name
    ? t('{0} · do these back-to-back, rest when done', m.name)
    : t('Superset · do these back-to-back, rest when done')
}

// A skipped exercise (#475): one greyed line whose tap brings it back with its sets as they were.
function SkippedLine({ entry, onBack }: { entry: LiveEntry; onBack: () => void }) {
  const ex = exOr(entry.id)
  const done = doneSets(entry)
  return (
    <button
      type="button"
      className="wl-summary wl-skipped"
      title={t('Bring it back')}
      aria-label={nameIn(exerciseNameText(ex), t('Skipped')) + '. ' + t('Bring it back')}
      onClick={onBack}
    >
      <span className="row between" style={{ gap: 8 }}>
        <span className={exerciseNameClass(ex)} style={{ fontWeight: 600 }}>
          {exerciseNameFor(ex)}
        </span>
        <span className="row" style={{ gap: 6, flex: 'none' }}>
          {done > 0 && <span className="muted small wl-left">{tn('{0} set', '{0} sets', done)}</span>}
          <span className="tag">{t('Skipped')}</span>
        </span>
      </span>
      <span className="muted small">{t('Tap to bring it back')}</span>
    </button>
  )
}

function UnitHead({ w, fold, reorder, working, at }: UnitProps) {
  const { A, units, unitKeys, cur } = w
  const u = units[at]!
  const key = unitKeys[at]!
  const open = fold.isOpen(key)
  const label = labelOf(w, at)
  const off = u.every(idx => isSkipped(A.entries[idx]))
  const name = u.map((idx: number) => exerciseNameText(exOr(A.entries[idx]!.id))).join(' + ')
  return (
    <div className="wl-hd" {...(working ? {} : reorder.press(at))}>
      <span className="row" style={{ gap: 4 }}>
        {units.length > 1 && !working && (
          <button
            type="button"
            className="reorder-grip"
            aria-label={t('Move {0}', name)}
            title={t('Drag to reorder')}
            {...reorder.handle(at)}
          >
            <Icon name="grip" />
          </button>
        )}
        <span className="muted small">{label}</span>
      </span>
      {!off && (
        <span className="row" style={{ gap: 6 }}>
          {/* One of each per exercise down the list, so each says which (P4): "Exercise 2 / 5: Set current". */}
          {u.includes(cur) ? (
            <span className="tag acc">{t('Current')}</span>
          ) : (
            <button className="chip" aria-label={nameIn(label, t('Set current'))} onClick={() => focusUnit(u[0]!)}>
              {t('Set current')}
            </button>
          )}
          <button
            type="button"
            className="iconbtn wl-fold"
            aria-expanded={open}
            aria-controls={'workout-unit-' + u.join('-')}
            aria-label={nameIn(label, open ? t('Collapse') : t('Open'))}
            onClick={() => fold.setOpen([key], !open)}
          >
            <Icon name={open ? 'chevronUp' : 'chevronDown'} />
          </button>
        </span>
      )}
    </div>
  )
}

// One line per exercise, and the line is the way back in: a tap opens the sets again
// to fix a number, without making it the current exercise.
function FoldedUnit({ entries, onOpen }: { entries: LiveEntry[]; onOpen: () => void }) {
  return (
    <button type="button" className="wl-summary" aria-expanded="false" title={t('Show the sets')} onClick={onOpen}>
      {entries.map((e, k) => (
        <span key={k} className="row between" style={{ gap: 8 }}>
          <span className={exerciseNameClass(exOr(e.id))} style={{ fontWeight: 600 }}>
            {exerciseNameFor(exOr(e.id))}
          </span>
          {isSkipped(e) ? (
            <span className="tag">{t('Skipped')}</span>
          ) : allDone(e) ? (
            <span className="tag acc nocap">
              <Icon name="check" />
              {tn('{0} set', '{0} sets', liveRows(e).length)}
            </span>
          ) : (
            <span className="muted small wl-left">{t('{0} / {1} sets', doneSets(e), liveRows(e).length)}</span>
          )}
        </span>
      ))}
    </button>
  )
}

function SupersetUnit({ w, flow, list, working, at }: UnitProps) {
  const { A, units } = w
  const u = units[at]!
  return (
    <div className="ss-card">
      <div className="ss-hd" style={{ justifyContent: 'space-between' }}>
        <span className="row" style={{ gap: 5 }}>
          <Icon name="link" />
          {supersetTitle(A.entries, u)}
        </span>
        <Button
          size="xs"
          variant="ghost"
          icon="link"
          title={t('Unpair')}
          aria-label={nameIn(labelOf(w, at), t('Unpair'))}
          onClick={() => unpairAt(u[0]!)}
        >
          {t('Unpair')}
        </Button>
      </div>
      {u.map((idx: number, k: number) => {
        const entry = A.entries[idx]!
        return (
          <div key={idx} ref={el => list.bindEx(entry, el)} className="ss-ex" data-exidx={idx}>
            {k > 0 && <div className="ss-amp">+</div>}
            {isSkipped(entry) ? (
              <SkippedLine entry={entry} onBack={() => bringBack(idx)} />
            ) : (
              <ExerciseBlock
                compact
                onSetRowRef={(setIdx: number, el: HTMLElement | null) => list.bindSet(entry, setIdx, el)}
                {...blockProps(w, flow, idx, working)}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

function SingleUnit({ w, flow, working, at }: UnitProps) {
  const { A, units } = w
  const idx = units[at]![0]!
  return (
    <ExerciseBlock
      listed={units.length > 1}
      onPairPrev={idx > 0 ? () => pairAt(idx - 1, idx) : null}
      onPairNext={idx < A.entries.length - 1 ? () => pairAt(idx, idx + 1) : null}
      {...blockProps(w, flow, idx, working)}
    />
  )
}

export function UnitCard(p: UnitProps) {
  const { w, fold, reorder, at } = p
  const u = w.units[at]!
  const key = w.unitKeys[at]!
  const open = fold.isOpen(key)
  const Sets = u.length > 1 ? SupersetUnit : SingleUnit
  const members = u.map(idx => w.A.entries[idx]!)
  const off = members.every(isSkipped)
  return (
    <section
      className={'wl-unit' + (u.includes(w.cur) && !off ? ' cur' : '')}
      data-exidx={u[0]}
      data-unit-key={u.join('-')}
      data-reorder-row
      data-reorder-key={key}
      style={reorder.rowStyle(at)}
    >
      <UnitHead {...p} />
      <div id={'workout-unit-' + u.join('-')}>
        {off ? (
          members.map((entry, k) => (
            <SkippedLine
              key={entry.occurrenceId ?? entry.id}
              entry={entry}
              onBack={() => {
                bringBack((u[0] ?? 0) + k)
                fold.setOpen([key], true)
              }}
            />
          ))
        ) : open ? (
          <>
            <CircuitCard unit={u} />
            <Sets {...p} />
          </>
        ) : (
          <FoldedUnit entries={members} onOpen={() => fold.setOpen([key], true)} />
        )}
      </div>
    </section>
  )
}
