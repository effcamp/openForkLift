// Numbers in a right-to-left page (lib/bidi.ts): every set, weight and volume the app writes is
// its own isolated run in Arabic and Persian, and exactly what it was in every other language.
import { afterEach, describe, expect, it } from 'vitest'
import { _setLangState } from './i18n-core.ts'
import ar from '../locales/ar.js'
import fa from '../locales/fa.js'
import { LRI, FSI, PDI, isoRun, ltrRun, isoDir, balanceIso, stripBidi, rtlLang } from './bidi.ts'
import { setLabel, setsRepsOf, exLine } from './history.js'
import { fmtVol, fmtWeight } from './format.js'

const lri = s => LRI + s + PDI
const press = { id: '0025', target: { mode: 'reps', reps: 10, weight: 25 } }

afterEach(() => _setLangState('en', null, null, null))

describe('left to right: nothing changes', () => {
  it('keeps every string as it was', () => {
    expect(rtlLang()).toBe(false)
    expect(setLabel('0025', { w: 22.5, r: 12, done: true }, press.target)).toBe('22.5×12')
    expect(fmtVol(8055, 'kg')).toBe('8,055 kg')
    expect(fmtWeight(78.6, 'kg')).toBe('78.6 kg')
    expect(setsRepsOf({ sets: 3, reps: 10 })).toBe('3 × 10')
    expect(exLine({ sets: 3, reps: 10, weight: 60 }, 'kg')).toBe('3 × 10 · 60 kg')
    expect(isoRun('25 kg × 10')).toBe('25 kg × 10')
    expect(ltrRun('25×10')).toBe('25×10')
  })
})

describe.each([['ar', ar], ['fa', fa]])('right to left (%s)', (lang, pack) => {
  it('isolates a set, a weight and a volume as one left-to-right run', () => {
    _setLangState(lang, pack, null, null)
    expect(rtlLang()).toBe(true)
    // "22.5×12" read "12×22.5" in History's detail
    expect(stripBidi(setLabel('0025', { w: 22.5, r: 12, done: true }, press.target))).toBe('22.5×12')
    const label = setLabel('0025', { w: 22.5, r: 12, done: true }, press.target)
    expect(label.startsWith(LRI)).toBe(true)
    expect(label.endsWith(PDI)).toBe(true)
    // the effort stays inside the run: "65×10 (RIR 3)", never "(RIR 3) 10×65"
    const rir = setLabel('0025', { w: 65, r: 10, rir: 3, done: true }, press.target)
    expect(rir.startsWith(LRI)).toBe(true)
    expect(rir.indexOf('RIR') < rir.lastIndexOf(PDI)).toBe(true)
    expect(fmtVol(8055, 'kg')).toBe(lri('8,055 kg'))
    expect(fmtWeight(78.6, 'kg')).toBe(lri('78.6 kg'))
    expect(stripBidi(setsRepsOf({ sets: 3, reps: 10 }))).toBe('3 × 10')
    expect(setsRepsOf({ sets: 3, reps: 10 })).toBe(lri('3 × 10'))
  })

  it('keeps a set with words of the page in its own direction, its numbers still in order', () => {
    _setLangState(lang, pack, null, null)
    const side = r => ({ w: 15, r, done: true })
    const label = setLabel('0025', { w: 15, r: 15, done: true, sides: { L: side(8), R: side(7) } }, { mode: 'reps', side: true, reps: 16, weight: 15 })
    // first-strong around it, and each weight×reps its own left-to-right run
    expect(label.startsWith(FSI)).toBe(true)
    expect(label).toContain(lri('15×8'))
    expect(label).toContain(lri('15×7'))
    expect(stripBidi(label)).toBe(`${pack.L} 15×8 · ${pack.R} 15×7`)
    expect(isoDir(label)).toBe('auto')
    expect(isoDir('60×8')).toBe('ltr')
  })
})

describe('isolates', () => {
  it('closes an isolate left open, so it does not swallow what follows', () => {
    const cut = `${LRI}25 kg × 1`
    expect(balanceIso(cut)).toBe(cut + PDI)
    expect(isoRun(cut, true)).toBe(LRI + cut + PDI + PDI)
    expect(balanceIso(lri('25 kg × 10'))).toBe(lri('25 kg × 10'))
  })
})
