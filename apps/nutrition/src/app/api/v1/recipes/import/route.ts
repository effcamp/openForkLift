import { importRecipeSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** A recipe link or a pasted ingredient list in, a draft out (nothing saved): ingredients matched to foods where we can. */
export const POST = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['recipes.import'](c, await body(req, importRecipeSchema)))
})
