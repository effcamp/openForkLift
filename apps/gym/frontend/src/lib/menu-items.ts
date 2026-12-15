// Every row a menuSheet would show, in order, the ones folded under "More" included
// (sheets.tsx MenuSheet: `items`, or `sections` of { title, items } and { more: [sections] }).
// Falsy rows are dropped, as the sheet drops them. For code and tests that look a row up by label.
/** A row of a menu sheet; falsy rows are left out. */
export type MenuRow<T> = T | false | null | undefined
export interface MenuSection<T> {
  title?: string
  items?: MenuRow<T>[]
  more?: MenuSection<T>[]
}
export interface Menu<T> {
  items?: MenuRow<T>[]
  sections?: MenuSection<T>[]
}

export function menuItemsOf<T>(menu: Menu<T>): T[] {
  const flat = (list: MenuSection<T>[] | undefined): MenuRow<T>[] =>
    (list ?? []).flatMap(g => (g.more ? flat(g.more) : (g.items ?? [])))
  return (menu.sections ? flat(menu.sections) : (menu.items ?? [])).filter((r): r is T => Boolean(r))
}
