// Drop sets and rest-pause bursts: they extend the set's own row, with no long rest and no new set. A
// planned exercise arrives with them filled in (applyIntensifierPlan), and every value can be edited.
import { Fragment } from 'react'
import { t } from '@forklift/core/i18n'
import { clustersOf, dropsOf, isClusterSet, isDropSet, isRestPauseSet } from '@forklift/core/workout-model'
import Icon from '../../components/Icon.tsx'
import { nameIn } from '../../lib/a11y-name.ts'
import { PlateLine } from './PlateLine.tsx'
import { StepCell, stepFrom } from './SetCells.tsx'
import type { SetRow } from '@forklift/core/model'
import { sideKey, type Sides } from './types.ts'
import type { Block } from './block.ts'

function RemoveExtra({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="iconbtn" aria-label={label} onClick={onClick}>
      <Icon name="xmark" />
    </button>
  )
}

/** The drops and bursts of a row, or of one `side` of it (or of both at once): the intensifier is logged per limb (issue #60). */
export function SetExtras({ b, s, i, side }: { b: Block; s: SetRow; i: number; side?: Sides }) {
  const { names, edit, columns, loading } = b
  const row: SetRow = side && s.sides ? (s.sides[sideKey(side)] ?? {}) : s
  const cls = 'subrow' + (row.done ? ' done' : '')
  const say = (name: string, heading: string) => (what?: string) => names.inSub(s, i, name, nameIn(heading, what), side)
  return (
    <>
      {dropsOf(row).map((d, di) => {
        const name = t('Drop {0}', di + 1)
        const change = (field: string) => (v: number | null) => edit.drop(i, di, field, v, side)
        return (
          <Fragment key={'d' + di}>
            <div className={cls}>
              <span className="subn">{name}</span>
              <StepCell
                cls="mini"
                label={say(name, columns.first.hd)}
                value={d.w}
                decimal
                onChange={change('w')}
                onStep={dir => change('w')(columns.stepLoad(d.w, columns.first.step ?? 0, dir))}
              />
              <StepCell
                cls="mini"
                label={say(name, columns.second.hd)}
                value={d.r}
                decimal={false}
                onChange={change('r')}
                onStep={dir => change('r')(stepFrom(d.r, dir))}
              />
              <RemoveExtra label={names.inSub(s, i, name, t('Remove'), side)} onClick={() => edit.removeDrop(i, di)} />
            </div>
            {(!side || side === 'both') && <PlateLine loading={loading} at={`${i}:d${di}`} />}
          </Fragment>
        )
      })}
      {clustersOf(row).map((c, ci) => {
        const name = isClusterSet(s) ? t('Mini-set {0}', ci + 1) : t('Burst {0}', ci + 1)
        const change = (v: number | null) => edit.burst(i, ci, v, side)
        return (
          <div className={cls} key={'c' + ci}>
            <span className="subn">{name}</span>
            <StepCell
              cls="mini"
              label={say(name, columns.second.hd)}
              value={c.r}
              decimal={false}
              onChange={change}
              onStep={dir => change(stepFrom(c.r, dir))}
            />
            <span className="dim small">{c.restSec}s</span>
            <RemoveExtra label={names.inSub(s, i, name, t('Remove'), side)} onClick={() => edit.removeBurst(i, ci)} />
          </div>
        )
      })}
    </>
  )
}

/** "+ Drop" and "+ Burst" on every set, for who has the set shortcuts on (Workout controls). */
export function ExtraShortcuts({ b, s, i }: { b: Block; s: SetRow; i: number }) {
  const burst = isClusterSet(s) ? t('+ Mini-set') : t('+ Burst')
  return (
    <div className="setextra">
      {!isRestPauseSet(s) && (
        <button className="chip add" aria-label={b.names.inSet(s, i, t('+ Drop'))} onClick={() => b.edit.addDrop(i)}>
          <Icon name="arrowDown" />
          {t('+ Drop')}
        </button>
      )}
      {!isDropSet(s) && (
        <button className="chip add" aria-label={b.names.inSet(s, i, burst)} onClick={() => b.edit.addBurst(i)}>
          <Icon name="bolt" />
          {burst}
        </button>
      )}
    </div>
  )
}
