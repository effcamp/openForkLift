/* Where this server may connect out to: the push sender, and the MCP connector sign-in's client
   metadata fetch (server.ts CIMD_LOOKUP). The reasoning for push lives next to its sender in
   server.ts; the rules themselves are here. */
import dns from 'node:dns'
import net from 'node:net'
import type { LookupFunction } from 'node:net'

/** ALLOWED_PRIVATE_IPS: addresses, ranges (a-b) and CIDR blocks, and the entries that are none of them. */
export function readPrivateIps(raw: string): { list: net.BlockList; bad: string[] } {
  const list = new net.BlockList()
  const bad: string[] = []
  for (const entry of raw.split(/[\s,]+/).filter(Boolean)) {
    const [from = '', to] = entry.split('-')
    const [addr = '', prefix] = entry.split('/')
    const family = net.isIPv6(addr) || net.isIPv6(from) ? 'ipv6' : 'ipv4'
    try {
      if (to !== undefined) list.addRange(from, to, family)
      else if (prefix !== undefined && /^\d{1,3}$/.test(prefix)) list.addSubnet(addr, +prefix, family)
      else if (net.isIP(entry)) list.addAddress(entry, family)
      else throw new Error('not an address, range or CIDR block')
    } catch {
      bad.push(entry.slice(0, 60))
    }
  }
  return { list, bad }
}
let allowed = new net.BlockList()
/** The private addresses this server may connect out to all the same (server.ts, at the start). */
export function allowPrivateIps(list: net.BlockList): void {
  allowed = list
}

export function isAllowedPrivateAddr(v: string): boolean {
  const family = net.isIPv6(v) ? 'ipv6' : net.isIPv4(v) ? 'ipv4' : null
  return family !== null && allowed.check(v.replace(/%.*$/, ''), family)
}

export function isPrivateAddr(ip: unknown): boolean {
  const v = String(ip).toLowerCase()
  if (isAllowedPrivateAddr(v)) return false
  const m4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v)
  if (m4) return isPrivateV4(Number(m4[1]), Number(m4[2]))
  // IPv6 is judged on its eight groups, never on the text: the same address arrives as
  // `::ffff:127.0.0.1` from dns.lookup, as `::ffff:7f00:1` from new URL, and in whatever
  // spelling a caller chose, and a rule keyed to one spelling misses the others.
  const groups = ipv6Groups(v)
  if (!groups) return false
  return isPrivateV6(groups)
}

// An IPv4 address by its first two bytes.
function isPrivateV4(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true // this-network, private, loopback
  if (a === 169 && b === 254) return true // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // private
  if (a === 192 && b === 168) return true // private
  if (a === 192 && b === 0) return true // 192.0.0.0/24, 192.0.2.0/24
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true // benchmarking 198.18.0.0/15
  return a >= 224 // multicast + reserved
}

// An IPv6 address by its eight groups (ipv6Groups pads a valid literal to eight).
function isPrivateV6(groups: number[]): boolean {
  const g = (i: number) => groups[i] ?? 0
  if (groups.slice(0, 5).every(x => x === 0) && g(5) === 0xffff) {
    // IPv4-mapped IPv6
    return isPrivateAddr(`${g(6) >> 8}.${g(6) & 255}.${g(7) >> 8}.${g(7) & 255}`)
  }
  if (groups.slice(0, 7).every(x => x === 0) && g(7) <= 1) return true // unspecified, loopback
  if ((g(0) & 0xffc0) === 0xfe80) return true // link-local fe80::/10
  if ((g(0) & 0xffc0) === 0xfec0) return true // site-local fec0::/10 (deprecated, still routed by some)
  if ((g(0) & 0xfe00) === 0xfc00) return true // unique local fc00::/7
  if ((g(0) & 0xff00) === 0xff00) return true // multicast ff00::/8
  return isPrivateEmbedded(groups, g)
}

// The forms that carry an IPv4 address inside: on a host with NAT64 or a 6to4 relay they reach
// that IPv4 address, so they are judged by it. 64:ff9b:1::/48 is the local-use NAT64 prefix,
// which only ever translates into a network of the operator's own.
function isPrivateEmbedded(groups: number[], g: (i: number) => number): boolean {
  const v4 = (hi: number, lo: number) => isPrivateAddr(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
  if (groups.slice(0, 6).every(x => x === 0)) return v4(g(6), g(7)) // IPv4-compatible ::a.b.c.d
  if (g(0) === 0x64 && g(1) === 0xff9b && groups.slice(2, 6).every(x => x === 0)) return v4(g(6), g(7)) // NAT64 64:ff9b::/96
  if (g(0) === 0x64 && g(1) === 0xff9b && g(2) === 1) return true // local-use NAT64 64:ff9b:1::/48
  if (g(0) === 0x2002) return v4(g(1), g(2)) // 6to4 2002::/16
  return false
}

// The eight 16-bit groups of an IPv6 literal in any textual form — compressed, zero-padded,
// upper-case, with a dotted IPv4 tail — or null when the string is not one.
export function ipv6Groups(v: string): number[] | null {
  if (!net.isIPv6(v)) return null
  let s = v.replace(/%.*$/, '') // zone id
  const m4 = /:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s)
  if (m4) {
    const [a = 0, b = 0, c = 0, d = 0] = m4[1]?.split('.').map(Number) ?? []
    s = s.slice(0, -(m4[1]?.length ?? 0)) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const [head = '', tail = ''] = s.split('::')
  const groups = head ? head.split(':') : []
  const rest = tail ? tail.split(':') : []
  if (s.includes('::')) while (groups.length + rest.length < 8) groups.push('0')
  return groups.concat(rest).map(x => parseInt(x, 16))
}

export const guardedLookup: LookupFunction = (hostname, options, cb) => {
  dns.lookup(hostname, options, (err, address, family) => {
    if (err) return cb(err, '')
    const list = Array.isArray(address) ? address : [{ address, family }]
    if (list.some(a => isPrivateAddr(a.address))) {
      return cb(
        Object.assign(new Error('refusing to connect to a private address: ' + hostname), { code: 'EPUSHBLOCKED' }),
        ''
      )
    }
    cb(null, address, family)
  })
}

// Cheap pre-check so a bad endpoint is refused at subscribe time with a useful message, rather
// than silently never delivering. For a hostname PUSH_AGENT is what actually enforces the address
// rule; for a literal address this is the check, which is why sendPush runs it again.
// The size limit belongs to the same check (GHSA-g65f-rj2m-6wj9, see MAX_PUSH_* in server.ts).
export const MAX_PUSH_ENDPOINT = 2048
export function pushEndpointError(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > MAX_PUSH_ENDPOINT) return 'endpoint is too long'
  let u
  try {
    u = new URL(raw || '')
  } catch {
    return 'endpoint is not a valid URL'
  }
  if (u.protocol !== 'https:') return 'endpoint must be an https:// URL'
  if (u.username || u.password) return 'endpoint must not carry credentials'
  // A literal address is judged right here — and only here: Node hands a literal straight to
  // connect() without consulting the Agent's lookup. Hostnames are left to PUSH_AGENT, which is
  // the check that has to hold against rebinding.
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (/^[0-9.]+$/.test(host) || host.includes(':')) {
    if (isPrivateAddr(host)) return 'endpoint must not point at a private address'
  }
  return null
}

/* ---------- outbound fetches to the public internet ----------
   A URL someone else chose (a connector's client metadata document) is fetched from the public
   internet only: never a private, loopback or link-local address, judged in the lookup the
   request itself uses, so a name that resolves into the server's own network (DNS rebinding) is
   refused too. */

/** A dns.lookup-shaped function for an http(s).Agent that refuses every private address. */
export function outboundLookup(): LookupFunction {
  return (hostname, options, cb) => {
    dns.lookup(hostname, options, (err, address, family) => {
      if (err) return cb(err, '')
      const list = Array.isArray(address) ? address : [{ address, family }]
      if (!list.length || list.some(a => isPrivateAddr(a.address.toLowerCase()))) {
        return cb(
          Object.assign(new Error('refusing to connect to that address: ' + hostname), { code: 'EBLOCKED' }),
          ''
        )
      }
      cb(null, address, family)
    })
  }
}
