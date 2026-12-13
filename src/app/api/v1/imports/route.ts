import { filesFromForm, listImports, MAX_FILE_BYTES, MAX_FILES, previewImport, runImport } from '@/modules/imports/service'
import { withUser } from '@/server/api'
import { HttpError, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ items: await listImports(db, user.id) })
})

/** Multipart form with `files` (CSV); `preview=1` only says what would happen. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  limit('import', user.id, LIMITS.upload)
  // refuse oversized bodies before anything is buffered
  if (Number(req.headers.get('content-length') ?? 0) > MAX_FILES * MAX_FILE_BYTES + 1024 * 1024) throw new HttpError(413, 'too_large', 'The upload is too large')
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    throw new HttpError(400, 'bad_form', 'Send the files as a form upload')
  }
  const files = await filesFromForm(form)
  if (form.get('preview') === '1') return json(await previewImport(db, user, files))
  return json({ import: await runImport(db, user, files) }, { status: 201 })
})
