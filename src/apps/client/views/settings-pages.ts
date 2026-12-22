// Settings (v1.3.11): the pages and when each one shows.
//
// The root holds the account card and a row per page in four groups (ROOT_GROUPS); each opens a page at
// /settings/<page>. Rare things hang one level further down (Workout → Fine-tuning). Titles here
// are the English keys the pages render with t().

/** One settings page: its title (an English key), icon and tint, and where it hangs. */
export interface Page {
  title: string
  icon: string
  tint: string
  parent?: string
  mod?: string
}
/** What decides whether a page shows (pageVisible). */
export interface PageCtx {
  /** isOn for this profile's modules; absent: all on. */
  mod?: (m: string) => boolean
  user?: unknown
  mobile?: boolean
  demo?: boolean
  apiTokens?: boolean
  android?: boolean
  /** Whether this phone can read a scale over Bluetooth; undefined until the phone has said so. */
  scale?: boolean
}

// `mod`: the module (core/modules.ts) a page belongs to; with it off the page is gone (pageVisible).
export const PAGES: Partial<Record<string, Page>> = {
  workout: { title: 'Workout', icon: 'play', tint: 'var(--green)' },
  alerts: { title: 'Timer alerts', icon: 'speaker', tint: 'var(--pink)' },
  reminders: { title: 'Reminders', icon: 'bell', tint: 'var(--red)' },
  plan: { title: 'Plan & schedule', icon: 'calendar', tint: 'var(--orange)' },
  units: { title: 'Units', icon: 'ruler', tint: 'var(--teal)' },
  equipment: { title: 'Equipment', icon: 'kettlebell', tint: 'var(--indigo)' },
  look: { title: 'Look & Home', icon: 'palette', tint: 'var(--purple)' },
  // The food diary's settings (views/FoodSettings.tsx): meals, kcal or kJ, imperial amounts,
  // and the export. They live on the server, so only with one.
  food: { title: 'Food', icon: 'apple', tint: 'var(--green)' },
  // Settings → Integrations (v1.4.4): the directory of what ForkLift talks to (views/Integrations.tsx).
  integrations: { title: 'Integrations', icon: 'plug', tint: 'var(--indigo)' },
  data: { title: 'Data & backup', icon: 'folder', tint: 'var(--blue)' },
  about: { title: 'About & updates', icon: 'info', tint: 'var(--grey)' },
  // The phone app's own list of what it sent where this session (lib/net-log.ts, views/NetworkLog.tsx).
  network: { title: 'Network log', icon: 'shield', tint: 'var(--green)', parent: 'about' },
  account: { title: 'Account', icon: 'personCircle', tint: 'var(--grey)' },
  advanced: { title: 'Fine-tuning', icon: 'wrench', tint: 'var(--grey)', parent: 'workout' },
  // Which progression rules the pickers offer (components/ProgressionRules.tsx).
  rules: { title: 'Progression rules', icon: 'chartLine', tint: 'var(--blue)', parent: 'advanced' },
  // Which timed modes the pickers offer (components/TimedModes.tsx).
  timers: { title: 'Timed workouts', icon: 'stopwatch', tint: 'var(--orange)', parent: 'advanced' },
  // The live workout widget (components/LiveWidgetSettings.tsx, lib/live-glance.ts, v1.4.5).
  live: { title: 'Live widget', icon: 'layout', tint: 'var(--green)', parent: 'workout' },
  'live-custom': { title: 'Per exercise type', icon: 'slider', tint: 'var(--grey)', parent: 'live' },
  // Settings → Integrations → API tokens (docs/API_TOKENS.md): scoped tokens for MCP and scripts.
  'api-tokens': {
    title: 'API tokens',
    icon: 'key',
    tint: 'var(--purple)',
    parent: 'integrations',
    mod: 'integrations'
  },
  // The phone's health store, a page of its own (until 1.4.4 a section of Data & backup).
  'health-connect': {
    title: 'Health Connect',
    icon: 'heart',
    tint: 'var(--red)',
    parent: 'integrations',
    mod: 'health'
  },
  // The body scale over Bluetooth (views/ScaleSettings.tsx), a try-out.
  scale: { title: 'Your scale', icon: 'scale', tint: 'var(--teal)' }
}

// The root, top to bottom, under headings (#1105): what you change week to week, what you set once,
// what ForkLift talks to, then housekeeping. Whether a row shows is onRoot's call.
export const ROOT_GROUPS: { title?: string; ids: string[] }[] = [
  { title: 'Training', ids: ['workout', 'alerts', 'plan', 'reminders'] },
  { title: 'Set once', ids: ['units', 'food', 'equipment', 'look'] },
  { title: 'Connections', ids: ['integrations', 'scale'] },
  { ids: ['data', 'about'] }
]

/** Whether a page has its own row on the root. The scale's comes only once the phone says it can. */
export const onRoot = (page: string, ctx: PageCtx) => pageVisible(page, ctx) && (page !== 'scale' || ctx.scale === true)

/**
 * Whether a page exists for this device and profile. Reminders need a push server (signed in) or
 * the phone's own notifications.
 */
export function pageVisible(page: string, ctx: PageCtx): boolean {
  // A page of a module that is off (ctx.mod answers isOn for this profile; absent: all on).
  const mod = PAGES[page]?.mod
  if (mod && ctx.mod && !ctx.mod(mod)) return false
  if (page === 'reminders') return !!(ctx.user || ctx.mobile)
  if (page === 'food') return !!ctx.user && !ctx.demo
  // The phone app's network log: there only (a browser has its own developer tools for that).
  if (page === 'network') return !!ctx.mobile
  // Signed in to a server that offers scoped tokens (API_TOKENS, on unless switched off).
  if (page === 'api-tokens') return !!ctx.apiTokens && !!ctx.user && !ctx.demo
  // The health store of the phone app.
  if (page === 'health-connect') return !!ctx.mobile && !!ctx.android
  // Android 12 and later with Bluetooth. Open while it is not known: a page opened straight away waits.
  if (page === 'scale') return !!ctx.mobile && !!ctx.android && ctx.scale !== false
  return Object.hasOwn(PAGES, page)
}
