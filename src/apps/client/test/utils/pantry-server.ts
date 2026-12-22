// The pantry as the server keeps it (packages/food/modules/foods/pantry.ts), for the app's tests: a
// product once, a barcode without a food when nobody knows it, used up until it is put back.
import type { Food, PantryItem } from '@forklift/contract/food/types'
import { Refuse } from './food-server.ts'

type What = { foodId?: string; barcode?: string }
export function pantryServer(catalogue: Food[], start: (Food | string)[] = []) {
  let n = 0
  let items: PantryItem[] = []
  const know = (w: What) => catalogue.find(f => (w.foodId ? f.id === w.foodId : f.barcode === w.barcode)) ?? null
  const find = (w: What) =>
    items.find(i =>
      w.foodId
        ? i.food
          ? i.food.id === w.foodId
          : i.barcode === know(w)?.barcode
        : i.barcode === w.barcode || i.food?.barcode === w.barcode
    )
  const put = (w: What) => {
    const food = know(w)
    if (w.foodId && !food) throw new Refuse(404, 'not_found')
    const it = find(w)
    if (it) it.food ??= food
    const was = !it ? 'new' : it.usedUpAt ? 'usedUp' : 'home'
    if (was !== 'home') {
      const barcode = w.barcode ?? food?.barcode ?? null
      const at = new Date(Date.UTC(2026, 11, 1, 0, n++)).toISOString()
      items = [{ id: it?.id ?? `p${n}`, barcode, addedAt: at, usedUpAt: null, food }, ...items.filter(i => i !== it)]
    }
    return { was, barcode: w.barcode ?? food?.barcode ?? null, food }
  }
  const take = (w: What & { forget?: boolean }) => {
    const it = find(w)
    if (it && w.forget) items = items.filter(i => i !== it)
    else if (it) it.usedUpAt ??= '2026-12-10T09:00:00.000Z'
    return { ok: true }
  }
  for (const x of [...start].reverse()) put(typeof x === 'string' ? { barcode: x } : { foodId: x.id })
  return {
    /** what it has: the names, a barcode without one, what is used up in brackets */
    has: () => items.map(i => (i.usedUpAt ? `(${i.food?.name})` : (i.food?.name ?? i.barcode))),
    /** somebody tells the catalogue what a barcode is */
    learn: (f: Food) => void catalogue.push(f),
    procedures: {
      'food.pantry.list': () => {
        items = items.map(i => ({ ...i, food: i.food ?? know({ barcode: i.barcode ?? '' }) }))
        const home = items.filter(i => !i.usedUpAt)
        return { items: [...home, ...items.filter(i => i.usedUpAt)] }
      },
      'food.pantry.put': put,
      'food.pantry.take': take
    }
  }
}
