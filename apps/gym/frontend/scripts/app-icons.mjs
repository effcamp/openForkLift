#!/usr/bin/env node
/* Every ForkLift icon, drawn from one picture: resources/icon.svg, the forklift pressing a barbell
 * in lime (#a3e635) on the app's near-black (#0c0e12). The alternate home-screen icons (Settings →
 * Look & Home → App icon, src/lib/app-icon-variants.js) are the same picture with those two colours
 * swapped for theirs; one with `art` (Halloween) is a hand-made SVG instead.
 *
 * The renderer below knows the little SVG the pictures may use (rect, circle, line, polyline,
 * polygon, one radial gradient) and draws it itself, 4x4 samples per pixel, then writes the PNGs
 * with node:zlib: no sharp or resvg to install, and the same bytes on every machine, which the test
 * checks. Written:
 *   resources/icons/<id>.svg                                  the source of each recoloured icon
 *   public/app-icons/<id>.png                                 112 px preview for the settings row
 *   public/icon-512.png, icon-maskable-512.png, icon-192.png  the PWA manifest's icons
 *   public/icon-180.png, favicon-32.png                       apple-touch icon and favicon
 *   public/badge-96.png                                       the notification badge (white on clear)
 *   src/lib/brand-glyph.ts                                    the picture as data, for BrandLogo.jsx
 *   android/app/src/main/res/mipmap-<dpi>/ic_launcher{,_<id>}{,_round,_foreground}.png
 *   android/app/src/main/res/mipmap-anydpi-v26/ic_launcher{,_<id>}{,_round}.xml
 *   android/app/src/main/res/values/app_icons.xml             the adaptive icons' background colours
 *   android/app/src/main/res/drawable-<dpi>/ic_launcher_monochrome.png  the glyph alone, for
 *                                                             Android 13's themed icons (#311)
 *   android/app/src/main/res/drawable{,-port,-land}{,-night}{,-<dpi>}/splash.png
 *                                                             the launch screen before Android 12
 *   ../../nutrition/public/icons/*                            the nutrition app's web icons
 *
 * Usage: node scripts/app-icons.mjs            write everything
 *        node scripts/app-icons.mjs --check    exit 1 when a committed file differs from a fresh draw */
import { deflateSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_ICON_VARIANTS } from '../src/lib/app-icon-variants.js'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RES = 'android/app/src/main/res'
const NUTRITION = '../../nutrition/public/icons'

// Launcher icon in px per density (48 dp), and the adaptive layer (108 dp) beside it.
export const DENSITIES = { ldpi: 0.75, mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
export const PREVIEW = 112
/** The two colours of resources/icon.svg, which every variant swaps for its own. */
export const BG = '#0c0e12', FG = '#a3e635'

export const iconSvg = () => readFileSync(join(ROOT, 'resources/icon.svg'), 'utf8')

/** The picture in a variant's colours. */
export const recolor = (svg, bg, fg) => svg.replaceAll(BG, '@bg@').replaceAll(FG, fg).replaceAll('@bg@', bg)

const svgOf = v => v.art ? readFileSync(join(ROOT, v.art), 'utf8') : recolor(iconSvg(), v.bg, v.fg)

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))

/** One icon `size` px square: opaque, or cut to a circle with alpha at the edge (Android round). */
export function draw(v, size, { round = false } = {}) {
  return drawArt(svgOf(v), size, { round })
}

// --- the hand-made icons: a renderer for the little SVG they are allowed to use ---
// Painted back to front like SVG: each sample takes the colour of the topmost shape covering it.
// Strokes are capsules (round caps and joins), polygons fill even-odd, and a fill may be the one
// userSpaceOnUse radialGradient with two stops. Coordinates in the 512 viewBox.

const num = (a, k, d = 0) => (a[k] === undefined ? d : Number(a[k]))
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]))
const pts = s => s.trim().split(/[\s,]+/).map(Number).reduce((o, n, i) => (i % 2 ? o[o.length - 1].push(n) : o.push([n]), o), [])

/** The SVG as a list of shapes, each { hit(x, y), color(x, y), box }: what drawArt paints. */
export function scene(svg) {
  const grads = {}
  for (const m of svg.matchAll(/<radialGradient\b([^>]*)>([\s\S]*?)<\/radialGradient>/g)) {
    const a = attrs(m[1])
    const stops = [...m[2].matchAll(/<stop\b([^>]*)\/>/g)].map(s => attrs(s[1]))
    grads[a.id] = { cx: num(a, 'cx'), cy: num(a, 'cy'), r: num(a, 'r'), c0: rgb(stops[0]['stop-color']), c1: rgb(stops[stops.length - 1]['stop-color']) }
  }
  const paint = f => {
    const g = /^url\(#(.+)\)$/.exec(f)
    if (!g) { const c = rgb(f); return () => c }
    const { cx, cy, r, c0, c1 } = grads[g[1]]
    return (x, y) => {
      const t = Math.min(1, Math.hypot(x - cx, y - cy) / r)
      return [0, 1, 2].map(i => c0[i] + (c1[i] - c0[i]) * t)
    }
  }
  const body = svg.replace(/<defs>[\s\S]*?<\/defs>/g, '').replace(/<!--[\s\S]*?-->/g, '')
  const stack = [{}]
  const shapes = []
  for (const m of body.matchAll(/<(\/?)(\w+)\b([^>]*?)(\/?)>/g)) {
    const [, close, name, raw, self] = m
    if (name === 'svg') continue
    if (name === 'g') { close ? stack.pop() : stack.push({ ...stack[stack.length - 1], ...attrs(raw) }); continue }
    if (close) continue
    const a = { ...stack[stack.length - 1], ...attrs(raw) }
    if (!self) throw new Error(`app icon art: <${name}> must close itself`)
    if (name === 'rect') {
      const x = num(a, 'x'), y = num(a, 'y'), w = num(a, 'width'), h = num(a, 'height')
      shapes.push({ box: [x, y, x + w, y + h], hit: (px, py) => px >= x && px < x + w && py >= y && py < y + h, color: paint(a.fill) })
    } else if (name === 'circle') {
      const cx = num(a, 'cx'), cy = num(a, 'cy'), r = num(a, 'r')
      shapes.push({ box: [cx - r, cy - r, cx + r, cy + r], hit: (px, py) => (px - cx) ** 2 + (py - cy) ** 2 <= r * r, color: paint(a.fill) })
    } else if (name === 'line' || name === 'polyline') {
      const p = name === 'line' ? [[num(a, 'x1'), num(a, 'y1')], [num(a, 'x2'), num(a, 'y2')]] : pts(a.points)
      const hw = num(a, 'stroke-width', 1) / 2
      const segs = p.slice(1).map((q, i) => [p[i], q])
      const xs = p.map(q => q[0]), ys = p.map(q => q[1])
      shapes.push({
        box: [Math.min(...xs) - hw, Math.min(...ys) - hw, Math.max(...xs) + hw, Math.max(...ys) + hw],
        hit: (px, py) => segs.some(([[x1, y1], [x2, y2]]) => {
          const dx = x2 - x1, dy = y2 - y1
          const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)))
          return (px - x1 - t * dx) ** 2 + (py - y1 - t * dy) ** 2 <= hw * hw
        }),
        color: paint(a.stroke),
      })
    } else if (name === 'polygon') {
      const p = pts(a.points)
      const xs = p.map(q => q[0]), ys = p.map(q => q[1])
      shapes.push({
        box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
        hit: (px, py) => {
          let inside = false
          for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
            const [xi, yi] = p[i], [xj, yj] = p[j]
            if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
          }
          return inside
        },
        color: paint(a.fill),
      })
    } else throw new Error(`app icon art: no <${name}> in the renderer`)
  }
  return shapes.reverse()   // topmost first
}

/** A picture `size` px square, 4x4 samples per pixel: opaque (Android square and adaptive layer),
 *  or cut to a circle with alpha at the edge (Android round). */
export function drawArt(svg, size, { round = false } = {}) {
  return paint(svg, size, size, { round })
}

/**
 * The picture on a `w` x `h` canvas, 4x4 samples per pixel. Its 512 grid fills a `glyph` px square
 * in the middle (the whole canvas when square); past it the canvas takes the picture's backmost
 * colour. Cut to a circle (`round`) or a rounded square (`radius` px) with alpha at the edge, or as a
 * `mask`: white, its alpha the picture's red channel (draw it black on white for a silhouette).
 */
export function paint(svg, w, h, { glyph = Math.min(w, h), round = false, radius = 0, mask = false } = {}) {
  const shapes = scene(svg)
  const back = shapes[shapes.length - 1].color(0, 0)
  const k = 4, scale = 512 / glyph
  const ox = (w - glyph) / 2, oy = (h - glyph) / 2
  const ch = round || radius || mask ? 4 : 3
  const out = Buffer.alloc(w * h * ch)
  // Whether a canvas point survives the cut.
  const keep = (px, py) => {
    if (round) { const dx = px - w / 2, dy = py - h / 2; return dx * dx + dy * dy <= (w / 2) * (w / 2) }
    if (radius) {
      const dx = Math.max(radius - px, px - (w - radius), 0), dy = Math.max(radius - py, py - (h - radius), 0)
      return dx * dx + dy * dy <= radius * radius
    }
    return true
  }
  for (let y = 0; y < h; y++) {
    // Only the shapes this pixel row can touch.
    const y0 = (y - oy) * scale, y1 = (y + 1 - oy) * scale
    const row = y1 < 0 || y0 > 512 ? [] : shapes.filter(s => s.box[1] <= y1 && s.box[3] >= y0)
    for (let x = 0; x < w; x++) {
      const x0 = (x - ox) * scale, x1 = (x + 1 - ox) * scale
      const here = x1 < 0 || x0 > 512 ? [] : row.filter(s => s.box[0] <= x1 && s.box[2] >= x0)
      const sum = [0, 0, 0]
      let inside = 0
      for (let sy = 0; sy < k; sy++) for (let sx = 0; sx < k; sx++) {
        const cx = x + (sx + 0.5) / k, cy = y + (sy + 0.5) / k
        if (!keep(cx, cy)) continue
        inside++
        const px = (cx - ox) * scale, py = (cy - oy) * scale
        const s = here.length ? here.find(sh => sh.hit(px, py)) : null
        const c = s ? s.color(px, py) : back
        sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2]
      }
      const o = (y * w + x) * ch
      if (mask) {
        out[o] = out[o + 1] = out[o + 2] = 255
        out[o + 3] = Math.round(sum[0] / (k * k))
        continue
      }
      for (let c = 0; c < 3; c++) out[o + c] = inside ? Math.round(sum[c] / inside) : 0
      if (ch === 4) out[o + 3] = Math.round(255 * inside / (k * k))
    }
  }
  return png(w, h, out, ch)
}

// --- PNG, the bare minimum: IHDR, one IDAT, IEND; filter 0 on every row ---
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function png(w, h, pixels, ch) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8; ihdr[9] = ch === 4 ? 6 : 2   // 8 bit, RGBA or RGB
  const raw = Buffer.alloc(h * (w * ch + 1))
  for (let y = 0; y < h; y++) pixels.copy(raw, y * (w * ch + 1) + 1, y * w * ch, (y + 1) * w * ch)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

/** Width, height and whether the PNG has an alpha channel, read from its header. */
export function pngInfo(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), alpha: buf[25] === 6 || buf[25] === 4 }
}

// The variants' icons as SVG files, so each can be looked at: the picture in their colours.
const variantSvg = v => recolor(iconSvg(), v.bg, v.fg)
  .replace(/<!--[\s\S]*?-->\n?\s*/, `<!-- ForkLift app icon "${v.id}", written by scripts/app-icons.mjs: resources/icon.svg in its colours. -->\n  `)

// The same layers for every icon: the whole square icon as the foreground, inset to the 72 dp the
// launcher's mask shows, the colour behind it (only seen where a launcher moves the layers), and
// the glyph alone for themed icons.
const launcher = v => v.id === 'default' ? 'ic_launcher' : `ic_launcher_${v.id}`
const adaptive = v => `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by scripts/app-icons.mjs. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_${v.id}_background" />
    <foreground>
        <inset android:drawable="@mipmap/${launcher(v)}_foreground" android:inset="16.7%" />
    </foreground>
    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />
</adaptive-icon>
`

/** The picture as a white silhouette on clear: black where it is the background, white where lime. */
export const silhouette = () => recolor(iconSvg(), '#000000', '#ffffff')

// The launch screen Capacitor shows before Android 12 (12 and up show the launcher icon), per
// folder and size: the icon's picture, a quarter of the short side, on the background colour.
const SPLASH_PORT = { ldpi: [240, 320], mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] }
export const SPLASHES = [
  ['drawable', [320, 480]], ['drawable-night', [320, 240]],
  ...Object.entries(SPLASH_PORT).flatMap(([dpi, [w, h]]) => [
    [`drawable-port-${dpi}`, [w, h]], [`drawable-port-night-${dpi}`, [w, h]],
    [`drawable-land-${dpi}`, [h, w]], [`drawable-land-night-${dpi}`, [h, w]],
  ]),
]

/** resources/icon.svg as data for BrandLogo.jsx: its shapes without the background square, each
 *  marked `cut` when it is drawn in the background colour (BrandMark masks those out). */
export function brandGlyph(svg = iconSvg()) {
  const body = svg.replace(/<!--[\s\S]*?-->/g, '')
  const shapes = []
  for (const m of body.matchAll(/<(rect|circle|polygon|polyline|line)\b([^>]*?)\/>/g)) {
    const a = Object.fromEntries([...m[2].matchAll(/([\w:-]+)="([^"]*)"/g)].map(x => [x[1], x[2]]))
    if (m[1] === 'rect' && !a.x && !a.y && a.width === '512') continue   // the background square
    const paint = a.fill && a.fill !== 'none' ? a.fill : a.stroke
    const { fill, stroke, ...geo } = a
    shapes.push({ tag: m[1], cut: paint === BG, ...geo })
  }
  return shapes
}
/** The lime shapes' bounding box in the 512 grid, rounded out to whole units. */
export function brandBox() {
  const lime = scene(silhouette()).filter(sh => sh.color(0, 0)[0] === 255).map(sh => sh.box)
  const [x0, y0] = [Math.min(...lime.map(b => b[0])), Math.min(...lime.map(b => b[1]))].map(Math.floor)
  const [x1, y1] = [Math.max(...lime.map(b => b[2])), Math.max(...lime.map(b => b[3]))].map(Math.ceil)
  return [x0, y0, x1 - x0, y1 - y0]
}
const brandGlyphTs = () => `// Written by scripts/app-icons.mjs from resources/icon.svg: the app icon's picture without its
// background, in the icon's 512 grid. \`cut\` shapes are drawn in the background colour there, so
// BrandLogo.jsx masks them out of the lime ones.

export interface GlyphShape {
  tag: 'rect' | 'circle' | 'polygon' | 'polyline' | 'line'
  cut: boolean
  [attr: string]: string | boolean
}

/** The picture's box, [x, y, width, height]: the lime shapes without the icon's margin. */
export const BRAND_BOX: [number, number, number, number] = ${JSON.stringify(brandBox())}

export const BRAND_GLYPH: GlyphShape[] = [
${brandGlyph().map(sh => `  ${JSON.stringify(sh)},`).join('\n')}
]
`

/** Every file this script owns, as [path relative to frontend/, () => contents]: drawn on demand. */
export function files() {
  const out = []
  const colors = []
  const icon = iconSvg()
  for (const v of APP_ICON_VARIANTS) {
    out.push([`public/app-icons/${v.id}.png`, () => draw(v, PREVIEW)])
    if (!v.art && v.id !== 'default') out.push([`resources/icons/${v.id}.svg`, () => variantSvg(v)])
    for (const [dpi, f] of Object.entries(DENSITIES)) {
      out.push([`${RES}/mipmap-${dpi}/${launcher(v)}.png`, () => draw(v, Math.round(48 * f))])
      out.push([`${RES}/mipmap-${dpi}/${launcher(v)}_round.png`, () => draw(v, Math.round(48 * f), { round: true })])
      out.push([`${RES}/mipmap-${dpi}/${launcher(v)}_foreground.png`, () => draw(v, Math.round(108 * f))])
    }
    out.push([`${RES}/mipmap-anydpi-v26/${launcher(v)}.xml`, () => adaptive(v)])
    out.push([`${RES}/mipmap-anydpi-v26/${launcher(v)}_round.xml`, () => adaptive(v)])
    colors.push(`    <color name="ic_launcher_${v.id}_background">${v.bg}</color>`)
  }
  // Themed icons: the glyph's silhouette in the 108 dp layer, placed like the foregrounds above.
  for (const [dpi, f] of Object.entries(DENSITIES)) {
    const s = Math.round(108 * f)
    out.push([`${RES}/drawable-${dpi}/ic_launcher_monochrome.png`, () => paint(silhouette(), s, s, { glyph: Math.round(72 * f), mask: true })])
  }
  for (const [dir, [w, h]] of SPLASHES) out.push([`${RES}/${dir}/splash.png`, () => paint(icon, w, h, { glyph: Math.round(Math.min(w, h) / 4) })])
  out.push([`${RES}/values/app_icons.xml`, () => `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by scripts/app-icons.mjs: behind each launcher icon. -->
<resources>
${colors.join('\n')}
</resources>
`])
  // The web: the PWA manifest's icons (the maskable one smaller, inside the circle a mask keeps),
  // the apple-touch icon (iOS rounds it itself), the favicon and the notification badge.
  out.push(['public/icon-512.png', () => paint(icon, 512, 512)])
  out.push(['public/icon-192.png', () => paint(icon, 192, 192)])
  out.push(['public/icon-maskable-512.png', () => paint(icon, 512, 512, { glyph: 410 })])
  out.push(['public/icon-180.png', () => paint(icon, 180, 180)])
  out.push(['public/favicon-32.png', () => paint(icon, 32, 32, { radius: 7 })])
  out.push(['public/badge-96.png', () => paint(silhouette(), 96, 96, { mask: true })])
  out.push(['src/lib/brand-glyph.ts', brandGlyphTs])
  // The nutrition app's web icons: the same icon, rounded where a browser shows it as is.
  out.push([`${NUTRITION}/icon-192.png`, () => paint(icon, 192, 192, { radius: 43 })])
  out.push([`${NUTRITION}/icon-512.png`, () => paint(icon, 512, 512, { radius: 114 })])
  out.push([`${NUTRITION}/maskable-512.png`, () => paint(icon, 512, 512, { glyph: 410 })])
  out.push([`${NUTRITION}/apple-touch-icon.png`, () => paint(icon, 180, 180)])
  out.push([`${NUTRITION}/favicon-32.png`, () => paint(icon, 32, 32, { radius: 7 })])
  return out
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check')
  const bad = []
  for (const [rel, make] of files()) {
    const p = join(ROOT, rel)
    const body = make()
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body)
    if (check) {
      if (!existsSync(p) || !readFileSync(p).equals(buf)) bad.push(rel)
      continue
    }
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, buf)
  }
  if (bad.length) { console.error('app icons out of date (run node scripts/app-icons.mjs):\n  ' + bad.join('\n  ')); process.exit(1) }
  console.log(check ? 'app icons up to date' : 'app icons written')
}
