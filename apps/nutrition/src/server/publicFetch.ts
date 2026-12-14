// Fetching a page someone pasted (a recipe link) without letting the server be pointed at itself or
// the home network: http(s) only, the address checked at the moment of connecting (so a DNS answer
// cannot change between check and connect), every IPv6 form that hides an IPv4 address unwrapped,
// redirects followed by hand, a size and time limit.
import { lookup as dnsLookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { HttpError } from './http'

const v4 = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3]
] as const)
  v4.addSubnet(net, bits, 'ipv4')
const v6 = new BlockList()
for (const [net, bits] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32]
] as const)
  v6.addSubnet(net, bits, 'ipv6')

/** 8 groups of 16 bits for any IPv6 text form (with :: and an embedded dotted IPv4). */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0]
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (dotted) {
    const p = dotted[1].split('.').map(Number)
    s = s.slice(0, -dotted[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16)
  }
  const [head, tail] = s.split('::')
  const a = head ? head.split(':') : []
  const b = tail !== undefined && tail ? tail.split(':') : []
  const fill = tail !== undefined ? 8 - a.length - b.length : 0
  const all = [...a, ...Array(Math.max(0, fill)).fill('0'), ...b]
  if (all.length !== 8) return null
  const g = all.map(x => parseInt(x || '0', 16))
  return g.some(x => Number.isNaN(x) || x < 0 || x > 0xffff) ? null : g
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4.check(ip, 'ipv4')
  if (isIP(ip) !== 6) return true // not an address we understand: refuse
  const g = v6Groups(ip)
  if (!g) return true
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), NAT64 (64:ff9b::/96): the last 32 bits
  const zero5 = g.slice(0, 5).every(x => x === 0)
  if (
    (zero5 && (g[5] === 0xffff || g[5] === 0)) ||
    (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0))
  )
    return v4.check(v4From(g[6], g[7]), 'ipv4') || (g[6] === 0 && g[7] <= 1)
  // 6to4 (2002:AABB:CCDD::/16) carries an IPv4 address in bits 16-47
  if (g[0] === 0x2002) return v4.check(v4From(g[1], g[2]), 'ipv4')
  return v6.check(g.map(x => x.toString(16)).join(':'), 'ipv6')
}

/** DNS for the connect itself: an answer that points inside is refused right there. */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4)
    const list = addresses as unknown as { address: string; family: number }[]
    if (!list.length || list.some(a => isPrivateAddress(a.address)))
      return callback(Object.assign(new Error('private address'), { code: 'EPRIVATE' }), '', 4)
    if ((options as { all?: boolean }).all)
      return (callback as unknown as (e: null, a: typeof list) => void)(null, list)
    callback(null, list[0].address, list[0].family)
  })
}

function checkUrl(raw: string | URL): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new HttpError(400, 'bad_url', 'That is not a link')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new HttpError(400, 'bad_url', 'Only http and https links')
  if (url.username || url.password) throw new HttpError(400, 'bad_url', 'Links with a login are not fetched')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && isPrivateAddress(host))
    throw new HttpError(400, 'bad_url', 'Links into private networks are not fetched')
  if (host === 'localhost' || /\.(localhost|local|internal|home|lan)$/i.test(host))
    throw new HttpError(400, 'bad_url', 'Links into private networks are not fetched')
  return url
}

function getOnce(
  url: URL,
  maxBytes: number,
  signal: AbortSignal
): Promise<{ status: number; location: string | null; body: string }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http
    const req = mod.get(
      url,
      {
        lookup: safeLookup,
        signal,
        headers: {
          'user-agent': 'openNutrition recipe import (self-hosted)',
          accept: 'text/html,application/xhtml+xml'
        }
      },
      res => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400) {
          res.resume()
          return resolve({ status, location: res.headers.location ?? null, body: '' })
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > maxBytes) {
            res.destroy()
            return resolve({ status, location: null, body: Buffer.concat(chunks).toString('utf8') })
          }
          chunks.push(c)
        })
        res.on('end', () => resolve({ status, location: null, body: Buffer.concat(chunks).toString('utf8') }))
        res.on('error', reject)
      }
    )
    req.on('error', reject)
  })
}

/** GET a public page as text, at most `maxBytes`, following up to 3 redirects. */
export async function fetchPublicText(
  raw: string,
  { maxBytes = 2_000_000, timeoutMs = 10_000 } = {}
): Promise<{ url: string; text: string }> {
  let url = checkUrl(raw)
  const signal = AbortSignal.timeout(timeoutMs)
  for (let hop = 0; hop < 4; hop++) {
    let r
    try {
      r = await getOnce(url, maxBytes, signal)
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'EPRIVATE') throw new HttpError(400, 'bad_url', 'Links into private networks are not fetched')
      if (code === 'ENOTFOUND') throw new HttpError(400, 'bad_url', 'That address does not exist')
      throw new HttpError(502, 'fetch_failed', 'Could not reach that page')
    }
    if (r.status >= 300 && r.status < 400 && r.location) {
      url = checkUrl(new URL(r.location, url))
      continue
    }
    if (r.status < 200 || r.status >= 300) throw new HttpError(502, 'fetch_failed', `The page answered ${r.status}`)
    return { url: url.toString(), text: r.body }
  }
  throw new HttpError(502, 'fetch_failed', 'Too many redirects')
}
