import { describe, expect, it } from 'vitest'
import { exerciseSearchUrl } from './web-search.ts'

describe('exerciseSearchUrl', () => {
  it('searches Google for the English name and its form', () => {
    expect(exerciseSearchUrl({ n: 'barbell curl' })).toBe('https://www.google.com/search?q=barbell%20curl%20exercise%20form')
  })

  it('encodes a name that would otherwise end or split the query', () => {
    const url = new URL(exerciseSearchUrl({ n: ' Clean & jerk #2  50% + Übung? ' }))
    expect(url.searchParams.get('q')).toBe('Clean & jerk #2 50% + Übung? exercise form')
    expect(url.hash).toBe('')
  })

  it('has nothing to search without a name', () => {
    expect(exerciseSearchUrl({ n: '  ' })).toBeNull()
    expect(exerciseSearchUrl(null)).toBeNull()
    expect(exerciseSearchUrl({ n: 'Unknown exercise', missing: true })).toBeNull()
  })
})
