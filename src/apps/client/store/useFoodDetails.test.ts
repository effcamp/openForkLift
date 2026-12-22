// @vitest-environment happy-dom
// A food's note and pictures over a server that comes and goes: they wait, show, and arrive once, the
// files first; what the server will not take is said and dropped.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoodPicture } from '@forklift/contract/food/types'
import { Refuse, fakeServer } from '../test/utils/food-server.ts'
import { NO_DETAILS, loadDetailWrites, withWaiting } from '../lib/food-details.ts'
import { mediaStore } from '../lib/media-store.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { detailsGone, detailsMoved, flushDetails, foodDetails, useDetailsWaiting } from './useFoodDetails.ts'
import { useUI } from './useUI.ts'

const A = 'food-a',
  B = 'food-b'
const main = { hash: 'a'.repeat(64), mime: 'image/webp', size: 3, width: 1600, height: 1200 }
const small = { hash: 'b'.repeat(64), mime: 'image/webp', size: 2, width: 480, height: 360 }
vi.mock('../lib/media-ingest.ts', () => ({
  MediaError: Error,
  ingestMediaFile: async () => ({
    media: { kind: 'image', ...main, poster: small },
    blobs: [
      { hash: main.hash, blob: new Blob(['big']), mime: 'image/webp' },
      { hash: small.hash, blob: new Blob(['sm']), mime: 'image/webp' }
    ]
  })
}))
const upload = vi.hoisted(() => ({ files: [] as string[], fail: null as object | null, online: true }))
vi.mock('../lib/api.ts', async real => ({
  ...(await real<object>()),
  api: async () => {
    if (!upload.online) throw new Error('offline')
    return { missing: [main.hash, small.hash].filter(h => !upload.files.includes(h)) }
  },
  apiUpload: async (to: string) => {
    if (upload.fail) throw Object.assign(new Error('no'), upload.fail)
    upload.files.push(to.split('/').at(-1) ?? '')
  }
}))

let has: Record<string, { note: string | null; pictures: FoodPicture[] }>
let many = false
let s: ReturnType<typeof fakeServer>
const of = (id: string) => (has[id] ??= { note: null, pictures: [] })
const photo = new Blob(['photo'])
const here = async (hash: string) => (await mediaStore.list()).find(r => r.hash === hash)
const settled = () => vi.waitFor(() => expect(loadDetailWrites()).toEqual([]))
const connect = (online: boolean) => {
  s.online = online
  upload.online = online
}

beforeEach(() => {
  queryClient.clear()
  localStorage.clear()
  useDetailsWaiting.setState({ waiting: [] })
  has = {}
  many = false
  Object.assign(upload, { files: [], fail: null, online: true })
  s = fakeServer({
    'food.foods.note': ({ foodId, note }: { foodId: string; note: string }) => {
      of(foodId).note = note || null
      return of(foodId)
    },
    'food.foods.addPicture': ({ foodId, picture }: { foodId: string; picture: FoodPicture }) => {
      if (many) throw new Refuse(422, 'too_many')
      if (upload.files.length < 2) throw new Error('the files go first')
      of(foodId).pictures.push(picture)
      return of(foodId)
    },
    'food.foods.removePicture': ({ foodId, hash }: { foodId: string; hash: string }) => {
      of(foodId).pictures = of(foodId).pictures.filter(p => p.hash !== hash)
      return of(foodId)
    }
  })
})
afterEach(async () => {
  await mediaStore.clearAll()
  vi.unstubAllGlobals()
})

it('a picture goes up small, files first, and stays on this phone as a food’s', async () => {
  await foodDetails.addPicture(A, photo)
  await settled()
  expect(of(A).pictures).toEqual([{ ...main, poster: small }])
  expect(queryClient.getQueryData(trpc.food.foods.details.queryKey({ id: A }))).toEqual(of(A))
  expect(await here(main.hash)).toMatchObject({ food: true, pending: false })
})

describe('without a connection', () => {
  it('note and picture wait, also over a restart, and arrive once', async () => {
    connect(false)
    await foodDetails.addPicture(A, photo)
    await foodDetails.note(A, 'In the tin')
    await foodDetails.note(A, 'In the blue tin')
    const waiting = loadDetailWrites()
    expect(waiting.map(w => w.op)).toEqual(['add', 'note'])
    expect(withWaiting(NO_DETAILS, A, waiting)).toMatchObject({
      note: 'In the blue tin',
      pictures: [{ waiting: true }]
    })
    useDetailsWaiting.setState({ waiting: loadDetailWrites() })
    connect(true)
    await flushDetails()
    expect(loadDetailWrites()).toEqual([])
    expect(of(A)).toEqual({ note: 'In the blue tin', pictures: [{ ...main, poster: small }] })
    expect(s.calls.map(c => c.path)).toEqual(['food.foods.addPicture', 'food.foods.note'])
  })
  it('what waits follows a food into one’s own version of it', async () => {
    connect(false)
    await foodDetails.note(A, 'Top shelf')
    detailsMoved(A, B)
    connect(true)
    await flushDetails()
    expect(of(B).note).toBe('Top shelf')
    expect(has[A]).toBeUndefined()
  })
})

describe('a write that cannot arrive', () => {
  it('for want of room, a picture stays on this phone, the note after it goes, and it is said once', async () => {
    const toast = vi.spyOn(useUI.getState(), 'toast')
    upload.fail = { status: 413, code: 'media-quota' }
    await foodDetails.addPicture(A, photo)
    await foodDetails.note(B, 'Top shelf')
    await flushDetails()
    expect(of(B).note).toBe('Top shelf')
    expect(loadDetailWrites().map(w => w.op)).toEqual(['add'])
    expect(await here(main.hash)).toMatchObject({ food: true, pending: true })
    expect(toast.mock.calls.flat()).toEqual([
      'Your server has no room for more pictures. This one waits on your phone.'
    ])
    upload.fail = null
    await flushDetails()
    expect(of(A).pictures).toHaveLength(1)
  })
  it('is let go of when the server will never take it, but not the photo another food still waits with', async () => {
    connect(false)
    await foodDetails.addPicture(A, photo)
    await foodDetails.addPicture(B, photo)
    foodDetails.removePicture(A, { ...main, poster: small })
    await vi.waitFor(() => expect(loadDetailWrites().map(w => w.foodId)).toContain(B))
    expect(await here(main.hash)).toMatchObject({ food: true })
    detailsGone(B)
    await vi.waitFor(async () => expect(loadDetailWrites().filter(w => w.foodId === B)).toEqual([]))
  })
  it('says how many pictures a food may have', async () => {
    const toast = vi.spyOn(useUI.getState(), 'toast')
    many = true
    await foodDetails.addPicture(A, photo)
    await settled()
    expect(toast).toHaveBeenLastCalledWith('Up to 8 pictures per food.')
    await vi.waitFor(async () => expect(await here(main.hash)).toMatchObject({ food: false }))
  })
})

it('one taken off is gone here and there', async () => {
  await foodDetails.addPicture(A, photo)
  await settled()
  foodDetails.removePicture(A, { ...main, poster: small })
  await settled()
  expect(of(A).pictures).toEqual([])
  expect(await here(small.hash)).toMatchObject({ food: false })
})
