// The supplements' reads and writes that more than one screen needs: the stack with the doses of a
// day, taking a dose and taking it back. Like the diary they live on the server (`trpc.food.stack`,
// `.intakes`, `.supplements`), and need a connection. A dose counts toward the day's totals, so
// the diary day is asked again after one.
import { useQuery } from '@tanstack/react-query'
import { queryClient, trpc } from './query.ts'
import { trpcClient, type AppRouterInputs } from './trpc.ts'
import { AT_A_TAP, daysChanged, diaryChanged } from './food-queries.ts'
import { doseSettled } from './food-reminders.ts'
import { todayISO } from '@forklift/core/format'
import type { Intake, StackItem, Supplement, SupplementBody } from '@forklift/contract/food/types'

const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

/** The stack, with the doses due on `date` and which are taken. */
export const useStack = (date: string) =>
  useQuery(trpc.food.stack.list.queryOptions({ date }, { select: r => r.items }))

/** What was taken on `date`, scheduled or not. */
export const useIntakes = (date: string) =>
  useQuery(trpc.food.intakes.list.queryOptions({ from: date, to: date }, { select: r => r.items }))

/** The stack changed (added, removed, a new schedule), or a product in it. */
export async function stackChanged(): Promise<void> {
  void queryClient.invalidateQueries(trpc.food.supplements.search.pathFilter())
  await queryClient.invalidateQueries(trpc.food.stack.pathFilter())
}
/** A label was corrected, for the doses already taken too: they can be on any day. */
export async function takenCorrected(): Promise<void> {
  void queryClient.invalidateQueries(trpc.food.analytics.pathFilter())
  await Promise.all([queryClient.invalidateQueries(trpc.food.intakes.pathFilter()), daysChanged()])
}

/** A product as it is now, to open it. */
export const getSupplement = async (id: string): Promise<Supplement> =>
  (await queryClient.query(trpc.food.supplements.get.queryOptions({ id }, AT_A_TAP))).supplement
/** Saves a product of your own, a new one without an id. `correctTaken`: the doses already taken get its values too. */
export async function saveSupplement(
  body: SupplementBody,
  id: string | null,
  correctTaken: boolean
): Promise<Supplement> {
  const { supplements } = trpcClient.food
  const { supplement } = id
    ? await supplements.update.mutate({ ...body, id, correctTaken })
    : await supplements.create.mutate(body)
  await Promise.all([stackChanged(), id && correctTaken && takenCorrected()])
  return supplement
}
export async function deleteSupplement(id: string): Promise<void> {
  await trpcClient.food.supplements.remove.mutate({ id })
  await stackChanged()
}

/** Due from today on, unless the item says since when (put back after it was removed). */
export async function addToStack(item: AppRouterInputs['food']['stack']['add']): Promise<void> {
  await trpcClient.food.stack.add.mutate({ addedOn: todayISO(), ...item })
  await stackChanged()
}
export async function updateInStack(item: AppRouterInputs['food']['stack']['update']): Promise<void> {
  await trpcClient.food.stack.update.mutate(item)
  await stackChanged()
}
export async function removeFromStack(id: string): Promise<void> {
  await trpcClient.food.stack.remove.mutate({ id })
  await stackChanged()
}

async function dosesChanged(date: string): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries(trpc.food.stack.pathFilter()),
    queryClient.invalidateQueries(trpc.food.intakes.pathFilter()),
    diaryChanged(date)
  ])
}

const take = async (
  item: { supplementId: string; countsTowardTotals?: boolean },
  date: string,
  scheduledTime: string | null,
  servings: number
) => {
  const taken = await trpcClient.food.intakes.take.mutate({
    supplementId: item.supplementId,
    date,
    scheduledTime,
    servings,
    ...(item.countsTowardTotals === undefined ? {} : { countsTowardTotals: item.countsTowardTotals }),
    key: newKey()
  })
  if (scheduledTime) void doseSettled(item.supplementId, date, scheduledTime)
  return taken
}

/**
 * Takes a supplement on a day: a scheduled dose, which the server takes once (409 `already_taken`
 * the second time), or an extra one without a time.
 */
export async function takeDose(
  item: { supplementId: string; countsTowardTotals?: boolean },
  date: string,
  scheduledTime: string | null,
  servings: number
): Promise<Intake> {
  try {
    const { intake } = await take(item, date, scheduledTime, servings)
    await dosesChanged(date)
    return intake
  } catch (e) {
    // taken on another device: it is still open on this one's screen
    if ((e as { code?: string }).code === 'already_taken') await dosesChanged(date)
    throw e
  }
}
/** Every dose on the list, one after the other, then the day is read once. One taken a moment ago is no reason to stop. */
export async function takeDoses(
  list: { item: StackItem; time: string; servings: number }[],
  date: string
): Promise<number> {
  let n = 0
  try {
    for (const d of list) {
      try {
        await take({ supplementId: d.item.supplementId }, date, d.time, d.servings)
      } catch (e) {
        if ((e as { code?: string }).code !== 'already_taken') throw e
      }
      n++
    }
  } finally {
    await dosesChanged(date)
  }
  return n
}
/** Takes back a dose (undo, or the history's delete). */
export async function untake(intake: Intake): Promise<void> {
  await trpcClient.food.intakes.remove.mutate({ id: intake.id })
  await dosesChanged(intake.date)
}
