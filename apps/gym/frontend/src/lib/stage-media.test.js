// #962: the App Store app showed every animation as a still. A folder of WebP animations staged
// without VITE_CLIP_EXT=webp copied no clip at all, and the check counted the stills (WebP too) as
// animations, so the build went out. That stops here. The repository has no exercise media, so
// with no APP_MEDIA_DIR the staging step is skipped and the build goes on.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../../../scripts/catalogue/stage-media.mjs', import.meta.url))
const run = (env, out) => {
  const e = { ...process.env, ...env }
  for (const k of Object.keys(env)) if (env[k] === undefined) delete e[k]
  return spawnSync(process.execPath, [script, out], { env: e, encoding: 'utf8' })
}

describe('staging the app\'s exercise media', () => {
  it('without APP_MEDIA_DIR it copies nothing and succeeds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'og-stage-'))
    try {
      const r = run({ APP_MEDIA_DIR: undefined, VITE_CLIP_EXT: undefined }, join(dir, 'out'))
      expect(r.status).toBe(0)
      expect(r.stdout).toMatch(/media: none/)
      expect(existsSync(join(dir, 'out', 'exercise-media'))).toBe(false)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('a folder of WebP clips asked for MP4 stops before copying anything (#962)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'og-stage-'))
    try {
      mkdirSync(join(dir, 'clip')); mkdirSync(join(dir, 'still'))
      writeFileSync(join(dir, 'clip', '0001.webp'), 'x')
      const r = run({ APP_MEDIA_DIR: dir, VITE_CLIP_EXT: undefined }, join(dir, 'out'))
      expect(r.status).toBe(1)
      expect(r.stderr).toMatch(/VITE_CLIP_EXT=webp/)
      expect(existsSync(join(dir, 'out'))).toBe(false)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('copies stills and clips from APP_MEDIA_DIR', () => {
    const dir = mkdtempSync(join(tmpdir(), 'og-stage-'))
    try {
      mkdirSync(join(dir, 'clip')); mkdirSync(join(dir, 'still'))
      writeFileSync(join(dir, 'clip', '0001.mp4'), 'x')
      writeFileSync(join(dir, 'still', '0001.webp'), 'x')
      const r = run({ APP_MEDIA_DIR: dir, VITE_CLIP_EXT: undefined }, join(dir, 'out'))
      expect(r.status).toBe(0)
      expect(existsSync(join(dir, 'out', 'exercise-media', 'clip', '0001.mp4'))).toBe(true)
      expect(existsSync(join(dir, 'out', 'exercise-media', 'still', '0001.webp'))).toBe(true)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
