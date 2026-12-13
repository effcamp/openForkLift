// The openNutrition logo: a kiwi cut in half that looks up and to the right. Lime skin as a crescent,
// the cut face in the ground colour, twelve seeds and a core. Same colours as openGym.
// Writes every logo file from this one drawing: node assets/logo/build.mjs (after `npm ci`).
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const sharp = createRequire(join(root, 'package.json'))('sharp')

export const COLORS = { ground: '#0c0e12', lime: '#a3e635', limeOnLight: '#65a30d', mono: '#f2f2f7' }

const n1 = (v) => Number(v.toFixed(1))
const seed = (x, y, s) => `<path transform="translate(${n1(x)} ${n1(y)}) rotate(${n1((Math.atan2(-x, y) * 180) / Math.PI)}) scale(${s})" d="M0-36C15-12 21 6 21 15a21 21 0 1 1-42 0C-21 6-15-12 0-36Z"/>`
const SEEDS = Array.from({ length: 12 }, (_, i) => { const t = (i / 12) * Math.PI * 2; return seed(158 * Math.cos(t), 222 * Math.sin(t), 1.15) }).join('')
// drawn around 0,0 with the cut face looking right, then turned -42 degrees
const FACE = '<ellipse cx="72" rx="275" ry="341"/>'
const INNER = `<g transform="translate(72 0)"><ellipse rx="60" ry="130"/>${SEEDS}</g>`

/** The mark alone, transparent where the ground shows through. `id` keeps masks apart on one page. */
export function mark(color, { scale = 1, id = 'k' } = {}) {
  return `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800"><rect x="-400" y="-400" width="800" height="800" fill="#fff"/><g fill="#000">${FACE}</g></mask></defs><g transform="translate(512 512) scale(${scale}) rotate(-42)" fill="${color}"><circle r="345" mask="url(#${id})"/>${INNER}</g>`
}
const svg = (inner, w = 1024, h = 1024) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="openNutrition">${inner}</svg>\n`
const tile = (bg, color, scale = 1) => svg(`<rect width="1024" height="1024" fill="${bg}"/>${mark(color, { scale })}`)
const wordmark = (bg, open, accent) => svg(`${bg ? `<rect width="3000" height="1024" fill="${bg}"/>` : ''}<g transform="translate(40 112) scale(0.78)">${mark(accent)}</g><text x="900" y="610" font-family="-apple-system,'SF Pro Display','Inter','Helvetica Neue',Arial,sans-serif" font-size="300" font-weight="800" letter-spacing="-9" fill="${open}">open<tspan fill="${accent}">Nutrition</tspan></text>`, 3000, 1024)

const files = {
  'opennutrition-mark.svg': svg(mark(COLORS.lime)),
  'opennutrition-mark-light.svg': svg(mark(COLORS.limeOnLight)),
  'opennutrition-mark-mono.svg': svg(mark(COLORS.mono)),
  'opennutrition-mark-black.svg': svg(mark('#000000')),
  'opennutrition-icon-dark.svg': tile(COLORS.ground, COLORS.lime),
  'opennutrition-icon-light.svg': tile('#ffffff', COLORS.limeOnLight),
  'opennutrition-icon-mono.svg': tile(COLORS.ground, COLORS.mono),
  'opennutrition-icon-maskable.svg': tile(COLORS.ground, COLORS.lime, 0.78),
  'opennutrition-wordmark-dark.svg': wordmark(COLORS.ground, COLORS.mono, COLORS.lime),
  'opennutrition-wordmark-light.svg': wordmark('#ffffff', '#0c0e12', COLORS.limeOnLight),
  'opennutrition-wordmark.svg': wordmark(null, COLORS.mono, COLORS.lime),
}
const png = (name, size, to) => sharp(Buffer.from(files[name]), { density: 96 }).resize(size.w ?? size, size.h ?? size).png({ compressionLevel: 9 }).toFile(to)

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [name, body] of Object.entries(files)) writeFileSync(join(here, name), body)
  for (const s of [1024, 512, 192, 180, 96, 48, 32]) await png('opennutrition-icon-dark.svg', s, join(here, `opennutrition-icon-${s}.png`))
  await png('opennutrition-icon-light.svg', 1024, join(here, 'opennutrition-icon-light-1024.png'))
  await png('opennutrition-icon-mono.svg', 1024, join(here, 'opennutrition-icon-mono-1024.png'))
  await png('opennutrition-wordmark-dark.svg', { w: 1500, h: 512 }, join(here, 'opennutrition-wordmark-dark.png'))
  await png('opennutrition-wordmark-light.svg', { w: 1500, h: 512 }, join(here, 'opennutrition-wordmark-light.png'))
  // the web app
  const pub = join(root, 'public', 'icons')
  await png('opennutrition-icon-dark.svg', 192, join(pub, 'icon-192.png'))
  await png('opennutrition-icon-dark.svg', 512, join(pub, 'icon-512.png'))
  await png('opennutrition-icon-maskable.svg', 512, join(pub, 'maskable-512.png'))
  await png('opennutrition-icon-dark.svg', 180, join(pub, 'apple-touch-icon.png'))
  await png('opennutrition-icon-dark.svg', 32, join(pub, 'favicon-32.png'))
  // the website
  const web = join(root, 'website', 'img')
  mkdirSync(web, { recursive: true })
  await png('opennutrition-icon-dark.svg', 512, join(web, 'icon-512.png'))
  await png('opennutrition-icon-dark.svg', 180, join(web, 'apple-touch-icon.png'))
  await png('opennutrition-icon-dark.svg', 32, join(web, 'favicon-32.png'))
  // the iPhone shell draws its icon and launch screen from this file (mobile/scripts/build-app-icons.mjs)
  writeFileSync(join(root, 'mobile', 'assets', 'icon.svg'), files['opennutrition-icon-dark.svg'])
  console.log('logo files written')
}
