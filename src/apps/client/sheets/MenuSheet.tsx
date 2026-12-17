import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import type { MenuSection as MenuSectionOf, MenuRow } from '../lib/menu-items.ts'
import { ui } from './shared.ts'

/** One row of a menu sheet. `on` draws a check for a toggle; `lead` replaces the icon. */
export interface MenuItem {
  icon?: string
  lead?: ReactNode
  label: ReactNode
  sub?: ReactNode
  /** May be async: the menu closes first and does not wait for it. */
  onClick?: () => unknown
  danger?: boolean
  disabled?: boolean
  on?: boolean | null
  accent?: boolean
  chevron?: boolean
}
export type MenuSection = MenuSectionOf<MenuItem> & { label?: string }
export interface MenuOpts {
  title?: ReactNode
  titleClass?: string
  subtitle?: ReactNode
  items?: MenuRow<MenuItem>[]
  sections?: MenuSection[]
}

/* ============================ menu sheet ============================ */
// A list of actions, one per row, closing on tap. This is where the workout screen parks
// everything that is not a set you are about to log: the point of a single "more" button is
// that the ten things you do once a session stop competing with the two you do every set.
// items: [{ icon, label, sub, onClick, danger, disabled, on }] — `on` draws a check for toggles.
// sections: [{ title, items }] instead of `items` splits a longer menu into groups, each with an
// optional small header; a group whose items are all falsy is left out, header and all.
// `accent` tints a row's icon, for the one entry a menu leads with.
// A title is shown as written: most are sentences ("Convert to lb?", "Set 2"), which a default
// title-casing turned into "Convert To Lb?". An exercise name passes exerciseNameClass as
// titleClass, which title-cases the lower-case packs and leaves a cased one alone.
// A section can also be `{ more: [sections], label }`: the rarely used part of a menu, folded
// into one "More" row (v1.4.4, "the ⋯ menu has a lot lot lot"). Its sub names what is inside,
// so nothing is hidden without a hint; a tap opens the groups right there, in place of the row,
// and moves focus to the first of them. A fold with a single item left in it is not worth a
// tap and shows that item as is; with none it is left out like any empty group.
type Group = { title?: string; items: MenuItem[]; more?: undefined } | (MenuSection & { more: MenuSection[] })
const menuGroups = (list: readonly MenuSection[] | null | undefined): Group[] =>
  (list || [])
    .map(
      (g): Group =>
        g.more
          ? (g as MenuSection & { more: MenuSection[] })
          : { title: g.title, items: (g.items || []).filter((x): x is MenuItem => !!x) }
    )
    .filter(g => g.more || g.items.length)
/** A row as drawn: a menu item, or the "More" row that unfolds the rest. */
type DrawnItem = MenuItem & { fold?: boolean; expanded?: boolean }
function MenuSheet({ title, titleClass = '', subtitle, items, sections, close }: MenuOpts & { close: () => void }) {
  const [open, setOpen] = useState(false)
  const firstMore = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open) firstMore.current?.focus()
  }, [open])
  const groups: { title?: string; items: DrawnItem[]; first?: boolean }[] = []
  for (const g of menuGroups(sections || [{ items }])) {
    if (!g.more) {
      groups.push(g)
      continue
    }
    const inner = menuGroups(g.more)
    // menuGroups gives folds only at the top level: inside one, every group has its items.
    const all = inner.flatMap(x => x.items as MenuItem[])
    if (!all.length) continue
    if (all.length === 1) {
      groups.push({ items: all })
      continue
    }
    if (open) {
      inner.forEach((x, i) => groups.push({ ...x, items: x.items as MenuItem[], first: i === 0 }))
      continue
    }
    groups.push({
      items: [
        {
          icon: 'more',
          label: g.label || t('More'),
          sub: all.map(x => x.label).join(', '),
          fold: true,
          expanded: false,
          onClick: () => setOpen(true)
        }
      ]
    })
  }
  return (
    <>
      {title && (
        <h3 className={titleClass || undefined} style={{ marginBottom: subtitle ? 2 : 10 }}>
          {title}
        </h3>
      )}
      {subtitle && (
        <div className="muted small" style={{ marginBottom: 10 }}>
          {subtitle}
        </div>
      )}
      {groups.map((g, gi) => (
        <div key={gi} className={'menu-group' + (sections ? ' grouped' : '')}>
          {g.title && <div className="menu-sec">{g.title}</div>}
          <div className="list menu-list">
            {g.items.map((it, i) => (
              <div
                key={i}
                ref={g.first && i === 0 ? firstMore : undefined}
                className={
                  'item menu-item' +
                  (it.danger ? ' danger' : '') +
                  (it.disabled ? ' disabled' : '') +
                  (it.accent ? ' accent' : '') +
                  (it.fold ? ' menu-more' : '')
                }
                aria-disabled={it.disabled || undefined}
                aria-expanded={it.fold ? false : undefined}
                {...tappable(
                  it.disabled
                    ? null
                    : it.fold
                      ? () => void it.onClick?.()
                      : () => {
                          close()
                          void it.onClick?.()
                        }
                )}
              >
                {it.lead ? (
                  <span className="lrow-i" aria-hidden="true">
                    {it.lead}
                  </span>
                ) : (
                  it.icon && (
                    <span className="lrow-i">
                      <Icon name={it.icon} />
                    </span>
                  )
                )}
                <div className="grow">
                  <div className="tt">{it.label}</div>
                  {it.sub && <div className="ss">{it.sub}</div>}
                </div>
                {it.on != null && (
                  <span className={'menu-on' + (it.on ? ' is-on' : '')}>
                    <Icon name="check" />
                  </span>
                )}
                {it.chevron && <Icon name="chevronRight" className="menu-chev" />}
                {it.fold && <Icon name="chevronDown" className="menu-chev" />}
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}
export function menuSheet(opts: MenuOpts) {
  ui().openSheet(close => <MenuSheet {...opts} close={close} />)
}
/** The same menu as a popover at the button that opens it: for a few actions, from inside a sheet. */
export function menuPopover(anchor: HTMLElement, label: string, items: MenuOpts['items']) {
  ui().openSheet(close => <MenuSheet items={items} close={close} />, { kind: 'popover', anchor, label })
}
