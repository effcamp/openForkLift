// Whether the numbers of a nutrition label fit together: fat of which saturated, and no more fat, carbohydrate
// and protein than the food weighs. The app points at them in a photographed label (lib/label-parse.ts), the
// server in the food an assistant writes. Amounts in g, for the same amount of food.
type Label = Partial<Record<string, number>>

/** Lines that hold others: each with what is part of it. */
const PARTS = [
  ['fat', ['saturated_fat', 'trans_fat']],
  ['carbohydrate', ['fibre', 'sugars']]
] as const
export type LabelLine = (typeof PARTS)[number][0] | (typeof PARTS)[number][1][number]

/** The lines whose parts come to more than they do, each followed by those parts. A label rounds every line by itself, so a little over is fine. */
export function partsOver(v: Label): LabelLine[] {
  return PARTS.flatMap(([whole, parts]) => {
    const all = v[whole]
    const sum = parts.reduce((n, k) => n + (v[k] ?? 0), 0)
    return all !== undefined && sum > all + 1 ? [whole, ...parts.filter(k => v[k])] : []
  })
}

/** Whether there is more in it than it weighs: the size or one of the three is wrong. */
export const heavierThan = (v: Label, grams: number): boolean =>
  (v.fat ?? 0) + (v.carbohydrate ?? 0) + (v.protein ?? 0) > grams + 2
