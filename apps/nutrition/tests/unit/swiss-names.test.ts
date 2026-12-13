import { describe, expect, it } from 'vitest'
import { swissNames } from '@/modules/sources/swiss'
import { foodName } from '@/lib/client/foodName'

describe('Swiss database names in other languages', () => {
  it('reads the language from the header and keeps id, name and synonyms', () => {
    const fr = swissNames(['ID', 'ID V 4.0', 'ID SwissFIR', 'Nom', 'Synonymes', 'Catégorie'], [[621, 3599, 1001168, 'Abricot, au sirop', 'abricots; apricot', 'Fruits'], [null, null, null, null, null, null]])!
    expect(fr).toEqual({ lang: 'fr', items: [{ id: '621', name: 'Abricot, au sirop', synonyms: ['abricots', 'apricot'] }] })
    expect(swissNames(['ID', 'Nome', 'Sinonimi'], [[414, "Acciuga sott'olio", null]])!.lang).toBe('it')
    expect(swissNames(['ID', 'Name', 'Synonyms'], [[1, 'Agar Agar', null]])!.lang).toBe('en')
    expect(swissNames(['ID', 'Name', 'Synonyme'], [[1, 'Agar Agar', null]])!.lang).toBe('de')
    expect(swissNames(['Foo'], [])).toBeNull()
  })
  it('shows the name in the person\'s language when there is one', () => {
    const f = { name: 'Pouletbrust, roh', source: 'swiss', names: { fr: 'Poulet, blanc, cru', it: 'Petto di pollo, crudo' } }
    expect(foodName(f, 'fr')).toBe('Poulet, blanc, cru')
    expect(foodName(f, 'es')).toBe('Pouletbrust, roh')
    expect(foodName({ name: 'Butter, NFS', source: 'usda' }, 'fr')).toBe('Butter')
  })
})
