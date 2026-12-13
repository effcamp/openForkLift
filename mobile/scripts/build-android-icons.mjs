// Renders the Android launcher icons, the splash mark and the notification icon from the logo
// (assets/icon.svg, the same source as the iPhone icon; change the drawing in assets/logo/build.mjs
// in the repository root).
// Run once after changing the logo: node scripts/build-android-icons.mjs (sharp comes from the
// server's own dependencies, so run `npm ci` in the repository root first).
//
// What Android wants:
//   mipmap-<density>/ic_launcher_foreground.png   adaptive icon, 108 dp canvas, the kiwi alone
//   mipmap-<density>/ic_launcher_monochrome.png   the same shape in one colour (themed icons, Android 13+)
//   mipmap-<density>/ic_launcher.png, _round.png  the whole icon for Android 7 (no adaptive icons)
//   drawable-xxhdpi/splash_icon.png               the mark on the launch screen (288 dp canvas)
//   drawable-<density>/ic_stat_on.png             the white mark for the status bar (24 dp)
// A launcher may crop an adaptive icon to a circle of 66 dp in the middle of the 108 dp canvas, so
// the kiwi (a circle, 690 of the drawing's 1024 units) is drawn 58 dp wide: inside it with room to spare.
import { readFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const mobile = join(here, '..')
const sharp = createRequire(join(mobile, '..', 'package.json'))('sharp')
const res = join(mobile, 'android', 'app', 'src', 'main', 'res')
const svg = readFileSync(join(mobile, 'assets', 'icon.svg'), 'utf8')

const BG = '#0c0e12'
const GROUND = '<rect width="1024" height="1024" fill="#0c0e12"/>'
if (!svg.includes(GROUND) || !svg.includes('fill="#a3e635"')) throw new Error('assets/icon.svg changed its ground or its lime: update this script')
const mark = svg.replace(GROUND, '')
const white = mark.replace('fill="#a3e635"', 'fill="#ffffff"')
/** The kiwi's width as a share of the drawing (its circle has r = 345 of 1024). */
const MARK_SHARE = 690 / 1024

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

/** The drawing on a transparent square of `canvas` px, the kiwi `markPx` wide, centred. */
async function centred(drawing, canvas, markPx) {
  const side = Math.round(markPx / MARK_SHARE)
  const png = await sharp(Buffer.from(drawing), { density: 300 }).resize(side, side).png().toBuffer()
  const base = sharp({ create: { width: canvas, height: canvas, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  if (side <= canvas) return base.composite([{ input: png, gravity: 'center' }]).png().toBuffer()
  // the drawing's empty border may hang over the canvas: cut it to the canvas first
  const off = Math.round((side - canvas) / 2)
  return sharp(png).extract({ left: off, top: off, width: canvas, height: canvas }).png().toBuffer()
}

/** The whole icon (ground and kiwi) cut to a shape, for launchers without adaptive icons. */
async function legacy(px, shape) {
  const full = await sharp(Buffer.from(svg), { density: 300 }).resize(px, px).png().toBuffer()
  const cut = shape === 'round'
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}"><circle cx="${px / 2}" cy="${px / 2}" r="${px / 2}"/></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}"><rect width="${px}" height="${px}" rx="${px * 0.22}"/></svg>`
  return sharp(full).composite([{ input: Buffer.from(cut), blend: 'dest-in' }]).png().toBuffer()
}

for (const [name, scale] of Object.entries(DENSITIES)) {
  const mip = join(res, `mipmap-${name}`)
  const draw = join(res, `drawable-${name}`)
  mkdirSync(mip, { recursive: true })
  mkdirSync(draw, { recursive: true })
  const canvas = Math.round(108 * scale)
  const markPx = Math.round(58 * scale)
  await sharp(await centred(mark, canvas, markPx)).toFile(join(mip, 'ic_launcher_foreground.png'))
  await sharp(await centred(white, canvas, markPx)).toFile(join(mip, 'ic_launcher_monochrome.png'))
  const px = Math.round(48 * scale)
  await sharp(await legacy(px, 'square')).toFile(join(mip, 'ic_launcher.png'))
  await sharp(await legacy(px, 'round')).toFile(join(mip, 'ic_launcher_round.png'))
  // status bar: Android only uses the alpha of a small icon, 24 dp with a little air around the mark
  await sharp(await centred(white, Math.round(24 * scale), Math.round(21 * scale))).toFile(join(draw, 'ic_stat_on.png'))
}

// The launch screen (res/values/styles.xml, windowSplashScreenAnimatedIcon): a 288 dp canvas of which
// Android shows a circle of 192 dp, the kiwi 150 dp wide in it, on the ground colour set in the theme.
const splashDir = join(res, 'drawable-xxhdpi')
mkdirSync(splashDir, { recursive: true })
await sharp(await centred(mark, 288 * 3, 150 * 3)).toFile(join(splashDir, 'splash_icon.png'))

console.log(`Android launcher icons, splash mark and notification icon written (ground ${BG})`)
