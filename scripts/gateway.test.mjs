// Starts the gateway (deploy/gateway/nginx.conf.template on the web image's base) with a stand-in for
// the api and the mcp container behind it, and checks which addresses its public server block
// (docs/MCP_REMOTE.md) hands them, and which it answers itself. Needs Docker.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
const service = (name, port) => `server { listen 127.0.0.1:${port}; location / { return 200 "${name} $request_method $request_uri"; } }\n`

const started = []
const dir = mkdtempSync(join(tmpdir(), 'gateway-test-'))
writeFileSync(join(dir, 'services.conf'), service('api', settings.PORT) + service('mcp', settings.MCP_PORT))
after(() => {
  for (const id of started) docker('rm', '-f', id)
  rmSync(dir, { recursive: true, force: true })
})

// The public port of a gateway under `base`: `ask(method, path)` answers `{ status, body }`.
async function gateway(base) {
  const env = Object.entries({ ...settings, BASE_PATH: base }).flatMap(([k, v]) => ['-e', `${k}=${v}`])
  const id = docker('run', '-d', '--rm', '-p', `127.0.0.1::${settings.MCP_PUBLIC_PORT}`, ...env,
    '-v', `${join(repoRoot, 'deploy/gateway/nginx.conf.template')}:/etc/nginx/templates/default.conf.template:ro`,
    '-v', `${join(dir, 'services.conf')}:/etc/nginx/conf.d/services.conf:ro`, IMAGE)
  started.push(id)
  const port = Number(docker('port', id, `${settings.MCP_PUBLIC_PORT}/tcp`).split(':').at(-1))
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
  for (let i = 0; ; i++) {
    try {
      await ask('GET', '/')
      return ask
    } catch (e) {
      if (i === 100) throw new Error('the gateway never answered', { cause: e })
      await sleep(100)
    }
  }
}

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
