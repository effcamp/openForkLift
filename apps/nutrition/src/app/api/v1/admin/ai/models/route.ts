import { ollamaModels } from '@/modules/ai/settings'
import { withUser } from '@/server/api'
import { z } from 'zod'
import { body, HttpError, json, route } from '@/server/http'

/** The models pulled on an Ollama server, for the admin's setup form. */
export const POST = route(async (req) => {
  const { user } = await withUser(req)
  if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Only the admin can change this')
  const { url } = await body(req, z.object({ url: z.string().trim().max(300) }))
  return json(await ollamaModels(url))
})
