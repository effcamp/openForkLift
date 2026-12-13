import { describe, expect, it } from 'vitest'
import { translator } from '@/i18n'
import en from '@/i18n/en'
import { CAT_KEY, catLabel } from '@/lib/client/categories'

describe('food categories', () => {
  it('has a translation for every USDA group it knows', () => {
    for (const k of Object.values(CAT_KEY)) expect(Object.keys(en), k).toContain(`foods.cat.${k}`)
  })
  it('shows them in the reader language and leaves unknown ones alone', () => {
    expect(catLabel(translator('fr'), 'Fruits and Fruit Juices')).toBe('Fruits et jus de fruits')
    expect(catLabel(translator('de'), 'Sweets')).toBe('Süsswaren')
    expect(catLabel(translator('en'), 'Vegetables and Vegetable Products')).toBe('Vegetables')
    expect(catLabel(translator('it'), 'Brot und Backwaren')).toBe('Brot und Backwaren')
  })
})
