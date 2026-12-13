// The 14 allergens EU and Swiss labels must declare, as Open Food Facts tags them (en:milk, ...).
export const ALLERGENS = ['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soybeans', 'milk', 'nuts', 'celery', 'mustard', 'sesame-seeds', 'sulphur-dioxide-and-sulphites', 'lupin', 'molluscs'] as const
export type Allergen = (typeof ALLERGENS)[number]

/** Open Food Facts tags ("en:milk", "fr:lait" stays unknown) to the allergens above, once each. */
export function allergensFromTags(tags: unknown): Allergen[] {
  if (!Array.isArray(tags)) return []
  const out = new Set<Allergen>()
  for (const t of tags) {
    const id = typeof t === 'string' && t.startsWith('en:') ? t.slice(3) : ''
    if ((ALLERGENS as readonly string[]).includes(id)) out.add(id as Allergen)
  }
  return [...out]
}
