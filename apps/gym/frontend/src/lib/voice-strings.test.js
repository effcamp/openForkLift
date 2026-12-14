import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The launcher's long-press shortcuts (res/xml/shortcuts.xml) and their labels in every language
// (res/values-*/voice_strings.xml, committed; written once by the iOS app's script before the
// iPhone app was removed).
const root = join(import.meta.dirname, '..', '..')
const ANDROID = ['shortcut_start', 'shortcut_weigh', 'shortcut_stats']

describe('the Android shortcuts', () => {
  const res = join(root, 'android/app/src/main/res')
  const shortcuts = readFileSync(join(res, 'xml/shortcuts.xml'), 'utf8')
  const manifest = readFileSync(join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8')

  it('names only labels it has', () => {
    const used = [...shortcuts.matchAll(/@string\/(\w+)/g)].map(m => m[1])
    expect(used.length).toBeGreaterThan(0)
    for (const name of used) expect(ANDROID, name).toContain(name)
  })

  it('has every label in every language folder that has the file', () => {
    const dirs = readdirSync(res).filter(d => d.startsWith('values') && existsSync(join(res, d, 'voice_strings.xml')))
    expect(dirs.length).toBeGreaterThan(10)
    for (const d of dirs) {
      const xml = readFileSync(join(res, d, 'voice_strings.xml'), 'utf8')
      for (const name of ANDROID) expect(xml, `${d} ${name}`).toMatch(new RegExp(`<string name="${name}">[^<]+</string>`))
    }
  })

  it('opens links the app follows', async () => {
    const { parseWidgetLink } = await import('./widget-links.js')
    const links = [...shortcuts.matchAll(/android:data="([^"]+)"/g)].map(m => m[1])
    expect(links).toHaveLength(3)
    for (const url of links) expect(parseWidgetLink(url), url).not.toBeNull()
    expect(parseWidgetLink('forklift://weigh-in?w=78.2')).toMatchObject({ w: 78.2 })
  }, 30000)

  it('is on every launcher icon (a new alias needs it too)', () => {
    const aliases = [...manifest.matchAll(/<activity-alias[\s\S]*?<\/activity-alias>/g)].map(m => m[0]).filter(a => a.includes('category.LAUNCHER'))
    expect(aliases.length).toBeGreaterThan(1)
    for (const a of aliases) expect(a, /android:name="([^"]+)"/.exec(a)[1]).toContain('android:resource="@xml/shortcuts"')
  })
})
