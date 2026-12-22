// @vitest-environment happy-dom
// Issue #238: ForkLift behind a reverse proxy that serves it under a subpath. The assets were
// already relative; the API call was not, so it went to the proxy's own root where nothing
// answers it. The base is read from where the app is being served.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { api, appBase, beacon } from './api.ts'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const at = pathname => appBase({ pathname })

describe('the app knows where it is served from', () => {
  it('is the site root for an ordinary deployment', () => {
    expect(at('/')).toBe('/')
    expect(at('/index.html')).toBe('/')
  })

  it('keeps the proxy prefix of a subpath deployment', () => {
    expect(at('/myGym/')).toBe('/myGym/')
    expect(at('/myGym/index.html')).toBe('/myGym/')
    expect(at('/a/b/c/')).toBe('/a/b/c/')
  })

  it('drops a stale deep path rather than inventing a base from it', () => {
    // nginx sends these back to the app root before React boots; this is the belt and braces.
    expect(at('/myGym/plan/r/x')).toBe('/myGym/plan/r/')
    expect(at('/plan')).toBe('/')
  })

  it('survives a missing or odd location', () => {
    expect(appBase(null)).toBe('/')
    expect(at('')).toBe('/')
  })
})

describe('the "left" beacon of the web app', () => {
  afterEach(() => { vi.unstubAllGlobals(); history.replaceState(null, '', '/') })

  it('goes to the API of the copy it was served from, as JSON', async () => {
    history.replaceState(null, '', '/myGym/')
    const sendBeacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon })
    expect(beacon('activity', { active: false })).toBe(true)
    const [url, blob] = sendBeacon.mock.calls[0]
    expect(url).toBe('/myGym/api/trpc/activity')
    expect(blob.type).toBe('application/json')
    expect(JSON.parse(await blob.text())).toEqual({ active: false })
  })

  it('a browser without sendBeacon just skips it', () => {
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: undefined })
    expect(beacon('activity', { active: false })).toBe(false)
  })
})

// What the web container does with a request, read off deploy/gateway/nginx.conf.template itself.
// A path, not a URL: under happy-dom `URL` is the DOM's, which node:fs will not take.
const NGINX = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../../deploy/gateway/nginx.conf.template'), 'utf8')

// Each { } block's own directives, its nested blocks left out. Comments go first, and so do
// ${VAR} placeholders, whose braces are envsubst's, not nginx's.
function blocksOf(conf) {
  const out = [], stack = ['']
  for (const ch of conf.replace(/#.*$/gm, '').replace(/\$\{\w+\}/g, 'X')) {
    if (ch === '{') stack.push('')
    else if (ch === '}') out.push(stack.pop())
    else stack[stack.length - 1] += ch
  }
  return out
}

// An image keeps for 30 days, said by one Cache-Control: the one that can carry `immutable`.
// `expires` adds a Cache-Control of its own (and an Expires header) beside it.
describe('the cache lifetime nginx gives an image', () => {
  it('is said once, by the explicit header, with no expires beside it', () => {
    expect(NGINX.replace(/#.*$/gm, '')).not.toMatch(/\bexpires\b/)
    const media = blocksOf(NGINX).filter(b => /\bimmutable\b/.test(b) && !/31536000/.test(b))
    expect(media.length).toBe(1)
    for (const b of media) expect(b).toMatch(/\badd_header\s+Cache-Control\s+"public, max-age=2592000, immutable"\s*;/)
  })
})

// A build chunk's name carries its content hash: kept a year without asking again. The shell,
// sw.js, the manifest and anything without a hash in its name still revalidate every time.
describe('the cache lifetime nginx gives a build chunk', () => {
  const at = NGINX.indexOf('location ~* /assets/')
  it('is a year, immutable, with the same security headers, ahead of the shell rule', () => {
    expect(at).toBeGreaterThan(-1)
    expect(at).toBeLessThan(NGINX.indexOf('location ~* \\.(js|css|json|html)$'))
    const [block] = blocksOf(NGINX.slice(at))
    expect(block).toMatch(/\badd_header\s+Cache-Control\s+"public, max-age=31536000, immutable"\s*;/)
    expect(block).toMatch(/\badd_header\s+Content-Security-Policy\s+"X"\s+always\s*;/)
    expect(block).toMatch(/\badd_header\s+X-Content-Type-Options\s+"nosniff"\s+always\s*;/)
  })
  it('matches hashed chunks only', () => {
    const re = new RegExp(/location ~\* (\S+) \{/.exec(NGINX.slice(at))[1], 'i')
    for (const u of ['/assets/index-DdAX9ec6.js', '/gym/assets/rolldown-runtime-QTnfLwEv.js', '/assets/index-zMZnqmc9.css', '/assets/pt-BR-p55Y2oCC.js'])
      expect(re.test(u), u).toBe(true)
    for (const u of ['/sw.js', '/index.html', '/manifest.json', '/assets/index.js', '/icon-180.png'])
      expect(re.test(u), u).toBe(false)
  })
})

// The template as nginx gets it for a given BASE_PATH, comments left out. Its PCRE patterns are
// valid JavaScript too, apart from \Q…\E (PCRE's quotes for literal text), which `quoted` turns
// into the same text escaped. Otherwise they run here the way nginx runs them.
const render = base => NGINX.replace(/#.*$/gm, '').replace(/\$\{BASE_PATH\}/g, base).replace(/\$\{\w+\}/g, 'X')
const quoted = pattern => pattern.replace(/\\Q([\s\S]*?)(?:\\E|$)/g, (_, text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))

// A proxy that passes its prefix through (BASE_PATH=/gym) has both /api blocks matching
// /gym/api/..., but the API's routes are /api/... . The prefix used to be forwarded as-is, and
// every call under the prefix was answered 404. A map takes it off.
describe('what nginx forwards to the API', () => {
  const MAP = /\bmap\s+\$request_uri\s+\$(\w+)\s*\{\s*"~([^"]*)"\s+\$(\w+)\s*;\s*\}/
  // The target the API receives. No match: the map is empty and nginx sends the request's own.
  function forwarded(base, target) {
    const [, , pattern, group] = render(base).match(MAP)
    const m = new RegExp(quoted(pattern)).exec(target)
    return m ? m.groups[group] : target
  }

  it('both /api blocks send the mapped target, photo and video uploads included', () => {
    for (const base of ['', '/gym']) {
      const conf = render(base)
      for (const prefix of ['/api/', '/api/media/']) {
        const block = conf.match(new RegExp('location \\^~ ' + base + prefix + ' \\{([^}]*)\\}'))
        expect(block).toBeTruthy()
        expect(block[1]).toMatch(new RegExp('\\bproxy_pass\\s+\\$api_upstream\\$' + conf.match(MAP)[1] + ';'))
      }
    }
  })

  it('no block hands the API the target as it came in', () => {
    const conf = render('/gym')
    const passes = part => [...part.matchAll(/\bproxy_pass\s+([^;]+);/g)].map(m => m[1])
      .filter(to => to.startsWith('$api_upstream'))
    const door = conf.lastIndexOf('server {')
    // /api/, /api/media/ and the OAuth discovery documents.
    expect(passes(conf.slice(0, door))).toEqual(Array(3).fill('$api_upstream$api_request_uri'))
    // The public door: the documents and the token endpoints, each written out
    // (scripts/gateway.test.mjs runs it).
    expect(passes(conf.slice(door))).toEqual([
      '$api_upstream/.well-known/$public_document$public_document_of',
      '$api_upstream/api/oauth/$public_oauth_call'
    ])
  })

  it('takes a passed-through prefix off, query and all', () => {
    expect(forwarded('/gym', '/gym/api/health')).toBe('/api/health')
    expect(forwarded('/gym', '/gym/api/login/options?x=1')).toBe('/api/login/options?x=1')
    expect(forwarded('/gym', '/gym//api/health')).toBe('//api/health')
    expect(forwarded('/gym', '/gym/api/media/missing')).toBe('/api/media/missing')
    expect(forwarded('/gym', '/gym/api/media/' + 'a'.repeat(64))).toBe('/api/media/' + 'a'.repeat(64))
    // Not the prefix as sent: forwarded untouched, and the API 404s it as before.
    expect(forwarded('/gym', '/%67ym/api/health')).toBe('/%67ym/api/health')
  })

  it('changes nothing at the site root', () => {
    for (const t of ['/api/health', '/api/health?x=1', '//api/health', '/api/%68ealth', '/api/../api/me'])
      expect(forwarded('', t)).toBe(t)
  })

  it('reads BASE_PATH as text, not as a pattern', () => {
    expect(forwarded('/g.ym', '/g.ym/api/health')).toBe('/api/health')
    // As a pattern, "." matched the X and /gXym was taken off as if it were the prefix.
    expect(forwarded('/g.ym', '/gXym/../g.ym/api/health')).toBe('/gXym/../g.ym/api/health')
    // As a pattern, "g+" never matched the "+" itself, and the prefix was left on.
    expect(forwarded('/g+ym', '/g+ym/api/health')).toBe('/api/health')
    expect(forwarded('/a/b', '/a/b/api/x?q=1')).toBe('/api/x?q=1')
    // A longer first segment is not the prefix.
    expect(forwarded('/gym', '/gymnasium/../gym/api/health')).toBe('/gymnasium/../gym/api/health')
  })
})

// Under BASE_PATH every static location takes the prefix off with a rewrite before it looks on
// disk. Read as a pattern, BASE_PATH=/g+ym never matched /g+ym itself: /g+ym/ was not found, went
// to @root, and @root sent it back to /g+ym/, forever; the assets and images 404'd.
describe('the file nginx looks for under BASE_PATH', () => {
  const REWRITE = /\brewrite\s+(\S+)\s+(\S+)\s+break\s*;/g
  // All four rewrites (the app's prefix block and the three cache blocks) give the same answer.
  function onDisk(base, uri) {
    const got = [...render(base).matchAll(REWRITE)].map(([, pattern, to]) => {
      const m = new RegExp(quoted(pattern)).exec(uri)
      return m ? to.replace(/\$(\d)/g, (_, i) => m[i]) : uri
    })
    expect(got.length).toBe(4)
    expect(new Set(got).size).toBe(1)
    return got[0]
  }

  it('takes the prefix off, so the shell at the prefix is found rather than redirected to itself', () => {
    expect(onDisk('/g+ym', '/g+ym/')).toBe('/')
    expect(onDisk('/g+ym', '/g+ym/assets/index.js')).toBe('/assets/index.js')
    expect(onDisk('/g+ym', '/g+ym/icon-180.png')).toBe('/icon-180.png')
    expect(onDisk('/gym', '/gym/icon-180.png')).toBe('/icon-180.png')
    expect(onDisk('/a/b', '/a/b/index.html')).toBe('/index.html')
  })

  it('reads BASE_PATH as text, not as a pattern', () => {
    expect(onDisk('/g.ym', '/g.ym/assets/index.js')).toBe('/assets/index.js')
    expect(onDisk('/g.ym', '/gXym/assets/index.js')).toBe('/gXym/assets/index.js')
    expect(onDisk('/gym', '/gymnasium/index.js')).toBe('/gymnasium/index.js')
  })

  it('changes nothing at the site root', () => {
    for (const uri of ['/', '/index.html', '/assets/index.js', '/icon-180.png', '//x.js'])
      expect(onDisk('', uri)).toBe(uri)
  })
})

// nginx's automatic /api -> /api/ redirect was absolute, built from its own scheme and port:
// http://host:8080/api/, unreachable behind an https proxy. Relative is set once for the whole
// server, so no location can leave it out.
describe('the redirects nginx sends', () => {
  it('carry a relative Location, for every location', () => {
    const [server] = blocksOf(NGINX).filter(b => /\blisten\b/.test(b))
    expect(server).toMatch(/\babsolute_redirect\s+off\s*;/)
    expect(NGINX.replace(/#.*$/gm, '')).not.toMatch(/\babsolute_redirect\s+on\b/)
  })
})

// A BASE_PATH of "/gym/" or "gym" renders location prefixes nginx never matches: the container
// came up and 404'd under the prefix, silently. The web image now refuses to start on one, from a
// script nginx's entrypoint runs before it renders the template. Run here with sh, as it is there.
describe('the web container refuses a BASE_PATH it cannot serve', () => {
  const DEPLOY = join(dirname(fileURLToPath(import.meta.url)), '../../../../deploy')
  const check = value => {
    const env = { PATH: process.env.PATH }
    if (value !== undefined) env.BASE_PATH = value
    return spawnSync('sh', [join(DEPLOY, 'gateway/05-check-base-path.sh')], { env, encoding: 'utf8' })
  }

  it.each([[undefined], [''], ['/gym'], ['/a/b'], ['/g+ym']])('starts with BASE_PATH=%s', value => {
    const r = check(value)
    expect(r.status).toBe(0)
    expect(r.stderr).toBe('')
  })

  it.each([['/gym/', 'ends with "/"'], ['/', 'ends with "/"'], ['gym', 'does not start with "/"'], ['gym/', 'ends with "/"']])(
    'refuses BASE_PATH=%s, and says why', (value, why) => {
      const r = check(value)
      expect(r.status).toBe(1)
      expect(r.stderr).toContain(`BASE_PATH="${value}" ${why}`)
      expect(r.stderr).toContain('BASE_PATH=/gym')
    })

  it('is installed where the entrypoint runs it, and executable', () => {
    // Not executable, the entrypoint skips it with a log line and nginx starts anyway. Its 05
    // sorts before 20-envsubst-on-templates.sh, nginx's own step that renders the template.
    const dockerfile = readFileSync(join(DEPLOY, 'docker/web.Dockerfile'), 'utf8')
    expect(dockerfile).toMatch(/^COPY --chmod=755 deploy\/gateway\/05-check-base-path\.sh \/docker-entrypoint\.d\/$/m)
  })

  it('runs nginx as uid 101 and still listens on port 80', () => {
    // nginx:alpine starts its master as root so it can create /var/cache/nginx, and a non-root
    // master there dies on mkdir. The unprivileged base is uid 101, but apk cannot upgrade as
    // that user, so the upgrade runs as root and 101 is the last USER — the entrypoint and the
    // master both stay there. The listen port stays 80: compose, the probes and the healthcheck
    // all address NGINX_PORT. The base image's EXPOSE 8080 is only metadata.
    const dockerfile = readFileSync(join(DEPLOY, 'docker/web.Dockerfile'), 'utf8')
    expect(dockerfile).toMatch(/^FROM --platform=\$BUILDPLATFORM node:26-alpine AS build$/m)
    expect(dockerfile).toMatch(/^FROM nginx\/nginx-unprivileged:1-alpine AS runtime$/m)
    const users = [...dockerfile.matchAll(/^USER \S+$/gm)].map(m => m[0])
    expect(users.at(-1)).toBe('USER 101')
    const root = dockerfile.search(/^USER root$/m)
    const upgrade = dockerfile.search(/^RUN apk upgrade --no-cache/m)
    const finalUser = dockerfile.lastIndexOf('USER 101')
    expect(root).toBeGreaterThanOrEqual(0)
    expect(upgrade).toBeGreaterThan(root)
    expect(finalUser).toBeGreaterThan(upgrade)
    expect(dockerfile).toMatch(/^ENV NGINX_PORT=80$/m)
    expect(dockerfile).toMatch(/^COPY deploy\/gateway\/nginx\.conf\.template \/etc\/nginx\/templates\/default\.conf\.template$/m)
  })
})

// A path that begins with two slashes is still served the real app on the real origin: nginx
// merges the slashes and resolves an encoded "..%2F" before it looks for a file, so
// https://gym.example//evil.example/..%2F/ is the shell, with its scripts. Taken as-is, that
// path is a protocol-relative URL, and every API call, the passkey sign-in included, went to
// evil.example.
const ORIGIN = 'https://gym.test'
const lands = base => new URL(base.replace(/\/$/, '') + '/api/login/verify', ORIGIN).origin

describe('the base never leaves the page\'s origin', () => {
  it.each([
    ['//evil.example/', '/evil.example/'],
    ['//evil.example//', '/evil.example/'],
    ['///evil.example/', '/evil.example/'],
    ['//evil.example/..%2F/', '/evil.example/..%2F/'],
    ['/gym//evil.example/', '/gym/evil.example/'],
    ['//', '/'],
    ['///', '/'],
    ['//index.html', '/'],
    ['/\\evil.example/', '/evil.example/'],
  ])('%s is the path %s on this origin', (pathname, base) => {
    expect(at(pathname)).toBe(base)
    expect(lands(at(pathname))).toBe(ORIGIN)
  })

  it.each([
    ['/', '/'],
    ['/gym/', '/gym/'],
    ['/gym/index.html', '/gym/'],
  ])('an ordinary %s is unchanged', (pathname, base) => {
    expect(at(pathname)).toBe(base)
    expect(lands(at(pathname))).toBe(ORIGIN)
  })

  it('a base the URL parser would still read as another host is refused, not used', () => {
    // A real location never has a raw tab in its path (the parser drops it on the way in), which
    // is exactly why the last word goes to the parser rather than to the slash rule alone.
    expect(() => at('/\t/evil.example/')).toThrow(/another site/)
  })
})

// The same pages through api() itself. Each is the real shell on the stock web image: "//",
// "///" and "//index.html" because nginx merges the slashes, "//evil.example/..%2F/" because it
// also resolves the encoded "..". Read as-is, the first three sent every call to https://api/...
// and the last one to evil.example.
describe('api() on a page whose path starts with two slashes', () => {
  const home = location.href
  afterEach(() => { vi.unstubAllGlobals(); window.happyDOM.setURL(home) })

  it.each([
    ['//', '/api/login/options'],
    ['///', '/api/login/options'],
    ['//index.html', '/api/login/options'],
    ['//evil.example/..%2F/', '/evil.example/..%2F/api/login/options'],
  ])('a page at %s still calls this origin, never the host its path names', async (path, expected) => {
    window.happyDOM.setURL(ORIGIN + path)
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    await api('/api/login/options', { method: 'POST', body: '{}' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = fetchMock.mock.calls[0][0]
    expect(new URL(url, location.href).origin).toBe(ORIGIN)
    expect(url).toBe(expected)
  })
})

// The public door Claude's servers reach through the tunnel (docs/MCP_REMOTE.md): /mcp, the OAuth
// documents and the token endpoints, nothing else. The app, sign-in, the authorize step and the
// consent page are only on the other server, which may be VPN only.
describe('the public door', () => {
  // The second server block, its locations in nginx's order: exact first, then the regexes as
  // written, then `location /`.
  function door(base) {
    const conf = render(base)
    const server = conf.slice(conf.lastIndexOf('server {'))
    // Each location with its whole body, nested blocks included.
    const locations = [...server.matchAll(/location (=|~) (\S+) \{/g)].map(m => {
      let depth = 1, i = m.index + m[0].length
      for (; depth && i < server.length; i++) depth += server[i] === '{' ? 1 : server[i] === '}' ? -1 : 0
      return { kind: m[1], pattern: m[2], body: server.slice(m.index + m[0].length, i - 1) }
    })
    const exact = locations.filter(l => l.kind === '=').map(l => ({ path: l.pattern, body: l.body }))
    const regex = locations.filter(l => l.kind === '~').map(l => ({ re: new RegExp(quoted(l.pattern)), body: l.body }))
    return (method, path) => {
      const hit = exact.find(l => l.path === path) ?? regex.find(l => l.re.test(path))
      if (!hit) return 404
      const only = /limit_except (\w+)/.exec(hit.body)?.[1]
      if (only && only !== method) return 403
      const post = /if \(\$request_method != (\w+)\) \{ return 405; \}/.exec(hit.body)?.[1]
      if (post && post !== method) return 405
      return /\$mcp_upstream/.test(hit.body) ? 'mcp' : 'api'
    }
  }

  it('listens on its own port, and anything not listed is a 404', () => {
    const conf = NGINX.replace(/#.*$/gm, '')
    const server = conf.slice(conf.lastIndexOf('server {'))
    expect(server).toMatch(/listen \$\{MCP_PUBLIC_PORT\};/)
    expect(server).toMatch(/location \/ \{\s*return 404/)
    expect(server).not.toMatch(/root |try_files|CONTENT_SECURITY_POLICY/)
  })

  it('lets through what Claude needs', () => {
    for (const base of ['', '/gym']) {
      const at = door(base)
      expect(at('POST', base + '/mcp')).toBe('mcp')
      expect(at('POST', base + '/api/oauth/token')).toBe('api')
      expect(at('POST', base + '/api/oauth/revoke')).toBe('api')
      expect(at('POST', base + '/api/oauth/register')).toBe('api')
      expect(at('GET', '/.well-known/oauth-authorization-server' + base)).toBe('api')
      expect(at('GET', '/.well-known/oauth-protected-resource' + base + '/mcp')).toBe('api')
    }
  })

  it('refuses the app, sign-in, the API and the steps that belong in the owner\'s browser', () => {
    for (const base of ['', '/gym']) {
      const at = door(base)
      for (const p of ['/', '/index.html', '/api/login/password', '/api/trpc/auth.me', '/api/trpc/tokenData.me',
        '/api/oauth/authorize', '/api/oauth/request', '/api/oauth/approve', '/api/oauth/deny', '/api/health',
        '/api/media/x', '/api/oauth/token/x', '/mcp/x', '/.well-known/security.txt'])
        expect(at('GET', base + p), p).toBe(404)
      expect(at('GET', base + '/mcp')).toBe(405)
      expect(at('GET', base + '/api/oauth/token')).toBe(405)
      expect(at('POST', '/.well-known/oauth-authorization-server')).toBe(403)
    }
  })

  it('counts each caller by the address the tunnel names, never the tunnel\'s own', () => {
    const conf = render('')
    const server = conf.slice(conf.lastIndexOf('server {'))
    expect(conf).toMatch(/map \$http_cf_connecting_ip \$public_client \{\s*"" \$remote_addr;\s*default \$http_cf_connecting_ip;/)
    expect(server).toMatch(/access_log \S+ public_door;/)
    for (const line of server.match(/proxy_set_header (X-Forwarded-For|X-Real-IP|CF-Connecting-IP) [^;]+;/g))
      expect(line).toMatch(/\$public_client;$/)
  })

  it('limits each caller, an IPv6 one by its network', () => {
    const conf = NGINX.replace(/#.*$/gm, '')
    const server = conf.slice(conf.lastIndexOf('server {'))
    expect(conf).toMatch(/limit_req_zone \$public_caller zone=public_door:/)
    expect(server).toMatch(/limit_req zone=public_door burst=\d+ nodelay;/)
    expect(server).toMatch(/limit_req_status 429;/)
    const block = /map \$public_client \$public_caller \{([\s\S]*?)\n\}/.exec(conf)[1]
    const rules = [...block.matchAll(/"~\*([^"]+)"/g)].map(m => new RegExp(m[1], 'i'))
    expect(rules.length).toBe(2)
    const key = ip => rules.map(r => r.exec(ip)?.[1]).find(Boolean) ?? ip
    expect(key('203.0.113.7')).toBe('203.0.113.7')
    expect(key('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2')
    expect(key('2001:db8:1:2::9')).toBe('2001:db8:1:2')
    expect(key('2001:db8:1::9')).toBe('2001:db8:1')
    expect(key('2001:db8::1:2:3:4')).toBe('2001:db8')
  })

  it('refuses plain http, which Cloudflare passes on unless told not to', () => {
    const conf = NGINX.replace(/#.*$/gm, '')
    const server = conf.slice(conf.lastIndexOf('server {'))
    expect(server).toMatch(/if \(\$http_x_forwarded_proto = "http"\) \{\s*return 403/)
  })
})
