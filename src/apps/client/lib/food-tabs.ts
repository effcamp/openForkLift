// The Food tab's own tabs (issue #308): Diary, Foods and Targets, each with an address, so a link
// opens the right one. They are peers like the tab bar's: Android back leaves them for Home
// (lib/back.ts), and going from one to the next is no new page (App.tsx).
export const FOOD_TABS = { diary: '/food', foods: '/food/foods', targets: '/food/targets' } as const
export type FoodTab = keyof typeof FOOD_TABS

/** Whether an address is one of the three, and not a page opened from them. */
export const isFoodTab = (pathname: string): boolean => /^\/food(\/(foods|targets))?\/?$/i.test(pathname)

/** Opened from the pantry (`to=pantry` in the address): what is found or made there goes into it. */
export const forPantry = (params: URLSearchParams): boolean => params.get('to') === 'pantry'
/** The pantry again, on the list it was opened from. */
export function pantryPath(params: URLSearchParams): string {
  const p = new URLSearchParams({ view: 'pantry' })
  // the Foods tab is for today, whatever day a page on the way there had
  for (const k of params.get('tab') === 'foods' ? ['tab'] : ['date', 'meal']) {
    const v = params.get(k)
    if (v) p.set(k, v)
  }
  return foodListPath(p, 'pantry')
}

/** The food list a form or a category was opened from, at the part it was on: the Foods tab
 *  (`tab=foods` in the address), or the one the diary's + opens. */
export function foodListPath(params: URLSearchParams, view: string): string {
  const p = new URLSearchParams(params)
  const tab = p.get('tab') === 'foods'
  p.delete('tab')
  if (!p.has('view')) p.set('view', view)
  return `${tab ? FOOD_TABS.foods : '/food/add'}?${p.toString()}`
}

/** An address of the food screens given in another one: never one that leads out of the app. */
const inside = (to: string | null): string | null => (to && /^\/food([/?]|$)/.test(to) ? to : null)
/** Where a food's page was opened from. */
export const cameFrom = (params: URLSearchParams): string | null => inside(params.get('from'))
/** A food's own page (views/FoodDetails.tsx), and the way back from it. */
export const detailsPath = (id: string, from: string): string =>
  `/food/details/${id}?` + new URLSearchParams({ from }).toString()
/** From there, the form that puts it right: for a food of one's own, or for a version of the catalogue's. */
export const correctPath = (f: { id: string; source: string }, from: string): string =>
  f.source === 'user'
    ? `/food/foods/${f.id}?` + new URLSearchParams({ details: from }).toString()
    : '/food/foods/new?' + new URLSearchParams({ copy: f.id, details: from }).toString()
/** What such a form was opened with: the page it goes back to, and the catalogue food it corrects. */
export const correcting = (params: URLSearchParams) => ({
  details: inside(params.get('details')),
  copy: params.get('copy')
})
