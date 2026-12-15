// Search keys for Chinese names: Han used to count as punctuation, so every Chinese name folded to
// an empty key and no Chinese search could match anything.
import { describe, expect, it } from 'vitest'
import { dedupeKey, searchKey } from '@/modules/foods/text'

describe('search keys with Han', () => {
  it('keeps Chinese names instead of folding them away', () => {
    expect(searchKey('鸡胸肉')).toBe('鸡胸肉')
    expect(searchKey('番茄 炒蛋')).toBe('番茄 炒蛋')
    // CJK extension B+ is Han too; the old BMP-only range dropped it.
    expect(searchKey('𠮷野家')).toBe('𠮷野家')
    expect(searchKey('鸡𠮷')).toBe('鸡𠮷')
    // punctuation still separates, and the other folds still apply
    expect(searchKey('鸡胸肉，去皮')).toBe('鸡胸肉 去皮')
    expect(searchKey('Müsli')).toBe('musli')
    expect(searchKey('Đậu phụ')).toBe('dau phu')
  })

  it('tells two Chinese names apart, where every Chinese name used to share one empty key', () => {
    expect(dedupeKey('番茄', null)).toBe('番茄')
    expect(dedupeKey('番茄', null)).not.toBe(dedupeKey('鸡蛋', null))
  })

  it('keeps Traditional names next to Latin ones', () => {
    expect(searchKey('雞胸肉（生）', 'Brand')).toBe('雞胸肉 生 brand')
    expect(searchKey('Häagen-Dazs 香草冰淇淋')).toBe('haagen dazs 香草冰淇淋')
  })
})
