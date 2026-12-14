import { COMPOUNDS, elementalFraction } from '@/modules/supplements/compounds'
import { json } from '@/server/http'

/** Exactly defined chemical forms the app can convert to elemental amounts. */
export async function GET() {
  return json({
    items: COMPOUNDS.map(c => ({
      id: c.id,
      name: c.name,
      formula: c.formula,
      nutrient: c.nutrient,
      fraction: elementalFraction(c)
    }))
  })
}
