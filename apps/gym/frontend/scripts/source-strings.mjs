#!/usr/bin/env node
// Lists the app's text: every string a source file passes to t() or tn() as a literal, sorted, with
// the files that use it. English is the only language, so this is the whole catalogue.
//
//   node scripts/source-strings.mjs            # the strings
//   node scripts/source-strings.mjs --files    # with the files under each
//
// Strings handed to t() in a variable (t(label)) are not found.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const LITERAL = String.raw`(['"])((?:\\.|(?!\2)[^\\])*)\2`
// t('…') and tn('…', '…') / tnf(…), preceded by something other than a name, so format( misses.
const CALL = new RegExp(String.raw`(^|[^\w$.])tn?f?\(\s*` + LITERAL + String.raw`(?:\s*,\s*(['"])((?:\\.|(?!\4)[^\\])*)\4)?`, 'g')

const used = new Map()
for (const rel of readdirSync(src, { recursive: true })) {
  if (!/\.(js|jsx|ts|tsx)$/.test(rel) || /\.(test|d)\.\w+$/.test(rel)) continue
  for (const m of readFileSync(join(src, rel), 'utf8').matchAll(CALL)) {
    // The second literal is the plural of tn(); after t('…') it is an argument.
    const plural = /tnf?\($/.test(m[0].slice(0, m[0].search(/['"]/)).trimEnd())
    for (const raw of plural ? [m[3], m[5]] : [m[3]]) {
      const text = raw?.replace(/\\(['"\\])/g, '$1')
      if (text) used.set(text, (used.get(text) ?? new Set()).add(relative('', rel)))
    }
  }
}
for (const text of [...used.keys()].sort((a, b) => a.localeCompare(b))) {
  console.log(text)
  if (process.argv.includes('--files')) for (const f of [...used.get(text)].sort((a, b) => a.localeCompare(b))) console.log('    ' + f)
}
