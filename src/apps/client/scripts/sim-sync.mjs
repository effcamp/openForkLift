#!/usr/bin/env node
/* Plays the sync simulator (docs/design/SYNC_SIMULATOR.md) at length, in a few test processes side by side:

     pnpm sim:sync                          the runs 1 to 3000
     pnpm sim:sync --runs 500 --from 3001   others
     pnpm sim:sync --jobs 2                 on a busy machine
     pnpm sim:sync --beside                 the same runs beside a third device, written from the rules (simulator/newer.js)
     pnpm sim:sync --backups                the same runs with imports, resets and sign-ins in them (simulator/backups.js)
     pnpm sim:sync --known                  tells of the known failures as well, the shortest of each
     pnpm sim:sync --run '{"seed":…}'       one run again, with all that was sent and answered

   It ends with an error when there is a failure that store/simulator/known-failures.js does not have, or many more
   of a known one than it says. */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { KNOWN, OFTEN_OF } from '../store/simulator/known-failures.js'

const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: String(OFTEN_OF) },
    from: { type: 'string', default: '1' },
    jobs: { type: 'string', default: String(Math.max(1, Math.min(6, availableParallelism() >> 2))) },
    beside: { type: 'boolean', default: false },
    backups: { type: 'boolean', default: false },
    known: { type: 'boolean', default: false },
    run: { type: 'string' },
  },
})
const PART = 100 // runs in one process: it keeps every start of the app in memory
const out = mkdtempSync(join(tmpdir(), 'sim-sync-'))

function vitest(name, env) {
  const file = join(out, name)
  return new Promise(resolve => {
    const child = spawn('pnpm', ['exec', 'vitest', 'run', 'store/sync-simulator.test.jsx'], {
      cwd: join(import.meta.dirname, '..'),
      env: { ...process.env, ...env, VITE_SIM_OUT: file },
    })
    let said = ''
    for (const s of [child.stdout, child.stderr]) s.on('data', d => { said += d })
    child.on('close', code => resolve({ code, said, text: existsSync(file) ? readFileSync(file, 'utf8') : '' }))
  })
}

async function playAgain() {
  const { code, said, text } = await vitest('run', { VITE_SIM_RUN: values.run })
  console.log(text || said)
  return code
}

async function playMany() {
  const [runs, from, jobs] = ['runs', 'from', 'jobs'].map(name => {
    const n = Number(values[name])
    if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} takes a whole number from 1, not "${values[name]}"`)
    return n
  })
  const parts = []
  for (let at = from; at < from + runs; at += PART) parts.push({ from: at, runs: Math.min(PART, from + runs - at) })
  const results = []
  let broken = 0
  const worker = async () => {
    for (let part = parts.shift(); part; part = parts.shift()) {
      const { code, said, text } = await vitest(String(part.from), { VITE_SIM_FROM: part.from, VITE_SIM_RUNS: part.runs, ...(values.known && { VITE_SIM_KNOWN: 1 }), ...(values.beside && { VITE_SIM_BESIDE: 1 }), ...(values.backups && { VITE_SIM_BACKUPS: 1 }) })
      const got = text.split('\n').filter(Boolean).map(line => JSON.parse(line))
      results.push(...got)
      const news = got.filter(r => !r.well && r.cause === null)
      if (news.length >= 3) console.log(`The runs from ${part.from} have ${news.length} new failures, and were left at ${got.at(-1).seed}.\n`)
      else if (code || got.length !== part.runs) {
        broken++
        console.log(`The runs from ${part.from} did not get to their end:\n${said}`)
      }
      for (const r of news) console.log(r.text + '\n')
      if (process.stdout.isTTY) console.log(`${results.length} of ${runs} runs`)
    }
  }
  await Promise.all(Array.from({ length: jobs }, worker))

  const fresh = results.filter(r => !r.well && r.cause === null).length
  console.log(`${results.length} runs from ${from}: ${results.filter(r => r.well).length} well, ${fresh} with a new failure.`)
  // A net with holes in it finds nothing either: how much of what was looked at had one right end.
  const sum = of => results.reduce((n, r) => n + of(r.judged), 0)
  const [open, order] = [(100 * sum(j => j.open)) / sum(j => j.records), (100 * sum(j => Number(j.order))) / results.length]
  console.log(`More than one end was right for ${open.toFixed(1)}% of the records; the order of a list was sure in ${order.toFixed(0)}% of the runs. The unit was switched ${sum(j => j.switches)} times.`)
  let more = 0
  KNOWN.forEach((known, i) => {
    const these = results.filter(r => r.cause === i)
    const n = these.length
    const before = (((values.beside ? known.beside : values.backups ? known.backups : known.often) ?? 0) * runs) / OFTEN_OF
    const tooMany = n > 2 * before + 5
    if (tooMany) more++
    console.log(`${String(n).padStart(5)}  ${known.cause} (${known.issue}; before: ${Math.round(before)}${n ? '; as: ' + [...new Set(these.flatMap(r => r.kinds))].join(', ') : ''})${tooMany ? '  MORE OFTEN THAN BEFORE' : ''}${n ? `\n       in the runs ${these.map(r => r.seed).sort((a, b) => a - b).slice(0, 8).join(', ')}${n > 8 ? ', ...' : ''}` : ''}`)
    const [shortest] = these.filter(r => r.text).sort((a, b) => a.text.length - b.text.length)
    if (shortest) console.log(shortest.text + '\n')
  })
  return fresh || more || broken ? 1 : 0
}

try {
  process.exitCode = await (values.run ? playAgain() : playMany())
} finally {
  rmSync(out, { recursive: true, force: true })
}
