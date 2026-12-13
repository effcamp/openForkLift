// The AI provider as the admin set it in the app (app_config 'ai'), falling back to the
// environment. The API key never leaves the server: reads say only whether one is set.
import { asc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { appConfig, users } from '@/db/schema'
import { claudeCode, envAiConfig, visionProvider, type AiConfig, type AiErrorKind } from './providers'

// only the stored row is cached; the environment is read fresh, so a config change applies at once
let cache: { at: number; db: Db; saved: Partial<AiConfig> | undefined } | null = null

export async function loadAiConfig(db: Db): Promise<{ cfg: AiConfig; fromApp: boolean }> {
  if (!cache || cache.db !== db || Date.now() - cache.at > 30_000) {
    const [row] = await db.select().from(appConfig).where(eq(appConfig.key, 'ai'))
    cache = { at: Date.now(), db, saved: row?.value as Partial<AiConfig> | undefined }
  }
  const env = envAiConfig()
  const saved = cache.saved
  return saved?.provider ? { cfg: { ...env, ...saved } as AiConfig, fromApp: true } : { cfg: env, fromApp: false }
}

export const aiConfigSchema = z.object({
  provider: z.enum(['none', 'ollama', 'openai-compatible', 'anthropic']),
  ollamaBaseUrl: z.string().trim().max(300).default(''),
  ollamaModel: z.string().trim().max(120).default(''),
  baseUrl: z.string().trim().max(300).default(''),
  /** empty keeps the stored key; send `clearKey` to remove it */
  apiKey: z.string().trim().max(400).default(''),
  clearKey: z.boolean().default(false),
  model: z.string().trim().max(120).default(''),
  /** empty keeps the stored key; `clearAnthropicKey` removes it */
  anthropicApiKey: z.string().trim().max(400).default(''),
  clearAnthropicKey: z.boolean().default(false),
  anthropicModel: z.string().trim().max(120).default(''),
  /** Claude Code on this server, for the admin's own photos: on or off, the bridge's address, and
   * its secret (empty keeps the stored one) */
  claudeCode: z.boolean().optional(),
  claudeCodeUrl: z.string().trim().max(300).default(''),
  claudeCodeSecret: z.string().trim().max(200).default(''),
  /** the admin's other accounts on this server that use it too; left out keeps the stored list */
  claudeCodeUserIds: z.array(z.string().uuid()).max(100).optional(),
  thirdParty: z.boolean().default(true),
})

export async function saveAiConfig(db: Db, input: z.infer<typeof aiConfigSchema>, adminId?: string) {
  const { cfg } = await loadAiConfig(db)
  const { clearKey, clearAnthropicKey, claudeCode: bridge, claudeCodeUserIds: picked, ...rest } = input
  const owner = adminId ?? cfg.claudeCodeUserId
  // the list is the owner's list of their own accounts: it does not pass to another admin, and
  // only accounts that exist on this server go in
  let also = owner === cfg.claudeCodeUserId ? (cfg.claudeCodeUserIds ?? []) : []
  if (bridge && picked) {
    const wanted = [...new Set(picked)].filter((id) => id !== owner)
    also = wanted.length ? (await db.select({ id: users.id }).from(users).where(inArray(users.id, wanted))).map((u) => u.id) : []
  }
  // undefined leaves the bridge as it is (an older page that does not know about it)
  const cc =
    bridge === undefined
      ? { claudeCodeUrl: cfg.claudeCodeUrl, claudeCodeSecret: cfg.claudeCodeSecret, claudeCodeUserId: cfg.claudeCodeUserId, claudeCodeUserIds: cfg.claudeCodeUserIds ?? [] }
      : bridge
        ? // it belongs to the admin who switches it on: their Claude plan, their photos, nobody else's
          { claudeCodeUrl: rest.claudeCodeUrl || cfg.claudeCodeUrl, claudeCodeSecret: rest.claudeCodeSecret || ((rest.claudeCodeUrl || cfg.claudeCodeUrl) === cfg.claudeCodeUrl ? cfg.claudeCodeSecret : ''), claudeCodeUserId: owner, claudeCodeUserIds: also }
        : { claudeCodeUrl: cfg.claudeCodeUrl, claudeCodeSecret: cfg.claudeCodeSecret, claudeCodeUserId: '', claudeCodeUserIds: [] }
  // a stored key is only kept for the same address: it never goes to a host it was not made for
  const keep = !clearKey && (rest.baseUrl || cfg.baseUrl) === cfg.baseUrl
  const value: AiConfig = {
    ...cfg,
    ...rest,
    apiKey: rest.apiKey || (keep ? cfg.apiKey : ''),
    anthropicApiKey: rest.anthropicApiKey || (clearAnthropicKey ? '' : cfg.anthropicApiKey),
    anthropicModel: rest.anthropicModel || cfg.anthropicModel,
    // Anthropic is always someone else's computer
    thirdParty: rest.provider === 'anthropic' ? true : rest.thirdParty,
    ...cc,
  }
  await db.insert(appConfig).values({ key: 'ai', value }).onConflictDoUpdate({ target: appConfig.key, set: { value, updatedAt: new Date() } })
  cache = null
  return publicAiConfig(db, adminId)
}

/** Back to the server's environment settings. */
export async function resetAiConfig(db: Db, adminId?: string) {
  await db.delete(appConfig).where(eq(appConfig.key, 'ai'))
  cache = null
  return publicAiConfig(db, adminId)
}

/** Is the Claude Code bridge there and does it take the secret? */
export async function testClaudeCode(db: Db): Promise<{ ok: boolean; code?: AiErrorKind }> {
  const { cfg } = await loadAiConfig(db)
  if (!cfg.claudeCodeUrl || !cfg.claudeCodeSecret) return { ok: false, code: 'unavailable' }
  const code = await claudeCode(cfg).diagnose!(AbortSignal.timeout(15_000))
  return code ? { ok: false, code } : { ok: true }
}

export async function publicAiConfig(db: Db, viewerId?: string) {
  const { cfg, fromApp } = await loadAiConfig(db)
  const { apiKey, anthropicApiKey, claudeCodeSecret, claudeCodeUserId, claudeCodeUserIds, ...rest } = cfg
  const mine = !!claudeCodeUserId && claudeCodeUserId === viewerId
  // only the admin whose Claude plan it is sees and picks the accounts
  const on = new Set(claudeCodeUserIds ?? [])
  const accounts = mine
    ? (await db.select({ id: users.id, name: users.displayName, email: users.email }).from(users).orderBy(asc(users.displayName), asc(users.email)))
        .filter((u) => u.id !== viewerId)
        .map((u) => ({ ...u, on: on.has(u.id) }))
    : []
  return {
    ...rest,
    claudeCode: !!(cfg.claudeCodeUrl && claudeCodeSecret && claudeCodeUserId),
    claudeCodeMine: mine,
    claudeCodeAccounts: accounts,
    hasClaudeCodeSecret: !!claudeCodeSecret,
    hasKey: !!apiKey,
    keyHint: apiKey ? '…' + apiKey.slice(-4) : null,
    hasAnthropicKey: !!anthropicApiKey,
    anthropicKeyHint: anthropicApiKey ? '…' + anthropicApiKey.slice(-4) : null,
    fromApp,
  }
}

/** Can the configured provider be reached with the configured model? */
export async function testAiConfig(db: Db): Promise<{ ok: boolean; message?: string; code?: AiErrorKind }> {
  const { cfg } = await loadAiConfig(db)
  const p = visionProvider(cfg)
  if (!p) return { ok: false, message: 'No provider chosen' }
  if (p.diagnose) {
    // a provider that can say what is wrong: the page turns the code into a sentence
    const code = await p.diagnose(AbortSignal.timeout(10_000))
    return code ? { ok: false, code } : { ok: true }
  }
  const ok = await p.ping(AbortSignal.timeout(6000))
  return ok ? { ok } : { ok, message: cfg.provider === 'ollama' ? `Ollama did not answer at ${cfg.ollamaBaseUrl}, or the model ${cfg.ollamaModel} is not pulled` : 'The provider did not accept the address or key' }
}

/**
 * The models an Ollama server has pulled, and whether each can look at images, so the admin
 * picks one from a list instead of typing a name that is not there.
 */
export async function ollamaModels(baseUrl: string): Promise<{ ok: boolean; models: { name: string; size: number; vision: boolean | null }[] }> {
  let u: URL
  try {
    u = new URL(baseUrl)
  } catch {
    return { ok: false, models: [] }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, models: [] }
  const base = u.toString().replace(/\/$/, '')
  try {
    const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(4000), redirect: 'error' })
    if (!res.ok) return { ok: false, models: [] }
    const data = (await res.json()) as { models?: { name: string; size?: number }[] }
    const list = (data.models ?? []).slice(0, 30)
    const models = await Promise.all(
      list.map(async (m) => {
        try {
          const r = await fetch(`${base}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: m.name }), signal: AbortSignal.timeout(3000), redirect: 'error' })
          const caps = ((await r.json()) as { capabilities?: string[] }).capabilities
          return { name: m.name, size: m.size ?? 0, vision: Array.isArray(caps) ? caps.includes('vision') : null }
        } catch {
          return { name: m.name, size: m.size ?? 0, vision: null }
        }
      }),
    )
    return { ok: true, models }
  } catch {
    return { ok: false, models: [] }
  }
}
