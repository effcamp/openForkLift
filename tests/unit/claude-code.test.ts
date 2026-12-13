// Claude Code on the server, for the one person who signed it in: the bridge beside it, what the
// app makes of its answers, and that nobody else's photos ever go that way.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AiProviderError, claudeCode, providerFor, type AiConfig } from '@/modules/ai/providers'
import { parseAnalysis } from '@/modules/ai/schema'
// @ts-expect-error a plain script without types
import { createBridge, readResult } from '../../scripts/claude-code-bridge.mjs'

const SECRET = 'a-secret-that-is-long-enough-123'
const answer = { isFood: true, foods: [{ name: 'margherita pizza', label: null, searchTerms: ['pizza'], estimatedGrams: 350, portionDescription: 'x'.repeat(400), confidence: 'high', notes: null }], uncertainties: [] }

// a stand-in for the `claude` program: it must be asked the safe way, then prints what Claude Code prints
const dir = mkdtempSync(path.join(tmpdir(), 'fake-claude-'))
const fake = path.join(dir, 'claude')
writeFileSync(
  fake,
  `#!/usr/bin/env node
const fs = require('fs')
const a = process.argv.slice(2)
if (a[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0) }
const has = (x) => a.includes(x)
const safe = a[0] === '-p' && a[a.indexOf('--tools') + 1] === 'Read' && has('--restricted') && has('--strict-mcp-config') && has('--no-session-persistence') && has('--json-schema')
const photo = fs.existsSync('./photo.jpg') && fs.readdirSync('.').length === 1
const mode = process.env.FAKE_CLAUDE ?? 'ok'
if (mode === 'loggedout') { console.error('Invalid API key · Please run /login'); process.exit(1) }
if (mode === 'limit') { console.log(JSON.stringify({ is_error: true, subtype: 'error', api_error_status: 429, result: 'Claude usage limit reached' })); process.exit(1) }
console.log(JSON.stringify({ is_error: false, subtype: 'success', result: 'text', structured_output: safe && photo ? ${JSON.stringify(answer)} : { isFood: false, foods: [], uncertainties: ['asked unsafely'] }, modelUsage: { 'claude-opus-5-5': {} } }))
`,
)
chmodSync(fake, 0o755)

const cfg = (over: Partial<AiConfig> = {}): AiConfig => ({ provider: 'ollama', ollamaBaseUrl: 'http://ollama:11434', ollamaModel: 'gemma3:4b', baseUrl: '', apiKey: '', model: '', anthropicApiKey: '', anthropicModel: '', claudeCodeUrl: '', claudeCodeSecret: '', claudeCodeUserId: '', claudeCodeUserIds: [], thirdParty: false, ...over })

let server: ReturnType<typeof createBridge>
let url = ''
beforeAll(async () => {
  server = createBridge({ secret: SECRET, bin: fake, model: '', timeoutMs: 20000 })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((r) => server.close(r)))

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(AiProviderError)
    return (e as AiProviderError).kind
  }
  throw new Error('did not fail')
}

describe('who gets Claude Code', () => {
  const on = cfg({ claudeCodeUrl: 'http://bridge:8788', claudeCodeSecret: SECRET, claudeCodeUserId: 'owner' })
  it('the person who signed it in, and nobody else on the server', () => {
    expect(providerFor(on, 'owner')?.id).toBe('claude-code')
    // another account, an admin included, keeps the server's provider
    expect(providerFor(on, 'someone-else')?.id).toBe('ollama')
    expect(providerFor(cfg({ ...on, provider: 'none' }), 'someone-else')).toBeNull()
  })
  it('the other accounts the owner ticked as their own, and only while there is an owner', () => {
    const two = cfg({ ...on, claudeCodeUserIds: ['second'] })
    expect(providerFor(two, 'second')?.id).toBe('claude-code')
    expect(providerFor(two, 'someone-else')?.id).toBe('ollama')
    expect(providerFor(cfg({ ...two, claudeCodeUserId: '' }), 'second')?.id).toBe('ollama')
    // a stored setting from before the list existed
    expect(providerFor({ ...on, claudeCodeUserIds: undefined } as unknown as AiConfig, 'owner')?.id).toBe('claude-code')
  })
  it('nobody while it has no owner, no address or no secret', () => {
    expect(providerFor(cfg({ ...on, claudeCodeUserId: '' }), '')?.id).toBe('ollama')
    expect(providerFor(cfg({ ...on, claudeCodeUrl: '' }), 'owner')?.id).toBe('ollama')
    expect(providerFor(cfg({ ...on, claudeCodeSecret: '' }), 'owner')?.id).toBe('ollama')
  })
})

describe('the bridge', () => {
  const p = () => claudeCode(cfg({ claudeCodeUrl: url, claudeCodeSecret: SECRET, claudeCodeUserId: 'owner' }))

  it('asks Claude Code with reading only, in a folder that holds just the photo, and returns its answer', async () => {
    delete process.env.FAKE_CLAUDE
    const out = parseAnalysis(await p().analyze(Buffer.from('not really a jpeg').toString('base64'), AbortSignal.timeout(20000)))
    expect(out.foods[0].name).toBe('margherita pizza')
    // longer than the app allows: trimmed, not rejected
    expect(out.foods[0].portionDescription!.length).toBeLessThanOrEqual(160)
  })

  it('refuses a wrong secret, and the app calls that a wrong secret', async () => {
    const wrong = claudeCode(cfg({ claudeCodeUrl: url, claudeCodeSecret: 'x'.repeat(30), claudeCodeUserId: 'owner' }))
    expect(await wrong.diagnose!(AbortSignal.timeout(5000))).toBe('auth')
    expect(await kindOf(wrong.analyze('QUJD', AbortSignal.timeout(5000)))).toBe('auth')
    expect((await fetch(url + '/health')).status).toBe(401)
  })

  it('says so when it is reachable, and when nothing is there', async () => {
    expect(await p().diagnose!(AbortSignal.timeout(5000))).toBeNull()
    const gone = claudeCode(cfg({ claudeCodeUrl: 'http://127.0.0.1:9', claudeCodeSecret: SECRET, claudeCodeUserId: 'owner' }))
    expect(await gone.diagnose!(AbortSignal.timeout(5000))).toBe('unavailable')
    expect(await kindOf(gone.analyze('QUJD', AbortSignal.timeout(5000)))).toBe('unavailable')
  })

  it('a Claude Code that is signed out or over its plan limit becomes the matching error', async () => {
    process.env.FAKE_CLAUDE = 'loggedout'
    expect(await kindOf(p().analyze('QUJD', AbortSignal.timeout(20000)))).toBe('auth')
    process.env.FAKE_CLAUDE = 'limit'
    expect(await kindOf(p().analyze('QUJD', AbortSignal.timeout(20000)))).toBe('rate_limit')
    delete process.env.FAKE_CLAUDE
  })

  it('reads what Claude Code prints', () => {
    expect(readResult({ missing: true, out: '', err: '' }).error).toBe('unavailable')
    expect(readResult({ timedOut: true, out: '', err: '' }).error).toBe('timeout')
    expect(readResult({ out: 'not json', err: '' }).error).toBe('bad_response')
    expect(readResult({ out: JSON.stringify({ is_error: false, subtype: 'success', result: '' }), err: '' }).error).toBe('bad_response')
    expect(readResult({ out: JSON.stringify({ is_error: true, subtype: 'error', api_error_status: 529 }), err: '' }).error).toBe('overloaded')
  })
})
