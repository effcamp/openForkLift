#!/usr/bin/env node
// Copies exercise stills and animations next to a built app, as exercise-media/still and /clip.
//
// The repository has no exercise media: upstream's are licensed from Gym visual for openGym only.
// Without APP_MEDIA_DIR this does nothing and the app shows a plain tile for every exercise. With
// it, the folder must hold still/*.webp and clip/*.mp4 (or clip/*.webp with VITE_CLIP_EXT=webp),
// from a copy you are licensed to use. It is never inside this repository.
//
//   node scripts/catalogue/stage-media.mjs frontend/dist                    no media: skips
//   APP_MEDIA_DIR=/private/media node scripts/catalogue/stage-media.mjs frontend/dist
//   VITE_CLIP_EXT=webp APP_MEDIA_DIR=/private/media-webp ...               animated WebP clips
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.resolve(process.argv[2] || 'frontend/dist')
const appDir = process.env.APP_MEDIA_DIR
const clipExt = process.env.VITE_CLIP_EXT === 'webp' ? '.webp' : '.mp4'

if (!appDir) {
  console.log('media: none (APP_MEDIA_DIR is not set), the app shows a plain tile per exercise')
  process.exit(0)
}

// A folder holds one kind of clip: asking it for the other copied nothing, and an app without a
// single animation passed every check after (#962). Checked before anything is copied.
const clipFrom = path.join(appDir, 'clip')
if (!fs.existsSync(clipFrom) || !fs.readdirSync(clipFrom).some(f => f.endsWith(clipExt))) {
  const other = clipExt === '.mp4' ? ': a folder of WebP clips needs VITE_CLIP_EXT=webp' : ''
  console.error(`no ${clipExt} animations in ${clipFrom}${other}`)
  process.exit(1)
}

const copyDir = (from, to, ext) => {
  fs.mkdirSync(to, { recursive: true })
  let n = 0
  for (const f of fs.readdirSync(from)) {
    if (!f.endsWith(ext)) continue
    fs.copyFileSync(path.join(from, f), path.join(to, f))
    n++
  }
  return n
}
const dest = path.join(out, 'exercise-media')
const stills = copyDir(path.join(appDir, 'still'), path.join(dest, 'still'), '.webp')
const clips = copyDir(clipFrom, path.join(dest, 'clip'), clipExt)
const notice = path.join(appDir, 'NOTICE.md')
if (fs.existsSync(notice)) fs.copyFileSync(notice, path.join(dest, 'NOTICE.md'))
console.log(`media: ${stills} stills, ${clips} animations -> ${path.relative(ROOT, out) || out}`)
