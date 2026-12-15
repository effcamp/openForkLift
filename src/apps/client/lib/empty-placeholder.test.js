// Owner's call (1.3.10): an empty value reads as an en dash, "–", never the em dash "—", which
// the app's copy no longer uses anywhere. Stats tiles, the Coach's tiles, the admin counts and a
// per-side set label's untouched side ("R –") all show one; a new one written as '—' fails here.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLIENT, CORE, sourceFiles } from '../scripts/source-files.mjs'

const files = [CLIENT, CORE].flatMap(dir => sourceFiles(/\.[jt]sx?$/, dir)
  .filter(f => !f.startsWith('instr/') && !f.endsWith('.d.ts')).map(f => join(dir, f)))

describe('empty-value placeholders', () => {
  it('are an en dash in every source file', () => {
    const offenders = files.flatMap(p => readFileSync(p, 'utf8').split('\n')
      .map((line, i) => (/(['"`])—\1/.test(line) ? `${p}:${i + 1}` : null)).filter(Boolean))
    expect(offenders).toEqual([])
  })
})
