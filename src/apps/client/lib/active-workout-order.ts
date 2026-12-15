import { supersetUnits, type Unit } from '@forklift/core/history'

/** The running session as reordering sees it: its entries (anything that may carry `sg`) and the marker. */
interface Ordered {
  entries: { sg?: string; [key: string]: unknown }[]
  cur?: number
}
type Active = Ordered | null | undefined
/** The entries in the order `indices` gives, which is always a permutation of them. */
const inOrder = <E>(entries: readonly E[], indices: readonly number[]): E[] => indices.map(i => entries[i] as E)

function moveTarget(active: Active, index: number, direction: number) {
  if (!active || !Array.isArray(active.entries) || (direction !== -1 && direction !== 1)) return null
  const units = supersetUnits(active.entries)
  const source = units.findIndex(unit => unit.includes(index))
  const target = source + direction
  if (source < 0 || target < 0 || target >= units.length) return null
  return { units, source, target }
}

export function canMoveActiveWorkoutUnit(active: Active, index: number, direction: number): boolean {
  return moveTarget(active, index, direction) !== null
}

export function moveActiveWorkoutUnit(active: Active, index: number, direction: number): { indices: number[] } | null {
  const move = moveTarget(active, index, direction)
  if (!active || !move) return null

  const selected = active.entries[index]
  const reorderedUnits = [...move.units]
  const sourceUnit = move.units[move.source] as Unit
  reorderedUnits[move.source] = move.units[move.target] as Unit
  reorderedUnits[move.target] = sourceUnit
  const indices = reorderedUnits.flat()
  const reorderedEntries = inOrder(active.entries, indices)

  active.entries.splice(0, active.entries.length, ...reorderedEntries)
  active.cur = selected ? active.entries.indexOf(selected) : -1
  return { indices }
}

// The exercise ⋯ menu's Move up/down. Moving a hanging leg raise away from the pull-ups next to
// it used to move the whole superset past the main lift. A member of a superset moves inside it:
// it swaps places with the member next to it and keeps its sg, so the superset stays one block
// under the same id (its layout choice and groupMeta are keyed by that id). At the superset's
// first or last member there is nobody to swap with, and the move takes the whole superset past
// its neighbouring block, as moveActiveWorkoutUnit always has. The routine editor's arrows
// (moveRoutineEntry, #377) take a member at the edge out of its superset instead; during a
// workout that would change a superset whose round is under way, so here the edge keeps the
// whole-superset move. A lone exercise moves exactly as before.
//
// The round-robin through a superset is positional (supersetFlowStep): the members before the
// marker have done the round in progress, the marker's member and those after it still owe it.
// So the marker keeps its position through a swap and points at whichever member now sits there.
// A swap may not carry a member across it, because the one moved behind the marker would be
// skipped this round and the one moved in front of it would run twice. A swap with both members
// on one side of the marker is safe, and so is any swap while the marker is outside the superset.
function memberSwapTarget(active: Active, index: number, direction: number) {
  if (!active || !Array.isArray(active.entries) || (direction !== -1 && direction !== 1)) return null
  const unit = supersetUnits(active.entries).find(members => members.includes(index))
  if (!unit || unit.length < 2) return null
  const target = index + direction
  return unit.includes(target) ? { unit, target } : null
}

function crossesMarker(active: Ordered, unit: readonly number[], index: number, target: number): boolean {
  const cur = active.cur
  if (cur == null || !unit.includes(cur)) return false
  return Math.min(index, target) < cur && Math.max(index, target) >= cur
}

export function canMoveActiveWorkoutEntry(active: Active, index: number, direction: number): boolean {
  const swap = memberSwapTarget(active, index, direction)
  if (swap && active) return !crossesMarker(active, swap.unit, index, swap.target)
  return canMoveActiveWorkoutUnit(active, index, direction)
}

// Returns the same { indices } permutation as moveActiveWorkoutUnit (new position -> old index),
// so the caller remaps per-entry state the same way; null when the move is refused.
export function moveActiveWorkoutEntry(active: Active, index: number, direction: number): { indices: number[] } | null {
  const swap = memberSwapTarget(active, index, direction)
  if (!swap || !active) return moveActiveWorkoutUnit(active, index, direction)
  if (crossesMarker(active, swap.unit, index, swap.target)) return null
  const indices = active.entries.map((_, i) => i)
  indices[index] = swap.target
  indices[swap.target] = index
  const reorderedEntries = inOrder(active.entries, indices)
  active.entries.splice(0, active.entries.length, ...reorderedEntries)
  return { indices }
}

// A hold-and-drag in the live workout's list (Discord 2026-11-21: reordering mid-workout was
// still Move up and Move down, unlike every other list since 1.4.6). The unit holding `index`
// (a lone exercise or a whole superset) goes to unit position `toUnit`, the way splice reads
// it, so the drag can carry it past several others at once. Members keep their order and their
// sg, so a superset stays one block. The marker stays on the exercise it was on. Returns the
// same { indices } permutation (new position -> old index) as the moves above, or null.
export function moveActiveWorkoutUnitTo(active: Active, index: number, toUnit: number): { indices: number[] } | null {
  if (!active || !Array.isArray(active.entries)) return null
  const units = supersetUnits(active.entries)
  const from = units.findIndex(unit => unit.includes(index))
  if (from < 0 || !Number.isInteger(toUnit) || toUnit < 0 || toUnit >= units.length || toUnit === from) return null
  const current = active.cur == null ? undefined : active.entries[active.cur]
  const order = [...units]
  const [unit] = order.splice(from, 1)
  if (unit) order.splice(toUnit, 0, unit)
  const indices = order.flat()
  const reorderedEntries = inOrder(active.entries, indices)
  active.entries.splice(0, active.entries.length, ...reorderedEntries)
  if (current) active.cur = active.entries.indexOf(current)
  return { indices }
}
