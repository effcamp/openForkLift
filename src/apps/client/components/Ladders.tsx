import { useRef, useState, type CSSProperties } from 'react'
import { useStore } from '../store/useStore.ts'
import { editGymRecords, useRoutines } from '../store/gym-records.ts'
import { useUI } from '../store/useUI.ts'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { nameIn, said } from '../lib/a11y-name.ts'
import { uid, exerciseNameText } from '@forklift/core/format'
import { exOr } from '@forklift/core/exercises'
import { allLadders, reachedRung, saveLadder, deleteLadder, STEPS_MAX, NAME_MAX } from '@forklift/core/ladders'
import { isRuleOff, LADDER_TOP, LADDER_BOTTOM } from '@forklift/core/progression'
import { exerciseDetailSheet, exercisePicker, confirmSheet } from '../sheets.tsx'
import { useListReorder, moved } from '../lib/use-list-reorder.ts'
import { DEFAULT_GLYPH, glyphOf } from '../lib/glyphs.ts'
import Icon from './Icon.tsx'
import { Button, TextField } from './ui.tsx'
import type { Exercise, Routine, State } from '@forklift/core/model'

/** A skill ladder (core/ladders.ts): a built-in one, or one of your own with its name. */
interface Ladder {
  id: string
  steps: string[]
  name?: string
  own?: boolean
}

/* Skill ladders (core/ladders.ts): bodyweight chains from easier to harder. Exercises → Ladders
   lists each one with the rungs you reached, and Train it puts the next rung into a routine on
   the Skill ladder rule (core/progression.ts), which names the rung after it once every set hits
   the top. Your own chains are made and edited here too. */

// The built-in chains' names.
const NAME: Record<string, (() => string) | undefined> = {
  'push-up': () => t('Push-up ladder'),
  'pull-up': () => t('Pull-up ladder'),
  dip: () => t('Dip ladder'),
  squat: () => t('Single-leg squat ladder'),
  hinge: () => t('Hinge ladder'),
  core: () => t('Core ladder'),
  handstand: () => t('Handstand ladder')
}
export const ladderName = (l: Ladder): string => (l.own ? (l.name ?? '') : NAME[l.id]?.() || l.id)

/** A rung as it starts in a routine: three sets climbing from 5 to 12 reps on the ladder rule. */
export const rungEntry = (id: string) => ({
  id,
  sets: 3,
  reps: LADDER_TOP,
  repsMin: LADDER_BOTTOM,
  weight: 0,
  mode: 'reps',
  bodyweight: true,
  prog: 'ladder'
})

function TrainIt({ ladder, rung, close }: { ladder: Ladder; rung: number; close: () => void }) {
  const routines = useRoutines()
  const id = ladder.steps[rung] ?? ''
  const ex = exOr(id)
  const put = (rid: string) => {
    let name = ''
    editGymRecords((s: State) => {
      let r: Routine | null | undefined = rid === '_new' ? null : s.routines.find(x => x.id === rid)
      if (!r) {
        r = { id: uid(), name: ladderName(ladder), emoji: DEFAULT_GLYPH, ex: [] }
        s.routines.push(r)
      }
      // A rung of this ladder already in the routine moves up instead of a second one joining.
      const at = r.ex.findIndex(e => ladder.steps.includes(e.id))
      const had = r.ex[at]
      if (had) r.ex[at] = { ...had, ...rungEntry(id), sets: had.sets || 3 }
      else r.ex.push(rungEntry(id))
      name = r.name
    })
    close()
    useUI.getState().toast(t('{0} is in {1}, on the Skill ladder rule.', exerciseNameText(ex), name))
  }
  return (
    <>
      <h3 className={exerciseNameClass(ex)}>{t('Train {0}', exerciseNameFor(ex))}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t(
          'Three sets, from {0} up to {1} reps. Every set at {1} and the next rung is yours.',
          LADDER_BOTTOM,
          LADDER_TOP
        )}
      </div>
      <div className="list">
        {routines.map(r => (
          <button type="button" key={r.id} className="item" onClick={() => put(r.id)}>
            <span className="lrow-i">
              <Icon name={glyphOf(r.emoji)} />
            </span>
            <span className="grow">
              <span className="tt">{r.name}</span>
            </span>
            {r.ex.some(e => ladder.steps.includes(e.id)) && <span className="tag">{t('moves up')}</span>}
            <Icon name="plus" className="chev" />
          </button>
        ))}
        <button type="button" className="item" onClick={() => put('_new')}>
          <span className="lrow-i" style={{ background: 'var(--surface-3)' }}>
            <Icon name="plusCircle" />
          </span>
          <span className="grow">
            <span className="tt">{t('New routine')}</span>
          </span>
          <Icon name="plus" className="chev" />
        </button>
      </div>
    </>
  )
}

function LadderCard({ S, ladder, onEdit }: { S: State; ladder: Ladder; onEdit: (l: Ladder) => void }) {
  const top = reachedRung(S, ladder)
  const next = Math.min(ladder.steps.length - 1, top + 1)
  const ui = useUI.getState()
  return (
    <div className="card ladder-card" data-ladder={ladder.id}>
      <div className="row between" style={{ alignItems: 'baseline', gap: 8 }}>
        <h3 style={{ margin: 0 }}>{ladderName(ladder)}</h3>
        <span className="small muted">
          {top < 0
            ? t('Not started')
            : top >= ladder.steps.length - 1
              ? t('Top rung reached')
              : t('Rung {0} of {1}', top + 1, ladder.steps.length)}
        </span>
      </div>
      <ol className="ladder-steps" aria-label={ladderName(ladder)}>
        {ladder.steps.map((id, i) => {
          const ex = exOr(id)
          const state = i <= top ? 'done' : i === next ? 'next' : 'todo'
          return (
            <li key={id} className={'ladder-step is-' + state}>
              <button type="button" onClick={() => exerciseDetailSheet(ex)}>
                <span className="ladder-dot" aria-hidden="true">
                  {state === 'done' ? <Icon name="check" /> : null}
                </span>
                <span className={'ladder-n ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</span>
                {state === 'next' && <span className="ladder-tag">{top < 0 ? t('Start here') : t('Next up')}</span>}
              </button>
            </li>
          )
        })}
      </ol>
      <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <Button
          size="sm"
          variant="tinted"
          icon="plus"
          aria-label={nameIn(ladderName(ladder), t('Train it'))}
          onClick={() => ui.openSheet((close: () => void) => <TrainIt ladder={ladder} rung={next} close={close} />)}
        >
          {t('Train it')}
        </Button>
        {ladder.own && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={nameIn(ladderName(ladder), t('Edit'))}
            onClick={() => onEdit(ladder)}
          >
            {t('Edit')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** Make or edit one of your own chains: a name and the rungs, easiest first. */
export function LadderEditor({ ladder, close }: { ladder: Ladder | null; close: () => void }) {
  const update = useStore(s => s.update)
  const nameRef = useRef<HTMLInputElement>(null)
  const [steps, setSteps] = useState<string[]>(ladder?.steps ?? [])
  const move = (i: number, d: number) =>
    setSteps(list => {
      const n = [...list]
      const j = i + d
      const a = n[i],
        b = n[j]
      if (a === undefined || b === undefined) return n
      n[i] = b
      n[j] = a
      return n
    })
  // Hold a rung and drag it, like every list in the app; the arrows stay for a keyboard.
  const reorder = useListReorder<HTMLOListElement>(steps.length, (from: number, to: number) =>
    setSteps(list => moved(list, from, to))
  )
  const add = () =>
    exercisePicker(
      (ex: Exercise) => setSteps(list => (list.includes(ex.id) || list.length >= STEPS_MAX ? list : [...list, ex.id])),
      { title: t('Add a rung') }
    )
  const save = () => {
    const name = (nameRef.current?.value || '').trim() || t('My ladder')
    let ok: unknown = null
    update((s: State) => {
      ok = saveLadder(s, { id: ladder?.id, name, steps })
    })
    if (!ok) {
      useUI.getState().toast(t('A ladder needs at least two rungs.'))
      return
    }
    close()
    useUI.getState().toast(t('Saved “{0}”.', name))
  }
  const remove = () =>
    confirmSheet({
      title: t('Delete “{0}”?', ladder?.name ?? ''),
      message: t('The exercises and your history stay. Only the ladder goes.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: () => {
        update((s: State) => {
          deleteLadder(s, ladder?.id ?? '')
        })
        close()
      }
    })
  return (
    <div className="ladder-edit">
      <h3>{ladder ? t('Edit ladder') : t('New ladder')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Easiest first. The Skill ladder rule moves you one rung up when every set hits the top.')}
      </div>
      <TextField
        ref={nameRef}
        defaultValue={ladder?.name || ''}
        placeholder={t('Ladder name')}
        maxLength={NAME_MAX}
        aria-label={t('Ladder name')}
      />
      <ol className="list ladder-edit-list" style={{ marginTop: 12 }} ref={reorder.listRef}>
        {steps.map((id, i) => (
          <li
            key={id}
            className="item"
            data-reorder-row
            data-reorder-key={id}
            style={reorder.rowStyle(i) as CSSProperties}
            {...reorder.press(i)}
          >
            {steps.length > 1 && (
              <button
                type="button"
                className="reorder-grip"
                aria-label={t('Move {0}', said(exerciseNameText(exOr(id))))}
                title={t('Drag to reorder')}
                {...reorder.handle(i)}
              >
                <Icon name="grip" />
              </button>
            )}
            <span className="ladder-num" aria-hidden="true">
              {i + 1}
            </span>
            <span className="grow tt">{exerciseNameFor(exOr(id))}</span>
            <button
              type="button"
              className="vh"
              aria-label={t('Move {0} up', said(exerciseNameText(exOr(id))))}
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              <Icon name="chevronUp" />
            </button>
            <button
              type="button"
              className="vh"
              aria-label={t('Move {0} down', said(exerciseNameText(exOr(id))))}
              disabled={i === steps.length - 1}
              onClick={() => move(i, 1)}
            >
              <Icon name="chevronDown" />
            </button>
            <button
              type="button"
              className="iconbtn"
              aria-label={t('Remove {0}', said(exerciseNameText(exOr(id))))}
              onClick={() => setSteps(list => list.filter(x => x !== id))}
            >
              <Icon name="xmark" />
            </button>
          </li>
        ))}
      </ol>
      {steps.length < STEPS_MAX && (
        <Button variant="tinted" icon="plus" onClick={add}>
          {t('Add a rung')}
        </Button>
      )}
      <div style={{ height: 12 }} />
      <Button variant="primary" disabled={steps.length < 2} onClick={save}>
        {t('Save')}
      </Button>
      {ladder && (
        <>
          <div style={{ height: 8 }} />
          <Button variant="ghost" className="danger" onClick={remove}>
            {t('Delete ladder')}
          </Button>
        </>
      )}
    </div>
  )
}

export function LaddersSheet() {
  const S = useStore(s => s.S)
  const ui = useUI.getState()
  const edit = (l: Ladder | null) => ui.openSheet((close: () => void) => <LadderEditor ladder={l} close={close} />)
  return (
    <div className="ladders">
      <h3 style={{ marginBottom: 2 }}>{t('Skill ladders')}</h3>
      <div className="muted small" style={{ marginBottom: 14 }}>
        {t('Bodyweight moves from easier to harder. Own every set at the top of the range and the next rung is yours.')}
      </div>
      {allLadders(S).map(l => (
        <LadderCard key={(l.own ? 'own:' : '') + l.id} S={S} ladder={l} onEdit={edit} />
      ))}
      <Button variant="tinted" icon="plus" onClick={() => edit(null)}>
        {t('Make your own ladder')}
      </Button>
    </div>
  )
}

export const laddersSheet = () => useUI.getState().openSheet(() => <LaddersSheet />)

/** The way in from Exercises, gone while the Skill ladder rule is switched off (ProgressionRules.tsx). */
export function LaddersButton() {
  const off = useStore(s => isRuleOff(s.S, 'ladder'))
  if (off) return null
  return (
    <Button size="sm" variant="tinted" icon="stairs" onClick={laddersSheet} data-ladders>
      {t('Ladders')}
    </Button>
  )
}
