// Starts the gateway (deploy/gateway/nginx.conf.template on the web image's base) with a stand-in for
// the api and the mcp container behind it, and checks which addresses its public server block
// (docs/MCP_REMOTE.md) hands them, and which it answers itself. Needs Docker.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { repoRoot } from './env.mjs'

// Match the web image's base (deploy/docker/web.Dockerfile).
const IMAGE = process.env.TEST_NGINX_IMAGE ?? 'nginx/nginx-unprivileged:1-alpine'
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// The settings the web image starts with, but for the two services: they are in the same container.
const dockerfile = readFileSync(join(repoRoot, 'deploy/docker/web.Dockerfile'), 'utf8')
const defaults = Object.fromEntries([...dockerfile.matchAll(/^ENV (\w+)=(.*)$/gm)].map(m => [m[1], m[2].replace(/^"(.*)"$/, '$1')]))
const settings = { ...defaults, NGINX_PORT: '8080', BACKEND: '127.0.0.1', MCP_BACKEND: '127.0.0.1' }

// Each service answers with its name and the request line it was sent.
const service = (name, port) => `server { listen 127.0.0.1:${port}; access_log off; location / { return 200 "${name} $request_method $request_uri"; } }\n`

const started = []
const dir = mkdtempSync(join(tmpdir(), 'gateway-test-'))
writeFileSync(join(dir, 'services.conf'), service('api', settings.PORT) + service('mcp', settings.MCP_PORT))
after(() => {
  for (const name of started) docker('rm', '-f', name)
  rmSync(dir, { recursive: true, force: true })
})

// The public port of a gateway under `base`: `ask(method, path)` answers `{ status, body }`.
async function gateway(base) {
  const env = Object.entries({ ...settings, BASE_PATH: base }).flatMap(([k, v]) => ['-e', `${k}=${v}`])
  const name = `gateway-test-${randomUUID()}`
  // `timeout` ends the container by itself when this run is killed before it can.
  const run = spawn('docker', ['run', '--rm', '--name', name, '-p', `127.0.0.1::${settings.MCP_PUBLIC_PORT}`, ...env,
    '-v', `${join(repoRoot, 'deploy/gateway/nginx.conf.template')}:/etc/nginx/templates/default.conf.template:ro`,
    '-v', `${join(dir, 'services.conf')}:/etc/nginx/conf.d/services.conf:ro`,
    '--entrypoint', 'timeout', IMAGE, '300', '/docker-entrypoint.sh', 'nginx', '-g', 'daemon off;'])
  started.push(name)
  let log = ''
  for (const out of [run.stdout, run.stderr]) out.setEncoding('utf8').on('data', d => { log += d })
  let port = 0
  let caller = 0
  const ask = (method, path) => new Promise((resolve, reject) => {
    // A caller of its own for each request, so the limit per caller does not count them together.
    const headers = { 'CF-Connecting-IP': `192.0.2.${++caller % 250}`, 'X-Forwarded-Proto': 'https' }
    const req = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, res => {
      let body = ''
      res.setEncoding('utf8').on('data', d => { body += d }).on('end', () => resolve({ status: res.statusCode, body }))
    })
    req.on('error', reject).end()
  })
  // Up to a minute, for a first run that has to pull the image.
  for (let i = 0; i < 600 && run.exitCode === null; i++) {
    try {
      port ||= Number(docker('port', name, `${settings.MCP_PUBLIC_PORT}/tcp`).split(':').at(-1))
      await ask('GET', '/')
      // The app's own server, asked from inside, and what the gateway wrote down.
      ask.app = path => docker('exec', name, 'wget', '-qO-', `http://127.0.0.1:${settings.NGINX_PORT}${path}`)
      ask.log = () => log
      return ask
    } catch {
      await sleep(100)
    }
  }
  throw new Error(`the gateway did not start:\n${log}`)
}

void it('the access log has no query strings', async () => {
  const ask = await gateway('')
  assert.match(ask.app('/api/trpc/health.heartDays?input=107-131-162'), /^api GET .*107-131-162/)
  await ask('GET', '/mcp?key=a-secret')
  for (let i = 0; i < 50 && !/GET \/mcp"/.test(ask.log()); i++) await sleep(100)
  assert.match(ask.log(), /"GET \/api\/trpc\/health\.heartDays HTTP/)
  assert.doesNotMatch(ask.log(), /107-131-162|a-secret/)
})

// A new address is a decision: it goes here, in the template's own list and in docs/MCP_REMOTE.md.
void it('the public block has these locations and sends to these addresses, and no others', () => {
  const template = readFileSync(join(repoRoot, 'deploy/gateway/nginx.conf.template'), 'utf8').replace(/^\s*#.*$/gm, '')
  const servers = template.split(/^server \{$/m).slice(1)
  assert.equal(servers.length, 2)
  const all = pattern => [...servers[1].matchAll(pattern)].map(m => m[1])
  assert.deepEqual(all(/\blocation\s+(.+) \{$/gm), [
    '= ${BASE_PATH}/mcp',
    String.raw`~ ^(\Q${'${BASE_PATH}'}\E)?/\.well-known/(?<public_document>oauth-authorization-server|oauth-protected-resource|openid-configuration)(\Q${'${BASE_PATH}'}\E)?(?<public_document_of>/mcp)?$`,
    String.raw`~ ^\Q${'${BASE_PATH}'}\E/api/oauth/(?<public_oauth_call>token|revoke|register)$`,
    '@public_mcp_off',
    '@public_post_only',
    '@public_busy',
    '/'
  ])
  assert.deepEqual(all(/\bproxy_pass\s+([^;]+);/g), [
    '$mcp_upstream/mcp',
    '$api_upstream/.well-known/$public_document$public_document_of',
    '$api_upstream/api/oauth/$public_oauth_call'
  ])
})

for (const base of ['', '/gym']) {
  void describe(`the public port, BASE_PATH "${base}"`, async () => {
    const ask = await gateway(base)
    const documents = ['oauth-authorization-server', 'oauth-protected-resource', 'openid-configuration']
      .flatMap(name => [name, name + '/mcp'])

    void it('passes the MCP endpoint and the token calls on, each to its fixed address', async () => {
      for (const [path, sent] of [
        ['/mcp', 'mcp POST /mcp'],
        ['/api/oauth/token', 'api POST /api/oauth/token'],
        ['/api/oauth/revoke', 'api POST /api/oauth/revoke'],
        ['/api/oauth/register', 'api POST /api/oauth/register']
      ]) assert.deepEqual(await ask('POST', base + path), { status: 200, body: sent }, path)
    })

    void it('passes the discovery documents on, with the prefix in any of its places', async () => {
      for (const doc of documents) {
        const [name, of = ''] = doc.split(/(?=\/)/)
        const sent = { status: 200, body: `api GET /.well-known/${doc}` }
        for (const path of [`/.well-known/${doc}`, `${base}/.well-known/${doc}`, `/.well-known/${name}${base}${of}`])
          assert.deepEqual(await ask('GET', path), sent, path)
      }
    })

    void it('sends a service its own spelling of the address, never the caller\'s', async () => {
      for (const [method, path, sent] of [
        ['POST', '/%6Dcp?a=1', 'mcp POST /mcp'],
        ['POST', '/api/oauth/%74oken?a=1', 'api POST /api/oauth/token'],
        ['POST', '//api//oauth/revoke', 'api POST /api/oauth/revoke'],
        ['GET', '/.well-known/openid%2Dconfiguration?a=1', 'api GET /.well-known/openid-configuration']
      ]) assert.deepEqual(await ask(method, base + path), { status: 200, body: sent }, path)
    })

    void it('answers everything else itself', async () => {
      const notFound = { status: 404, body: '{"error":"not found"}' }
      for (const path of ['/', '/index.html', '/mcp/', '/mcp/health', '/api/health', '/api/login/password', '/api/trpc/auth.me',
        '/api/trpc/tokenData.me', '/api/media/x', '/api/oauth/', '/api/oauth/authorize', '/api/oauth/request', '/api/oauth/approve',
        '/api/oauth/deny', '/api/oauth/token/', '/api/oauth/tokens', '/.well-known/', '/.well-known/security.txt'])
        for (const method of ['GET', 'POST']) assert.deepEqual(await ask(method, base + path), notFound, `${method} ${path}`)
      if (base) assert.deepEqual(await ask('POST', '/api/oauth/token'), notFound, 'without the prefix')
    })

    void it('takes each call by its own method only', async () => {
      for (const path of ['/mcp', '/api/oauth/token', '/api/oauth/revoke', '/api/oauth/register'])
        for (const method of ['GET', 'PUT', 'DELETE'])
          assert.deepEqual(await ask(method, base + path), { status: 405, body: '{"error":"POST only"}' }, `${method} ${path}`)
      assert.equal((await ask('POST', '/.well-known/openid-configuration')).status, 403)
    })
  })
}
