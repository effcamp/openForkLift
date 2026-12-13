// Renders the iPhone app icon and launch screen from the logo (the kiwi; assets/icon.svg is written
// by assets/logo/build.mjs in the repository root, change the drawing there).
// Run once after changing the logo: node scripts/build-app-icons.mjs (sharp comes from the server's
// own dependencies, so run `npm ci` in the repository root first).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const mobile = join(here, '..')
const sharp = createRequire(join(mobile, '..', 'package.json'))('sharp')
const svg = readFileSync(join(mobile, 'assets', 'icon.svg'), 'utf8')
const assets = join(mobile, 'ios', 'App', 'App', 'Assets.xcassets')
const shell = join(mobile, 'shell')

// The App Store icon: 1024 px, full bleed, no transparency (iOS rounds the corners).
const iconDir = join(assets, 'AppIcon.appiconset')
mkdirSync(iconDir, { recursive: true })
await sharp(Buffer.from(svg), { density: 144 }).resize(1024, 1024).flatten({ background: '#0c0e12' }).removeAlpha().png().toFile(join(iconDir, 'AppIcon-512@2x.png'))
writeFileSync(join(iconDir, 'Contents.json'), JSON.stringify({
  images: [{ idiom: 'universal', size: '1024x1024', filename: 'AppIcon-512@2x.png', platform: 'ios' }],
  info: { author: 'xcode', version: 1 },
}, null, 2) + '\n')

// The launch screen: the kiwi alone, centred on the icon's own dark background.
const BG = '#0c0e12'
const mark = svg.replace(/<rect width="1024" height="1024" fill="#0c0e12"\/>/, '')
const markPng = await sharp(Buffer.from(mark), { density: 144 }).resize(560, 560).png().toBuffer()
const splashDir = join(assets, 'Splash.imageset')
mkdirSync(splashDir, { recursive: true })
const splash = await sharp({ create: { width: 2732, height: 2732, channels: 3, background: BG } })
  .composite([{ input: markPng, gravity: 'center' }]).png().toBuffer()
for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) writeFileSync(join(splashDir, f), splash)

// The shell's own picture of the logo (mobile/shell/logo.png), for the server picker.
await sharp(Buffer.from(svg), { density: 144 }).resize(240, 240).png().toFile(join(shell, 'logo.png'))
console.log('app icon, launch screen and shell logo written')
