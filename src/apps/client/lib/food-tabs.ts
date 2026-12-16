// The Food tab's own tabs (issue #308): Diary, Foods and Targets, each with an address, so a link
// opens the right one. They are peers like the tab bar's: Android back leaves them for Home
// (lib/back.ts), and going from one to the next is no new page (App.tsx).
export const FOOD_TABS = { diary: '/food', foods: '/food/foods', targets: '/food/targets' } as const
export type FoodTab = keyof typeof FOOD_TABS

/** Whether an address is one of the three, and not a page opened from them. */
export const isFoodTab = (pathname: string): boolean => /^\/food(\/(foods|targets))?\/?$/i.test(pathname)

/** The food list a form or a category was opened from, at the part it was on: the Foods tab
 *  (`tab=foods` in the address), or the one the diary's + opens. */
export function foodListPath(params: URLSearchParams, view: string): string {
  const p = new URLSearchParams(params)
  const tab = p.get('tab') === 'foods'
  p.delete('tab')
  if (!p.has('view')) p.set('view', view)
  return `${tab ? FOOD_TABS.foods : '/food/add'}?${p.toString()}`
}
