import { describe, expect, it } from 'vitest'
import { photoCost, yearlyPhotoCost } from '@/lib/aiCost'

describe('what a year of meal photos costs', () => {
  it('knows the models the settings page offers', () => {
    for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-4o-mini', 'gemini-2.0-flash', 'openai/gpt-4o-mini']) expect(photoCost(m), m).toBeGreaterThan(0)
  })
  it('four photos a day: Opus about 35 dollars, Sonnet about 20, Haiku under one', () => {
    expect(yearlyPhotoCost('claude-opus-5-5')).toEqual({ usd: 35, underOne: false })
    expect(yearlyPhotoCost('claude-sonnet-5-5')).toEqual({ usd: 18, underOne: false })
    expect(yearlyPhotoCost('claude-haiku-5-5')).toEqual({ usd: 1, underOne: true })
    expect(yearlyPhotoCost('gpt-4o-mini')).toEqual({ usd: 6, underOne: false })
    expect(yearlyPhotoCost('gemini-2.0-flash')).toEqual({ usd: 1, underOne: true })
  })
  it('says nothing about a model it has no price for', () => {
    expect(yearlyPhotoCost('some-local-model')).toBeNull()
    expect(yearlyPhotoCost('')).toBeNull()
  })
})
