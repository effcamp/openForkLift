import { describe, expect, it } from 'vitest'
import { calledBy, hasRest, nameKey, tidyNames } from '../food-names.ts'

const how = (names: string[], q: string, line?: string) => {
  const c = calledBy(names, q, line)
  return c && [c.name, c.said ? 'said' : 'like', ...c.rest]
}

describe('a food by a name of one’s own', () => {
  it('capitals, accents, punctuation and plurals tell nothing apart', () => {
    expect(nameKey('  Crème   BRÛLÉE! ')).toBe('creme brulee')
    expect(nameKey('Mom’s œufs, Smørrebrød')).toBe('moms oeufs smorrebrod')
    expect(how(['Chickpeas'], 'CHICKPEA')).toEqual(['Chickpeas', 'said'])
    expect(how(['cherry'], 'cherries')).toEqual(['cherry', 'said'])
    expect(how(['cookies'], 'cookie')).toEqual(['cookies', 'said'])
    expect(['cooki', 'cherri'].map(q => how(['cookies', 'cherries'], q)?.[1])).toEqual(['like', 'like'])
    expect(how(['pâte'], 'pate')).toEqual(['pâte', 'said'])
    expect(how(['Нут'], 'нут')).toEqual(['Нут', 'said'])
    expect(how(['ひよこ豆'], 'ひよこ豆')).toEqual(['ひよこ豆', 'said'])
  })

  it('says a whole name, or only begins one', () => {
    expect(how(['chickpeas'], 'chick')).toEqual(['chickpeas', 'like'])
    expect(how(['eggnog'], 'egg')).toEqual(['eggnog', 'like'])
    expect(how(['chicken soup'], 'chicken')).toEqual(['chicken soup', 'like'])
    expect(how(['chickpeas'], 'peas')).toBeNull()
    expect(how(['mac and cheese'], 'mac cheese')).toEqual(['mac and cheese', 'said'])
    expect(how(['chickpeas'], '')).toBeNull()
  })

  it('leaves the other words to the food', () => {
    const c = calledBy(['chickpeas'], 'big chickpeas')
    expect(c).toMatchObject({ said: true, rest: ['big'] })
    expect([c && hasRest(c, 'Pois chiches, BIG bag'), c && hasRest(c, 'Pois chiches')]).toEqual([true, false])
  })

  it('goes by the name that says most, and by words an amount’s line lost', () => {
    expect(how(['rice', 'basmati rice'], 'basmati rice')).toEqual(['basmati rice', 'said'])
    expect(how(['fresh salsa'], 'salsa', '30 g fresh salsa')).toEqual(['fresh salsa', 'said'])
    expect(how(['small banana'], 'banana')).toEqual(['small banana', 'like'])
  })

  it('keeps a name once', () => {
    expect(tidyNames([' Chick  peas', 'chick PEAS', '!!', 'Garbanzos'])).toEqual(['Chick peas', 'Garbanzos'])
  })
})
