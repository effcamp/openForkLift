// The supplement calls to nutrition's handlers in the one API (/api/nutrition/v1/stack, /intakes,
// /supplements; apps/nutrition src/modules/supplements): the stack and its schedule, taking a
// dose, the history, the catalogue, products of your own and the NIH label database (DSLD).
// Same transport and error words as the diary (lib/food-api.ts).
import { req } from './food-api.ts'
import type { Compound, DsldHit, Intake, StackItem, StackSchedule, Supplement, SupplementBody } from '../types/food.ts'

const enc = encodeURIComponent
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

/** The stack, with the doses due on `date` and which are taken. */
export async function getStack(date: string): Promise<StackItem[]> {
  return (await req<{ items: StackItem[] }>(`/stack?date=${enc(date)}`)).items ?? []
}

export interface StackChange {
  schedule?: StackSchedule | null
  countsTowardTotals?: boolean
  favourite?: boolean
  active?: boolean
}

/** Puts a product in the stack (or sets it again, when it is there already). */
export async function addToStack(supplementId: string, c: StackChange = {}): Promise<void> {
  await req('/stack', { method: 'POST', body: { supplementId, ...c } })
}

export async function updateStack(id: string, c: StackChange): Promise<void> {
  await req(`/stack/${enc(id)}`, { method: 'PATCH', body: c })
}

export async function removeFromStack(id: string): Promise<void> {
  await req(`/stack/${enc(id)}`, { method: 'DELETE' })
}

export interface NewIntake {
  supplementId: string
  servings: number
  date: string
  scheduledTime?: string | null
  countsTowardTotals?: boolean
}

/**
 * Takes a supplement. With a scheduled time it is that dose, which the server takes once (409
 * `already_taken` the second time); the Idempotency-Key makes a retry of the same tap log it once.
 */
export async function takeIntake(i: NewIntake, key: string = newKey()): Promise<Intake> {
  return (await req<{ intake: Intake }>('/intakes', { method: 'POST', body: i, headers: { 'Idempotency-Key': key } }))
    .intake
}

export async function deleteIntake(id: string): Promise<void> {
  await req(`/intakes/${enc(id)}`, { method: 'DELETE' })
}

/** What was taken from `from` to `to`, newest first. */
export async function intakes(from: string, to: string): Promise<Intake[]> {
  return (await req<{ items: Intake[] }>(`/intakes?from=${enc(from)}&to=${enc(to)}`)).items ?? []
}

/** The catalogue: labels imported from the NIH database, and your own products. */
export async function searchSupplements(q: string): Promise<Supplement[]> {
  return (await req<{ items: Supplement[] }>(`/supplements?q=${enc(q)}&pageSize=20`)).items ?? []
}

export async function getSupplement(id: string): Promise<Supplement> {
  return (await req<{ supplement: Supplement }>(`/supplements/${enc(id)}`)).supplement
}

export async function createSupplement(b: SupplementBody): Promise<Supplement> {
  return (await req<{ supplement: Supplement }>('/supplements', { method: 'POST', body: b })).supplement
}

export async function updateSupplement(id: string, b: SupplementBody): Promise<Supplement> {
  return (await req<{ supplement: Supplement }>(`/supplements/${enc(id)}`, { method: 'PUT', body: b })).supplement
}

export async function deleteSupplement(id: string): Promise<void> {
  await req(`/supplements/${enc(id)}`, { method: 'DELETE' })
}

/** The chemical forms the server turns into elemental amounts. */
export async function compounds(): Promise<Compound[]> {
  return (await req<{ items: Compound[] }>('/supplements/compounds')).items ?? []
}

/** Searches the NIH label database on request (a button, never per keystroke). */
export async function searchDsld(q: string): Promise<DsldHit[]> {
  return (await req<{ items: DsldHit[] }>(`/supplements/dsld?q=${enc(q)}`)).items ?? []
}

/** Imports one label from the NIH database into the catalogue and returns it. */
export async function importDsld(labelId: string): Promise<Supplement> {
  return (await req<{ supplement: Supplement }>(`/supplements/dsld/${enc(labelId)}`, { method: 'POST', body: {} }))
    .supplement
}
