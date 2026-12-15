#!/usr/bin/env node
// No colour of its own outside the theme (#242): the app's stylesheets, components and helpers
// take a role from src/packages/theme (var(--label-2) in CSS, colour('acc') in TypeScript), so a
// new palette is one file away. This fails on a hex colour or an rgb()/hsl() call in the client's
// CSS, TypeScript and HTML, outside the generated theme.css and the tests.
//
// Old Safari's stand-in for a color-mix() (test/color-mix-fallback.test.js) may stay a plain colour:
// a declaration right before the same property's color-mix() in the same rule.
//
// A colour that must not follow the theme (a data colour: a resistance band is red, a Nutri-Score
// grade has its official colour; a QR code is black on white) says so with `colour-ok` and why,
// in a comment on its line or the line above.
//
//   pnpm lint:colours [files]
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCOPE = 'src/apps/client'
const SKIP = [/\.test\.[jt]sx?$/, /\/test\//, /\.d\.ts$/, /^src\/apps\/client\/theme\.css$/, /\/(instr|exercise-desc|public|resources)\//]
const COLOUR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?)\(/g

/** Comments blanked out (kept as spaces, so line numbers hold). */
export function code(src, css) {
  const blank = m => m.replace(/[^\n]/g, ' ')
  return css ? src.replace(/\/\*[\s\S]*?\*\//g, blank) : src.replace(/\/\*[\s\S]*?\*\/|(?<![:'"`\\])\/\/[^\n]*/g, blank)
}

/** Whether the declaration at `at` is a plain stand-in right before the same property's color-mix(). */
function beforeMix(line, at) {
  const start = Math.max(line.lastIndexOf('{', at), line.lastIndexOf(';', at)) + 1
  const decl = line.slice(start, at)
  const prop = /^\s*([\w-]+)\s*:/.exec(decl)?.[1]
  const end = line.indexOf(';', at)
  return !!prop && end > 0 && new RegExp(`^\\s*${prop}\\s*:\\s*color-mix\\(`).test(line.slice(end + 1))
}

/** The colours a file names, as [line, text]. */
export function colours(path, src) {
  const css = path.endsWith('.css')
  const lines = src.split('\n')
  const out = []
  code(src, css)
    .split('\n')
    .forEach((line, i) => {
      for (const m of line.matchAll(COLOUR)) {
        // In script a hex colour is a string: '#fff'. An issue number in a string ('#242') is text.
        if (!css && m[0].startsWith('#') && !/['"`(:,\s]/.test(line[m.index - 1] ?? '')) continue
        if (!css && /^#\d+$/.test(m[0]) && /\s/.test(line[m.index - 1] ?? '') && !/^#\d+\s*[;}]/.test(line.slice(m.index))) continue
        if (/colour-ok/.test(lines[i]) || /colour-ok/.test(lines[i - 1] ?? '')) continue
        if (css && beforeMix(line, m.index)) continue
        out.push([i + 1, m[0]])
      }
    })
  return out
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const files = (args.length ? args : execFileSync('git', ['ls-files', SCOPE], { cwd: root, encoding: 'utf8' }).split('\n'))
    .filter(f => /\.(css|tsx?|html)$/.test(f) && !SKIP.some(r => r.test(f)))
  let n = 0
  for (const f of files) {
    for (const [line, c] of colours(f, readFileSync(join(root, f), 'utf8'))) {
      console.error(`${f}:${line}  ${c}  a colour of its own: use a role from src/packages/theme, or mark a data colour colour-ok`)
      n++
    }
  }
  if (n) {
    console.error(`\n${n} colour${n === 1 ? '' : 's'} outside the theme (src/packages/theme/README.md).`)
    process.exit(1)
  }
}
