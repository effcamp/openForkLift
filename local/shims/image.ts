// src/modules/ai/image.ts for the on-phone build: the web view's own decoder and a canvas do what
// sharp does on a server. The photo is decoded (so its real format is checked), turned upright,
// scaled so the longest edge is at most 1280 px, and written out as a JPEG without any metadata.
import { HttpError } from '@/server/http'
import { LocalBuffer } from './buffer'

const MAX_EDGE = 1280
const MAX_PIXELS = 40_000_000

export async function processMealPhoto(input: Uint8Array, maxBytes: number): Promise<Buffer> {
  if (input.length === 0) throw new HttpError(400, 'empty_upload', 'The photo is empty')
  if (input.length > maxBytes) throw new HttpError(413, 'too_large', `The photo is larger than ${Math.round(maxBytes / 1048576)} MB`)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(new Blob([input as BlobPart]), { imageOrientation: 'from-image' })
  } catch {
    throw new HttpError(415, 'unsupported_image', 'This file is not an image openNutrition can read')
  }
  try {
    if (bitmap.width * bitmap.height > MAX_PIXELS) throw new HttpError(413, 'too_large', 'The photo has too many pixels')
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new HttpError(500, 'internal', 'This phone cannot resize photos')
    ctx.drawImage(bitmap, 0, 0, w, h)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })
    return LocalBuffer.from(await blob.arrayBuffer()) as unknown as Buffer
  } finally {
    bitmap.close()
  }
}
