// A rough yearly price for photo analysis with a paid provider, so nobody is surprised by a bill.
// List prices in US dollars per million tokens, as published in November 2026; providers change
// them, so the app always says "about" and names the month.

export const PHOTOS_PER_DAY = 4
export const PRICES_AS_OF = '2026-11'

interface Price {
  /** matches the model id */
  match: RegExp
  input: number
  output: number
  /** tokens one 1280 px photo counts as with this model family */
  imageTokens: number
}

// the prompt and the answer format, and what a model writes back for a plate of food
const PROMPT_TOKENS = 800
const ANSWER_TOKENS = 600

const PRICES: Price[] = [
  { match: /^claude-opus-5-5/, input: 4, output: 20, imageTokens: 2500 },
  { match: /^claude-sonnet-5(-5)?$/, input: 2, output: 10, imageTokens: 2500 },
  { match: /^claude-haiku-5-5/, input: 0.1, output: 0.5, imageTokens: 2500 },
  // OpenAI counts a photo for its small model as many more tokens than for the large one
  { match: /(^|\/)gpt-4o-mini/, input: 0.15, output: 0.6, imageTokens: 25500 },
  { match: /(^|\/)gpt-4o$/, input: 2.5, output: 10, imageTokens: 765 },
  { match: /(^|\/)gemini-2\.0-flash$/, input: 0.1, output: 0.4, imageTokens: 1032 },
  { match: /(^|\/)gemini-2\.5-flash$/, input: 0.3, output: 2.5, imageTokens: 1032 },
]

/** US dollars for one photo, or null for a model whose price the app does not know. */
export function photoCost(model: string): number | null {
  const p = PRICES.find((x) => x.match.test(model.trim().toLowerCase()))
  if (!p) return null
  return ((p.imageTokens + PROMPT_TOKENS) * p.input + ANSWER_TOKENS * p.output) / 1e6
}

/**
 * US dollars for a year of `perDay` photos, rounded to a number that does not pretend to be
 * exact: under a dollar stays "under 1", small sums to the dollar, larger ones to five.
 */
export function yearlyPhotoCost(model: string, perDay = PHOTOS_PER_DAY): { usd: number; underOne: boolean } | null {
  const one = photoCost(model)
  if (one === null) return null
  const year = one * perDay * 365
  if (year < 1) return { usd: 1, underOne: true }
  return { usd: year < 20 ? Math.round(year) : Math.round(year / 5) * 5, underOne: false }
}

/**
 * The plates of the accuracy test behind the sentence in Settings (bench/accuracy.json, measured
 * 2026-11-17 with scripts/bench/accuracy.ts): over Claude Opus, Sonnet and Haiku, 17 to 24 of 60
 * weighed meals came out within 20 % of the true calories and 33 to 39 within 40 %. The models
 * did not differ beyond chance, so the app says one thing for all of them. Change the words in
 * the language files (ai.accuracy) when a new run says something else.
 */
export const ACCURACY_PLATES = 60
