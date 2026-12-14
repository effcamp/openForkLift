// Settings → Integrations (v1.4.4): which cards the directory shows on this device, and what each
// one says. Pure, so the rules ("Apple Health lives in the phone app") are tested here and the
// page only draws them.
//
// The directory is meant to stay short: a card shows only where it can do something or where
// knowing it exists helps. Webhooks, Strava and the calendar feed were removed (security cleanup).
//
// Names of services are names, not translated. Everything else is an English key for t().

export type CardId = 'apple-health' | 'health-connect' | 'csv' | 'mcp'
export interface Card {
  id: CardId
  cat: string
  name: string
  /** The name is a description to translate, not a product's name. */
  translate?: boolean
  icon: string
  tint: string
  desc: string
  syncs: string[]
}
export type Pill = 'connected' | 'off' | 'attention' | 'device' | 'server'
export interface CardState {
  status: Pill | null
  action: 'connect' | 'manage' | 'export' | 'open' | null
}
/** This phone's health link, as the store keeps it. */
export interface HealthLink {
  status?: string
  on?: boolean
  readHr?: boolean
  readWeight?: boolean
  readBody?: boolean
  readVitals?: boolean
  readSport?: boolean
  error?: string | null
  readError?: string | null
}
export interface CardContext {
  mobile?: boolean
  platform?: 'ios' | 'android' | null
  user?: unknown
  demo?: boolean
  admin?: boolean
  health?: HealthLink | null
  tokens?: boolean
  mod?: (id: string) => boolean
}

export const CATEGORIES: { id: string; title: string }[] = [
  { id: 'health', title: 'Health & devices' },
  { id: 'training', title: 'Training apps' },
  { id: 'ai', title: 'AI & API' }
]

// `syncs`: the lines of "What it does" in the detail sheet.
export const CARDS: Card[] = [
  {
    id: 'apple-health',
    cat: 'health',
    name: 'Apple Health',
    icon: 'heart',
    tint: 'var(--red)',
    desc: 'Workouts and weigh-ins out, heart rate and scale readings in.',
    syncs: [
      'Finished workouts and weigh-ins go to Apple Health.',
      'Heart rate from your watch fills in each set.',
      'Weigh-ins from your smart scale land here.'
    ]
  },
  {
    id: 'health-connect',
    cat: 'health',
    name: 'Health Connect',
    icon: 'heart',
    tint: 'var(--red)',
    desc: 'Workouts and weigh-ins out, heart rate and scale readings in.',
    syncs: [
      'Finished workouts and weigh-ins go to Health Connect.',
      'Heart rate from your watch fills in each set.',
      'Weigh-ins from your smart scale land here.'
    ]
  },
  {
    id: 'csv',
    cat: 'training',
    name: 'Spreadsheet (CSV)',
    translate: true,
    icon: 'share',
    tint: 'var(--green)',
    desc: 'Every set, weigh-in and measurement, for Excel and friends.',
    syncs: ['One row per set, plus body weight and measurements.']
  },
  {
    id: 'mcp',
    cat: 'ai',
    name: 'MCP server',
    translate: true,
    icon: 'plug',
    tint: 'var(--purple)',
    desc: 'Let Claude Desktop, Cursor and friends read your training log.',
    syncs: [
      'Runs next to your server, or over HTTPS with a token from Settings.',
      'Sees and changes only what the token was given.'
    ]
  }
]
export const CARD: Record<string, Card> = Object.fromEntries(CARDS.map(c => [c.id, c]))

// Apps people asked about that reach openGym through the phone's health store. `reads` is what
// openGym gets from them that way: heart rate, weigh-ins or both. No fake Connect buttons.
export const WORKS_WITH: { name: string; glyph: string; reads: 'hr' | 'weight' | 'both' }[] = [
  { name: 'Garmin', glyph: 'watch', reads: 'hr' },
  { name: 'COROS', glyph: 'watch', reads: 'hr' },
  { name: 'Polar', glyph: 'watch', reads: 'hr' },
  { name: 'Fitbit', glyph: 'watch', reads: 'hr' },
  { name: 'Samsung Health', glyph: 'watch', reads: 'both' },
  { name: 'Oura', glyph: 'ring', reads: 'hr' },
  { name: 'Withings', glyph: 'scale', reads: 'weight' },
  { name: 'Renpho', glyph: 'scale', reads: 'weight' }
]

// The status pill, in the words the card shows.
export const PILL: Record<Pill, string> = {
  connected: 'Connected',
  off: 'Off',
  attention: 'Needs attention',
  device: 'Not available on this device',
  server: 'Needs your server'
}

// Every read counts: a phone that only reads vitals or sport is connected too.
const healthOn = (h: HealthLink | null | undefined): boolean =>
  !!(h && (h.on || h.readHr || h.readWeight || h.readBody || h.readVitals || h.readSport))
const healthTrouble = (h: HealthLink | null | undefined): boolean =>
  !!(h && ((h.on && h.error === 'permission') || (healthOn(h) && h.readError === 'permission')))

/**
 * What a card shows here, or null when it does not show at all.
 * ctx: { mobile, platform ('ios' | 'android' | null), user, demo, admin,
 *        health: { status, on, readHr, readWeight, error, readError } | null  (this phone's store)
 *        tokens: whether the server has scoped tokens }
 * Answers { status: key of PILL | null, action: 'connect' | 'manage' | 'export' | 'open' | null }.
 */
export function cardState(id: string, ctx: CardContext): CardState | null {
  const phone = ctx.mobile ? ctx.platform : null
  switch (id) {
    case 'apple-health':
    case 'health-connect': {
      const mine = id === 'apple-health' ? 'ios' : 'android'
      // The other platform's store is no use here: not shown at all on a phone.
      if (ctx.mobile && phone && phone !== mine) return null
      if (!ctx.mobile) return { status: 'device', action: null }
      const h = ctx.health
      if (!h || h.status === 'unsupported') return { status: 'device', action: null }
      if (h.status === 'missing' || h.status === 'update') return { status: 'off', action: 'connect' }
      if (healthTrouble(h)) return { status: 'attention', action: 'manage' }
      return healthOn(h) ? { status: 'connected', action: 'manage' } : { status: 'off', action: 'connect' }
    }
    case 'csv':
      return { status: null, action: 'export' }
    case 'mcp':
      if (ctx.demo || !ctx.user) return { status: 'server', action: null }
      return { status: null, action: 'open' }
    default:
      return null
  }
}

// The area (lib/modules.ts) a card belongs to: in a build without it, the card is not in the directory.
export const CARD_MODULE: Record<string, string> = {
  'apple-health': 'health',
  'health-connect': 'health',
  mcp: 'integrations'
}

/** The directory for this device: categories with their visible cards, empty ones left out.
 *  `ctx.mod(id)` says whether a module is on (absent: all on). */
export function directory(ctx: CardContext): { id: string; title: string; cards: (Card & { state: CardState })[] }[] {
  const shown = (c: Card): boolean => {
    const mod = CARD_MODULE[c.id]
    return !(mod && ctx.mod && !ctx.mod(mod))
  }
  return CATEGORIES.map(cat => ({
    ...cat,
    cards: CARDS.filter(c => c.cat === cat.id && shown(c))
      .map(c => ({ ...c, state: cardState(c.id, ctx) }))
      .filter((c): c is Card & { state: CardState } => !!c.state)
  })).filter(cat => cat.cards.length)
}
