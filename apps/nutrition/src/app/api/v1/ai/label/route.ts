import { readLabel } from '@/modules/ai/label'
import { withUser } from '@/server/api'
import { config } from '@/server/config'
import { HttpError, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

/** A photo of a nutrition table in, the values per 100 g/ml out (nothing saved). */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  limit('ai-analyze', user.id, LIMITS.aiAnalyze)
  const max = config().MAX_UPLOAD_MB * 1048576
  if (Number(req.headers.get('content-length') ?? 0) > max + 64 * 1024) throw new HttpError(413, 'too_large', `The photo is larger than ${config().MAX_UPLOAD_MB} MB`)
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    throw new HttpError(400, 'invalid_upload', 'Send the photo as multipart/form-data field "photo"')
  }
  const file = form.get('photo')
  if (!(file instanceof File)) throw new HttpError(400, 'invalid_upload', 'Missing field "photo"')
  if (file.size > max) throw new HttpError(413, 'too_large', `The photo is larger than ${config().MAX_UPLOAD_MB} MB`)
  return json({ label: await readLabel(db, user, Buffer.from(await file.arrayBuffer())) })
})
