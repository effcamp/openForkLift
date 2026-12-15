// The rules behind the link sign in the workout's top bar and its Devices sheet: raw signals in,
// one row per device and an overall state out. Pure; the live signals are gathered elsewhere.
// docs/dev/DEVICE_LINK_STATUS.md holds the states. The sync server is the only link left since
// the watches and the iPhone app were removed.

/** One line of the connection status: the server (the only link there is now). */
export interface DeviceRow {
  id: string
  kind: string
  state: string
  speed: null
  lastHeard: null
  warn: boolean
  fix: string | null
  action?: unknown
  pending?: unknown
}
/** The server's status as the connection hook reports it. */
export interface ServerStatus {
  tone?: string
  waited?: boolean
  action?: unknown
  pending?: unknown
}
export interface DeviceStatus {
  rows: DeviceRow[]
  overall: 'warn' | 'ok' | 'none'
  checking: boolean
}
export interface SignFace {
  device: 'cloud' | 'phone'
  state: 'none' | 'trouble' | 'delayed' | 'live'
  kind: string | null
  row: DeviceRow | null
}

const row = (id: string, kind: string, state: string, over: Partial<DeviceRow> = {}): DeviceRow => ({
  id,
  kind,
  state,
  speed: null,
  lastHeard: null,
  warn: false,
  fix: null,
  ...over
})
const down = (id: string, kind: string, over: Partial<DeviceRow>): DeviceRow =>
  row(id, kind, 'offline', { warn: true, ...over })

// server: connectionView plus `waited` (a wait past its grace turns amber) and `pending` (changes not yet synced)
// input: { server }
export function deviceRows(input: { server?: ServerStatus | null } | null | undefined): DeviceStatus {
  const { server } = input ?? {}
  const rows: DeviceRow[] = []
  if (server?.tone === 'ok') rows.push(row('server', 'server', 'ok'))
  else if (server?.tone === 'wait')
    rows.push(
      row('server', 'server', 'wait', server.waited ? { warn: true, fix: 'server', action: server.action } : {})
    )
  else if (server?.tone === 'off' || server?.tone === 'bad')
    rows.push(down('server', 'server', { fix: 'server', action: server.action, pending: server.pending }))
  const overall = rows.some(r => r.warn) ? 'warn' : rows.length ? 'ok' : 'none'
  return { rows, overall, checking: false }
}

// The top bar shows one symbol: the server's cloud (lit when synced, unlit while changes wait,
// trouble when it is down), else a dim phone.
const face = (row: DeviceRow, state: SignFace['state']): SignFace => ({
  device: 'cloud',
  state,
  kind: row?.kind ?? null,
  row
})
export function signFace({ rows }: { rows: DeviceRow[] }): SignFace {
  const server = rows.find(r => r.kind === 'server')
  if (!server) return { device: 'phone', state: 'none', kind: null, row: null }
  if (server.warn) return face(server, 'trouble')
  // changes still waiting are not synced yet: the cloud stays unlit until they land
  return face(server, server.state === 'wait' ? 'delayed' : 'live')
}
