/** Client preview only; the server computes the stored value from the formula. */
export function elementalFromCompoundPreview(amount: number, unit: string, fraction: number): { value: number; unit: string } | null {
  if (!['g', 'mg', 'µg'].includes(unit)) return null
  return { value: amount * fraction, unit }
}
