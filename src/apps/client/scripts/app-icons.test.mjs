/* The app icon: every file scripts/app-icons.mjs owns is there, the size each platform wants, and
 * drawn the way the script draws it today; and Android launches the app with it. */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BG, DENSITIES, FG, ICON, ROOT, brandBox, brandGlyph, draw, files, iconSvg, pngInfo, scene } from './app-icons.mjs'
import { BRAND_BOX, BRAND_GLYPH } from '../lib/brand-glyph.ts'

const read = rel => readFileSync(join(ROOT, rel), 'utf8')
const RES = '../android/app/src/main/res'

describe('generated icon files', () => {
  it('are all committed', () => {
    const missing = files().map(([rel]) => rel).filter(rel => !existsSync(join(ROOT, rel)))
    expect(missing).toEqual([])
  })

  it('have the sizes each platform wants', () => {
    for (const v of [ICON]) {
      const id = 'ic_launcher'
      for (const [dpi, f] of Object.entries(DENSITIES)) {
        const png = name => pngInfo(readFileSync(join(ROOT, `${RES}/mipmap-${dpi}/${name}.png`)))
        expect(png(id)).toMatchObject({ width: Math.round(48 * f), alpha: false })
        expect(png(`${id}_round`)).toMatchObject({ width: Math.round(48 * f), alpha: true })
        expect(png(`${id}_foreground`)).toMatchObject({ width: Math.round(108 * f) })
      }
      expect(read(`${RES}/mipmap-anydpi-v26/${id}.xml`)).toContain(`@mipmap/${id}_foreground`)
      expect(read(`${RES}/values/app_icons.xml`)).toContain(`<color name="ic_launcher_${v.id}_background">${v.bg}</color>`)
    }
  })

  it('match a fresh draw (the small ones; --check compares them all)', () => {
    expect(readFileSync(join(ROOT, `${RES}/mipmap-mdpi/ic_launcher_round.png`)).equals(draw(ICON, 48, { round: true }))).toBe(true)
    expect(readFileSync(join(ROOT, `${RES}/mipmap-mdpi/ic_launcher.png`)).equals(draw(ICON, 48))).toBe(true)
  })
})

describe('the ForkLift icon', () => {
  const shapes = scene(iconSvg())
  const at = (x, y) => shapes.find(s => s.hit(x, y)).color(x, y).map(Math.round)
  const yellow = [255, 210, 77], charcoal = [18, 18, 18]

  it('is a fork and a knife over a barbell, yellow on charcoal, in two colours only', () => {
    expect(at(130, 256)).toEqual(yellow)    // the bar
    expect(at(101, 200)).toEqual(yellow)    // a big plate, on the inside
    expect(at(66, 200)).toEqual(charcoal)   // the small one outside it is shorter
    expect(at(66, 225)).toEqual(yellow)
    expect(at(256, 256)).toEqual(yellow)    // the fork, on top where they cross
    expect(at(10, 10)).toEqual(charcoal)
    const colours = new Set([...iconSvg().matchAll(/(?:fill|stroke)="(#[0-9a-f]{6})"/gi)].map(m => m[1].toLowerCase()))
    expect([...colours].sort()).toEqual([BG, FG].sort())
  })

  it('keeps everything inside the safe zone Android promises', () => {
    let lit = 0
    for (let y = 0; y < 512; y += 2) for (let x = 0; x < 512; x += 2) {
      const d = Math.hypot(x - 256, y - 256)
      if (d >= 234 && at(x, y)[1] > 120) lit++
    }
    expect(lit).toBe(0)
  })

  it('is the in-app logo too', () => {
    expect(BRAND_GLYPH).toEqual(brandGlyph())
    expect(BRAND_BOX).toEqual(brandBox())
    expect(BRAND_GLYPH.some(s => s.cut)).toBe(true)
  })

  it('is what the boot screen puts together', () => {
    const boot = read('index.html').match(/<div id="boot"[\s\S]*?<\/svg>/)[0]
    const geo = svg => [...svg.matchAll(/<(?:rect|line|polyline|polygon)\b[^>]*>/g)].map(m => m[0].replace(/ (?:class|fill|stroke)="[^"]*"/g, ''))
    expect(geo(boot)).toEqual(geo(iconSvg()).slice(1))   // all but the background square
  })

  it('has the themed silhouette', () => {
    expect(read(`${RES}/mipmap-anydpi-v26/ic_launcher.xml`)).toContain('@drawable/ic_launcher_monochrome')
    for (const [dpi, f] of Object.entries(DENSITIES)) {
      expect(pngInfo(readFileSync(join(ROOT, `${RES}/drawable-${dpi}/ic_launcher_monochrome.png`)))).toMatchObject({ width: Math.round(108 * f), alpha: true })
    }
  })
})

describe('node scripts/app-icons.mjs --check', () => {
  // Every committed icon against a fresh draw, the 1024s too (about 20 s, so it runs once, here).
  it('finds nothing out of date', () => {
    const out = execFileSync(process.execPath, [join(ROOT, 'scripts/app-icons.mjs'), '--check'], { encoding: 'utf8' })
    expect(out).toContain('app icons up to date')
  }, 120_000)
})

describe('Android launcher', () => {
  const manifest = read('../android/app/src/main/AndroidManifest.xml')
  const main = manifest.match(/<activity\b[\s\S]*?android:name="\.MainActivity"[\s\S]*?<\/activity>/)[0]

  it('is MainActivity itself, with the one icon, and no aliases to switch between', () => {
    expect(main).toMatch(/android\.intent\.action\.MAIN/)
    expect(main).toMatch(/android\.intent\.category\.LAUNCHER/)
    expect(main).not.toMatch(/android:enabled="false"/)
    // Health Connect's two aliases stay (android-permissions.test.js): none may be a launcher entry.
    for (const alias of manifest.match(/<activity-alias\b[\s\S]*?<\/activity-alias>/g) || []) {
      expect(alias).not.toMatch(/android\.intent\.category\.LAUNCHER/)
      expect(alias).not.toMatch(/android:icon=/)
    }
    expect(manifest).toContain('android:icon="@mipmap/ic_launcher"')
    expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"')
  })
})
