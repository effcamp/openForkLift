import { dataSources } from '@/modules/sources/list'
import { json } from '@/server/http'

/** Which data sources this server uses, with their licences. Public: shown on the about page. */
export async function GET() {
  return json(await dataSources())
}
