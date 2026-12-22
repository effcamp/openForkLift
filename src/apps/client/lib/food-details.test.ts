import { expect, it } from 'vitest'
import { NO_DETAILS, enqueue, withWaiting, type DetailWrite } from './food-details.ts'

const pic = (c: string) => ({ hash: c.repeat(64), mime: 'image/webp', size: 1, width: 4, height: 3, poster: null })
const all = (...w: DetailWrite[]) => w.reduce<DetailWrite[]>(enqueue, [])

it('the last note counts, and a picture taken off before it was sent is never sent', () => {
  const list = all(
    { id: '1', foodId: 'a', op: 'note', note: 'one' },
    { id: '2', foodId: 'a', op: 'add', picture: pic('a') },
    { id: '3', foodId: 'b', op: 'note', note: 'of another food' },
    { id: '4', foodId: 'a', op: 'note', note: 'two' },
    { id: '5', foodId: 'a', op: 'remove', hash: pic('a').hash }
  )
  // the removal still goes: the server may have it, its answer lost
  expect(list.map(w => w.id)).toEqual(['3', '4', '5'])
})

it('shows what waits on top of what the server said, for that food only', () => {
  const server = { note: 'old', pictures: [pic('a'), pic('b')] }
  const list = all(
    { id: '1', foodId: 'x', op: 'note', note: ' ' },
    { id: '2', foodId: 'x', op: 'remove', hash: pic('a').hash },
    { id: '3', foodId: 'x', op: 'add', picture: pic('c') },
    { id: '4', foodId: 'x', op: 'add', picture: pic('b') }
  )
  expect(withWaiting(server, 'x', list)).toEqual({ note: null, pictures: [pic('b'), { ...pic('c'), waiting: true }] })
  expect(withWaiting(NO_DETAILS, 'y', list)).toEqual(NO_DETAILS)
})
