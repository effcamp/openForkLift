// What a person keeps about a food beside its numbers: a note, and pictures of its front or its label.
// They hang on the food's id, so they work on a catalogue food too, and stay when it is used up. Of a
// picture only its reference is here; the files are with the API's other media, under their hash, which
// `pictureHashes` tells it to keep. Every write can be sent twice.
import { and, asc, count, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db } from '@/db'
import { foodNotes, foodPictures } from '@/db/schema'
import { HttpError } from '@/server/http'
import type { addPictureInput, foodNoteInput, removePictureInput } from '@forklift/contract/food/schemas'
import { getFood } from './service'
import { standsFor } from './version'

export const PICTURES_PER_FOOD = 8

export async function foodDetails(db: Db, userId: string, id: string) {
  const foodId = await standsFor(db, userId, id)
  await getFood(db, userId, foodId) // 404 unless this person can see the food
  const [n] = await db.select({ note: foodNotes.note }).from(foodNotes).where(and(eq(foodNotes.userId, userId), eq(foodNotes.foodId, foodId)))
  const rows = await db
    .select({ file: foodPictures.file, poster: foodPictures.poster })
    .from(foodPictures)
    .where(and(eq(foodPictures.userId, userId), eq(foodPictures.foodId, foodId)))
    .orderBy(asc(foodPictures.createdAt), foodPictures.id)
  return { note: n?.note ?? null, pictures: rows.map((r) => ({ ...r.file, poster: r.poster })) }
}

export async function setNote(db: Db, userId: string, { foodId, note }: z.infer<typeof foodNoteInput>) {
  await getFood(db, userId, foodId)
  if (note) await db.insert(foodNotes).values({ userId, foodId, note }).onConflictDoUpdate({ target: [foodNotes.userId, foodNotes.foodId], set: { note, updatedAt: new Date() } })
  else await db.delete(foodNotes).where(and(eq(foodNotes.userId, userId), eq(foodNotes.foodId, foodId)))
  return foodDetails(db, userId, foodId)
}

export async function addPicture(db: Db, userId: string, { foodId, picture: { poster, ...file } }: z.infer<typeof addPictureInput>) {
  await getFood(db, userId, foodId)
  const mine = and(eq(foodPictures.userId, userId), eq(foodPictures.foodId, foodId))
  const [there] = await db.select({ id: foodPictures.id }).from(foodPictures).where(and(mine, eq(foodPictures.hash, file.hash)))
  if (!there) {
    const [{ n }] = await db.select({ n: count() }).from(foodPictures).where(mine)
    if (n >= PICTURES_PER_FOOD) throw new HttpError(422, 'too_many', `At most ${PICTURES_PER_FOOD} pictures per food`)
    await db.insert(foodPictures).values({ userId, foodId, hash: file.hash, file, poster: poster ?? null }).onConflictDoNothing()
  }
  return foodDetails(db, userId, foodId)
}

export async function removePicture(db: Db, userId: string, { foodId, hash }: z.infer<typeof removePictureInput>) {
  await db.delete(foodPictures).where(and(eq(foodPictures.userId, userId), eq(foodPictures.foodId, foodId), eq(foodPictures.hash, hash)))
  return foodDetails(db, userId, foodId)
}

/** Every file some food's picture is, the small ones too: what the media store must not clean up. */
export async function pictureHashes(db: Db): Promise<string[]> {
  const rows = await db.select({ hash: foodPictures.hash, poster: foodPictures.poster }).from(foodPictures)
  return rows.flatMap((r) => (r.poster ? [r.hash, r.poster.hash] : [r.hash]))
}
