// "What fits": from the foods someone really eats (their recent list, at their usual portion), the
// few that fit what is left of today. Protein first when a lot of it is missing (people who train
// usually run short of protein, not of calories), otherwise whatever lands closest to the energy left.

export interface Candidate {
  id: string
  name: string
  /** nutrients of the usual portion */
  energy?: number
  protein?: number
}

export interface Remaining {
  energy?: number
  protein?: number
}

export interface Pick<C extends Candidate> {
  food: C
  /** share of the protein gap this portion closes, 0..1 */
  proteinShare: number | null
  /** share of the energy left it uses, 0..1 */
  energyShare: number | null
}

export function whatFits<C extends Candidate>(cands: C[], left: Remaining, n = 3): Pick<C>[] {
  const energyLeft = left.energy !== undefined ? left.energy : null
  const proteinLeft = left.protein !== undefined ? left.protein : null
  if (energyLeft !== null && energyLeft < 80) return [] // the day is basically done
  const fits = cands.filter((c) => c.energy !== undefined && c.energy > 0 && (energyLeft === null || c.energy <= energyLeft * 1.05))
  const proteinFirst = proteinLeft !== null && proteinLeft >= 15
  const score = (c: C) => {
    const e = c.energy!
    const p = c.protein ?? 0
    if (proteinFirst) {
      // protein per kcal, plus a bonus for actually closing a good part of the gap
      return (p / e) * 100 + Math.min(1, p / proteinLeft!) * 2
    }
    // closest to using up what is left (or half of it, without a target), slightly favouring protein
    const want = energyLeft ?? 400
    return -Math.abs(e - want * 0.6) / want + (p / e) * 5
  }
  const seen = new Set<string>()
  return fits
    .filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)))
    .map((c) => ({ c, s: score(c) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map(({ c }) => ({
      food: c,
      proteinShare: proteinLeft && proteinLeft > 0 && c.protein !== undefined ? Math.min(1, c.protein / proteinLeft) : null,
      energyShare: energyLeft && energyLeft > 0 ? Math.min(1, c.energy! / energyLeft) : null,
    }))
}
