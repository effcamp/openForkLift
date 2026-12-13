// Safe handling of uploaded meal photos: the bytes are decoded by sharp (so the real format
// is checked, not the file name or claimed MIME type), auto-rotated, re-encoded as JPEG with
// all metadata (EXIF GPS etc.) stripped, and resized so the longest edge is at most 1280 px.

import sharp from 'sharp'
import { HttpError } from '@/server/http'

const ALLOWED = new Set(['jpeg', 'png', 'webp', 'heif', 'avif'])

export async function processMealPhoto(input: Buffer, maxBytes: number): Promise<Buffer> {
  if (input.length === 0) throw new HttpError(400, 'empty_upload', 'The photo is empty')
  if (input.length > maxBytes) throw new HttpError(413, 'too_large', `The photo is larger than ${Math.round(maxBytes / 1048576)} MB`)
  let meta
  try {
    meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata()
  } catch {
    throw new HttpError(415, 'unsupported_image', 'This file is not an image openNutrition can read')
  }
  if (!meta.format || !ALLOWED.has(meta.format)) throw new HttpError(415, 'unsupported_image', 'Use a JPEG, PNG, WebP, HEIC or AVIF photo')
  return sharp(input, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer()
}
