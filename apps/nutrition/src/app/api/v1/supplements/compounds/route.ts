import { compoundList } from '@/modules/supplements/compounds'
import { json } from '@/server/http'

/** Exactly defined chemical forms the app can convert to elemental amounts. */
export async function GET() {
  return json({ items: compoundList() })
}
