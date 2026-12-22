#!/usr/bin/env node
// Starts the images of a release as a server does, with the compose file and an .env of its own, before
// the release is published (docs/RELEASES.md, "Starting the images").
//
//   node scripts/release-start.mjs <version>                 on an empty database
//   node scripts/release-start.mjs <version> --over <last> --checkout <dir>
//                                                            on a database the release <last> left, with
//                                                            that release's compose file and .env.example,
//                                                            read from a checkout of its tag in <dir>
//
// Passes when every container is healthy, the page and its script come through the gateway, /mcp answers,
// and a profile can be made and read back (release-profile.mjs). Runs anywhere with Docker: it takes a free
// port, and its containers, volume and files are gone afterwards.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { repoRoot } from './env.mjs'
import * as now from './release-profile.mjs'

const { values: { over, checkout }, positionals: [version] } = parseArgs({
  allowPositionals: true,
  options: { over: { type: 'string' }, checkout: { type: 'string' } },
})
if (!version || !over !== !checkout) {
  console.error('usage: node scripts/release-start.mjs <version> [--over <last version> --checkout <its checkout>]')
  process.exit(2)
}

// A server's folder: the compose file, .env and data/.
const dir = mkdtempSync(join(tmpdir(), 'release-start-'))
const from = join(checkout ?? repoRoot, 'deploy')
copyFileSync(join(from, 'docker-compose.yml'), join(dir, 'docker-compose.yml'))
copyFileSync(join(from, '.env.example'), join(dir, '.env'))
appendFileSync(join(dir, '.env'), '\nPOSTGRES_PASSWORD=made-up\nCOMPOSE_PROFILES=mcp\nMCP=on\nPUBLISH_HOST=127.0.0.1\nWEB_PORT=0\n')
mkdirSync(join(dir, 'data'))
chmodSync(join(dir, 'data'), 0o777) // the api runs as uid 1000, whoever runs this

// Only what compose needs of this shell: a name set here would win over the .env.
const { PATH, HOME, DOCKER_HOST, DOCKER_CONFIG } = process.env
function compose(v, args, { capture = false } = {}) {
  const r = spawnSync('docker', ['compose', '--progress', 'quiet', '-p', basename(dir).toLowerCase(), ...args], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    env: { PATH, HOME, ...(DOCKER_HOST && { DOCKER_HOST }), ...(DOCKER_CONFIG && { DOCKER_CONFIG }), FORKLIFT_VERSION: v },
  })
  assert.equal(r.status, 0, `docker compose ${args[0]} failed`)
  return r.stdout?.trim()
}

/** Starts the release `v` and waits until every container's health check passes; answers its address. */
async function start(v) {
  console.log(`\n── ${v} ──`)
  // --no-build: an image that is not there fails, instead of being built from this folder.
  compose(v, ['up', '--detach', '--no-build', '--quiet-pull', '--wait', '--wait-timeout', '120'])
  const base = `http://${compose(v, ['port', 'web', '80'], { capture: true })}`
  const health = await (await fetch(`${base}/api/health`)).json()
  assert.equal(health.version, v, 'another version answers')
  return base
}

/** The page, the script it loads and the MCP server, through the gateway. */
async function gateway(base) {
  const page = await fetch(base)
  assert.equal(page.status, 200, `the page answered ${page.status}`)
  const script = /<script[^>]+type="module"[^>]+src="([^"]+)"/.exec(await page.text())?.[1]
  assert.ok(script, 'the page loads no script')
  const js = await fetch(new URL(script, base))
  assert.equal(js.status, 200, `${script} answered ${js.status}`)
  assert.match(js.headers.get('content-type'), /javascript/)
  // A token nobody made: the MCP server asks the api about it, and answers 502 when it can't.
  const mcp = await fetch(`${base}/mcp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ogt_${'x'.repeat(43)}` }, body: '{}',
  })
  assert.equal(mcp.status, 401, `/mcp answered ${mcp.status} to an unknown token, not 401`)
}

const where = over ? `on the database of ${over}` : 'on an empty database'
let failed = false
try {
  let left
  if (over) {
    const last = await start(over)
    // The last release's own copy, so the calls fit its API. A release from before this check has none:
    // its database then only has what the server puts there itself, and the new version gets the profile.
    const theirs = join(checkout, 'scripts/release-profile.mjs')
    if (existsSync(theirs)) left = await (await import(pathToFileURL(theirs).href)).fillProfile(last)
  }
  const base = await start(version)
  await gateway(base)
  await now.checkProfile(base, left ?? await now.fillProfile(base))
  console.log(`\nOK: ${version} starts ${where}.`)
} catch (e) {
  failed = true
  // The api last: it is the likeliest cause, and the end is what one reads first.
  for (const service of ['web', 'mcp', 'db', 'api']) compose(version, ['logs', '--no-color', '--tail', '60', service])
  console.error(`::error::${version} does not start ${where}: ${e.message.split('\n')[0]}`)
} finally {
  compose(version, ['down', '--volumes', '--timeout', '1'])
  rmSync(dir, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
