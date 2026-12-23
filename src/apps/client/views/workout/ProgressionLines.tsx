// What progression decided for this session and why (issue #17), the sets it made lighter since, and the
// next rung of a skill ladder.
import { t } from '@forklift/core/i18n'
import { EXIDX } from '@forklift/core/exercises'
import { fmtNum } from '@forklift/core/format'
import { exView, viewEntry } from '@forklift/core/ex-unit'
import { isShort } from '@forklift/core/cut-sets'
import { stopsEarly } from '@forklift/core/easy-session'
import { shortAim } from '@forklift/core/short-session'
import { easedSets, keepPlannedWeights } from '@forklift/core/effort-target'
import Icon from '../../components/Icon.tsx'
import { progressionGuidance, type Guidance } from '../../lib/progression-copy.ts'
import { LadderNext } from './LadderNext.tsx'
import { effortText } from './PlanLine.tsx'
import { type LiveEntry, useLiveStore } from './types.ts'
import type { Block } from './block.ts'

/**
 * Computed when the session was built, so the reason matches the numbers already in the rows. Rows set for
 * today by a session target (#972) are not the rule's, so its "why" would explain numbers not on screen. The same goes
 * for an exercise made easier today.
 */
export const guidanceOf = ({ entry }: Block): Guidance | null =>
  entry.sessionTarget || entry.easy ? null : progressionGuidance(entry.plan)

function guidanceIcon(plan: LiveEntry['plan']): string {
  if (plan?.kind === 'up') return 'arrowUp'
  if (plan?.kind === 'deload' || plan?.prog?.deload) return 'arrowDown'
  return plan?.kind === 'programme' ? 'calendar' : 'lightbulb'
}

function Reason({ b, guidance }: { b: Block; guidance: Guidance }) {
  const { onProgressionSettings } = b.props
  if (!onProgressionSettings) return null
  const { policyLabel, why, prog } = guidance
  const { plan } = b.entry
  return (
    <button
      type="button"
      className={'progline' + (plan?.kind === 'deload' ? ' warn' : '')}
      aria-label={b.names.inEx(t('Open exercise settings'))}
      onClick={onProgressionSettings}
    >
      <Icon name={guidanceIcon(plan)} />
      <span>
        <strong>{t(policyLabel)}</strong> · {t(...(why as [string, ...unknown[]]))}
        {prog?.rpe != null && b.mode !== 'cardio' && <> · {t('aim for {0}', effortText(b.S, prog.rpe))}</>}
      </span>
    </button>
  )
}

// Sets made lighter because one felt harder than planned, said where it happens, with a way back.
function Eased({ b }: { b: Block }) {
  const { S, entry, entryIdx, cfg, props } = b
  const eased = props.editing ? null : easedSets(viewEntry(S, entry).sets, cfg)
  if (!eased) return null
  const undo = () =>
    useLiveStore.getState().update(s => {
      const e = s.active.entries[entryIdx]
      if (e) e.sets = keepPlannedWeights(e.sets)
    }, true)
  return (
    <output className="progline eased">
      <Icon name="arrowDown" />
      <span>
        {t(
          'That was {0}, with a target of {1}. The sets left are lighter: {2} → {3} {4}.',
          effortText(S, eased.rpe),
          effortText(S, eased.target),
          fmtNum(eased.from),
          fmtNum(eased.to),
          exView(S, entry.id).unit
        )}
      </span>
      <button type="button" className="undo" aria-label={b.names.inEx(t('Undo'))} onClick={undo}>
        {t('Undo')}
      </button>
    </output>
  )
}

// How the one set of a workout short on time is meant (core/short-session.ts).
function ShortAim({ b }: { b: Block }) {
  const { active } = b.S
  const aim = isShort(active) && !b.props.editing ? shortAim(b.S, b.entry) : null
  if (!aim) return null
  return (
    <div className="progline">
      <Icon name="stopwatch" />
      <span>
        {aim === 'top'
          ? t('One top set. Do as many good reps as you have, and stop with 1 or 2 left.')
          : t('One set, to failure.')}
      </span>
    </div>
  )
}

// How far to take the sets of an exercise made easier for today (core/easy-session.ts).
function EasyAim({ b }: { b: Block }) {
  if (b.props.editing || !stopsEarly(b.entry)) return null
  return (
    <div className="progline">
      <Icon name="gauge" />
      <span>{t('Stop each set with about 3 reps left.')}</span>
    </div>
  )
}

export function ProgressionLines({ b, guidance }: { b: Block; guidance: Guidance | null }) {
  const { plan } = b.entry
  // The skill ladder (core/ladders.ts): the next rung, and one tap to put it in the routine.
  const rung = plan?.kind === 'ladder' && plan.next && plan.next in EXIDX ? plan.next : null
  return (
    <>
      {guidance && <Reason b={b} guidance={guidance} />}
      <ShortAim b={b} />
      <EasyAim b={b} />
      <Eased b={b} />
      {rung && <LadderNext entry={b.entry} idx={b.entryIdx} next={rung} />}
    </>
  )
}
