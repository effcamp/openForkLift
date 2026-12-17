// The progression rules, in the order the app lists them. A new one is an object like these in a file
// of its own, and a line here (docs/design/PROGRESSION_RULES.md).

import { off } from './off.ts'
import { linear } from './linear.ts'
import { greyskull } from './greyskull.ts'
import { double } from './double.ts'
import { steady } from './steady.ts'
import { triple } from './triple.ts'
import { undulating } from './undulating.ts'
import { density } from './density.ts'
import { ladder } from './ladder.ts'
import { time } from './time.ts'
import type { ProgressionRule } from '../types.ts'

export const RULES: readonly ProgressionRule[] = [
  off,
  linear,
  greyskull,
  double,
  steady,
  triple,
  undulating,
  density,
  ladder,
  time
]

const byId = new Map(RULES.map(rule => [rule.id, rule]))

/** A rule by the id a routine or a profile saved; undefined for one this version does not have. */
export const ruleOf = (id: unknown): ProgressionRule | undefined => (typeof id === 'string' ? byId.get(id) : undefined)
