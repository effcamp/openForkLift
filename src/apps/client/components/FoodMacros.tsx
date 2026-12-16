// Protein, carbs and fat side by side, each against its target: on Home's food card and on the diary.
import { fmtNum } from '@forklift/core/format'
import type { macroLines } from '../lib/food-day.ts'
import { macroLabel } from '../lib/food-labels.ts'
import { Bar } from './FoodTraining.tsx'

export default function FoodMacros({ lines }: { lines: ReturnType<typeof macroLines> }) {
  return (
    <div className="food-home-macros">
      {lines.map(l => (
        <div key={l.code} className={'food-home-m food-' + l.code + (l.over ? ' over' : '')}>
          <span className="muted small">{macroLabel(l.code)}</span>
          <b>
            {l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + fmtNum(Math.round(l.value))}
            {l.target != null ? <span className="muted">/{fmtNum(Math.round(l.target))}</span> : null} g
          </b>
          {l.share != null && l.target != null && (
            <Bar share={l.share} label={macroLabel(l.code)} max={l.target} now={l.value ?? 0} />
          )}
        </div>
      ))}
    </div>
  )
}
