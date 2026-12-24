// @vitest-environment happy-dom
/* The picture and the note of where the tape was (#552), used the way a person uses them in the guided round. What the
   camera gives, or doesn't, is stood in for here; which file is sent when is lib/media-sync.test.js. */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async importOriginal => ({
  ...(await importOriginal<object>()),
  api: vi.fn<() => Promise<never>>(() => Promise.reject(new Error('offline'))),
  beacon: vi.fn<() => void>()
}))
const camera = vi.hoisted(() => ({
  gives: null as File | null,
  kept: null as File | null,
  to: null as string | null,
  asked: [] as string[]
}))
vi.mock('../lib/label-scan.ts', async importOriginal => ({
  ...(await importOriginal<object>()),
  askPhoto: async (from: string, to: string) => {
    camera.asked.push(`${from} ${to}`)
    return camera.gives
  },
  keptScan: () => ({ photo: camera.kept, form: null, to: camera.to }),
  forgetScan: () => {
    camera.kept = camera.to = null
  }
}))
const HASH: Record<string, string> = { first: 'a', second: 'b' }
/** The pictures that are being made small, by name, until the test lets them go. */
const held = new Map<string, Promise<void>>()
vi.mock('../lib/media-ingest.ts', () => ({
  ingestMediaFile: async (file: File) => {
    await held.get(file.name)
    if (file.type !== 'image/jpeg') throw Object.assign(new Error('type'), { code: 'type' })
    const hash = (HASH[file.name] ?? 'c').repeat(64)
    const media = { kind: 'image', hash, mime: 'image/webp', size: 3, width: 3, height: 4, at: Date.now() }
    return { media, blobs: [{ hash, blob: new Blob(['pic']), mime: 'image/webp' }], warnings: [] }
  }
}))
const sent = vi.hoisted(() => vi.fn<(o: object) => Promise<void>>(async () => {}))
vi.mock('../lib/media-sync.ts', async importOriginal => ({ ...(await importOriginal<object>()), syncMedia: sent }))
// Every picture on its way, from the camera to the spot: how long that takes is the machine's business.
const onTheWay = vi.hoisted(() => [] as Promise<void>[])
vi.mock('../components/spot-photo.ts', async importOriginal => {
  const real = await importOriginal<{ useSpotPhoto: () => { keep: (spot: string, photo: File) => Promise<void> } }>()
  return {
    ...real,
    useSpotPhoto: () => {
      const was = real.useSpotPhoto()
      const keep = (spot: string, photo: File) => {
        const kept = was.keep(spot, photo)
        onTheWay.push(kept)
        return kept
      }
      return { ...was, keep }
    }
  }
})

import { setPlaceNote } from '@forklift/core/measure-place'
import type { State } from '@forklift/core/model'
import { _setMediaStore, createMediaStore, mediaStore, memoryBackend } from '../lib/media-store.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { DEF, useStore, type StoreState } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import MeasureRound from './MeasureRound.tsx'

let roots: Root[] = []
async function render(el: ReactElement, at = '/measurements/round'): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => root.render(<MemoryRouter initialEntries={[at]}>{el}</MemoryRouter>))
  return host
}
const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll('button')].find(b =>
    (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(text)
  )
const click = async (host: HTMLElement, text: string) => {
  const b = button(host, text)
  if (!b) throw new Error(`no button “${text}” in: ${host.textContent}`)
  await act(async () => b.click())
}
/** Until every picture on its way is where it belongs, or was refused. */
const landed = () => act(() => Promise.allSettled(onTheWay.splice(0)))
/** The same, from the button that gets one. */
const takes = async (host: HTMLElement, text: string) => {
  await click(host, text)
  expect(onTheWay).toHaveLength(1)
  await landed()
}
/** Keeps the picture of this name from getting ready. Gives what lets it go. */
const hold = (name: string) => {
  let ready = () => {}
  held.set(name, new Promise(resolve => (ready = resolve)))
  return () => ready()
}
/** The sheet that was opened last. */
const sheet = () => {
  const top = useUI.getState().sheets.at(-1)
  if (!top) throw new Error('no sheet')
  return render(<>{top.render(() => {})}</>)
}
const typeNote = (host: HTMLElement, v: string) => {
  const field = host.querySelector('textarea')
  if (!field) throw new Error('no note')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, v)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const typeNumber = (host: HTMLElement, v: string) =>
  act(() => {
    const field = host.querySelector('input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, v)
    field?.dispatchEvent(new Event('input', { bubbles: true }))
  })
const photo = (name: string, type = 'image/jpeg') => new File(['x'], name, { type })
const kept = () => useStore.getState().S.measureSpots
const seed = (extra: Partial<State> = {}, rest: Partial<StoreState> = {}) =>
  useStore.setState({
    S: Object.assign(
      structuredClone(DEF) as State,
      { unit: 'kg', measurements: [], measurementEnabled: ['waist'] },
      extra
    ),
    user: null,
    config: null,
    ...rest
  })
const title = (host: HTMLElement) => host.querySelector('h1')?.textContent

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('scrollTo', vi.fn())
  localStorage.clear()
  sent.mockClear()
  Object.assign(camera, { gives: null, kept: null, to: null, asked: [] })
  useUI.setState({ sheets: [], toastMsg: '' })
  _setMediaStore(createMediaStore({ ...memoryBackend(), persistent: true }))
  seed()
})
afterEach(async () => {
  // One that is still on its way would arrive in the next test.
  await landed()
  held.clear()
  act(() => {
    for (const r of roots) r.unmount()
  })
  roots = []
  document.body.innerHTML = ''
  _setMediaStore(null)
})

it('a picture and a note are kept for the spot, and are there the next time', async () => {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  expect(host.querySelector('.spot-photo')).toBeNull()
  typeNumber(host, '84.2') // not saved yet
  await click(host, 'Remember the exact place')
  const place = await sheet()
  typeNote(place, 'At the navel')
  camera.gives = photo('first')
  await takes(place, 'Take a picture')
  expect(camera.asked).toEqual(['camera /measurements/round?spot=waist&typed=84.2'])
  expect(kept()?.waist).toMatchObject({ m: { hash: 'a'.repeat(64) }, note: 'At the navel' })
  // on this phone, still to be sent, and the sending is asked for
  expect(await mediaStore.get('a'.repeat(64))).toMatchObject({ mime: 'image/webp', pending: true })
  expect(sent).toHaveBeenCalledWith({ force: true })
  expect(host.querySelector('.spot-photo')).not.toBeNull()
  expect(host.querySelector('.mround-note')?.textContent).toBe('At the navel')
  expect(button(host, 'Change picture or note')).toBeTruthy()
})

it('the first picture stays until somebody replaces it on purpose', async () => {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Remember the exact place')
  const place = await sheet()
  camera.gives = photo('first')
  await takes(place, 'From gallery')
  expect(button(place, 'Take a picture')).toBeUndefined()
  camera.gives = photo('second')
  await click(place, 'Replace the picture')
  expect(place.textContent).toContain('The new picture takes the place of this one.')
  expect(kept()?.waist?.m).toMatchObject({ hash: 'a'.repeat(64) })
  await takes(place, 'Take a picture')
  expect(kept()?.waist?.m).toMatchObject({ hash: 'b'.repeat(64) })
  expect(button(place, 'Replace the picture')).toBeTruthy()
})

it('a picture that is ready after the sheet has gone is kept, with the note that was typed meanwhile', async () => {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Remember the exact place')
  const place = await sheet()
  const ready = hold('first')
  camera.gives = photo('first')
  await click(place, 'Take a picture')
  typeNote(place, 'At the navel')
  act(() => roots.pop()?.unmount()) // swiped away
  expect(kept()?.waist).toMatchObject({ note: 'At the navel' })
  ready()
  await landed()
  expect(kept()?.waist).toMatchObject({ m: { hash: 'a'.repeat(64) }, note: 'At the navel' })
})

it('of two pictures the one taken last stays, also when the other one is ready later', async () => {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Remember the exact place')
  const place = await sheet()
  const ready = hold('first')
  camera.gives = photo('first')
  await click(place, 'Take a picture')
  const slow = onTheWay.splice(0)
  act(() => roots.pop()?.unmount()) // swiped away, and opened again: there is no picture yet
  const again = await sheet()
  camera.gives = photo('second')
  await takes(again, 'Take a picture')
  expect(kept()?.waist?.m).toMatchObject({ hash: 'b'.repeat(64) })
  ready()
  await act(() => Promise.all(slow))
  expect(kept()?.waist?.m).toMatchObject({ hash: 'b'.repeat(64) })
})

it('a picture does not go to another account that was signed in meanwhile', async () => {
  const account = (id: string) => ({ user: { id }, config: { media: { imageMB: 2, spots: true } } })
  seed({}, account('u'))
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Remember the exact place')
  const place = await sheet()
  const ready = hold('first')
  camera.gives = photo('first')
  await click(place, 'Take a picture')
  act(() => seed({}, account('somebody else')))
  ready()
  await landed()
  expect(kept() ?? {}).toEqual({})
})

it('no to the camera changes nothing: the note is kept, and the round goes on', async () => {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Remember the exact place')
  const place = await sheet()
  typeNote(place, 'At the navel')
  await click(place, 'Take a picture')
  expect(kept()?.waist).toMatchObject({ note: 'At the navel' })
  expect(kept()?.waist).not.toHaveProperty('m')
  expect(button(place, 'Take a picture')?.disabled).toBe(false)
  await click(place, 'Done')
  expect(title(host)).toBe('Waist')
  for (const v of ['84', '84']) {
    typeNumber(host, v)
    act(() => host.querySelector('form')?.requestSubmit())
  }
  expect(title(host)).toBe('Measured')
})

it('a file that is no photo is refused, and the picture there was stays', async () => {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Remember the exact place')
  const place = await sheet()
  camera.gives = photo('notes', 'text/plain')
  await takes(place, 'From gallery')
  expect(useUI.getState().toastMsg).toContain('supported')
  expect(kept() ?? {}).toEqual({})
})

it('a photo taken while Android had closed the app goes to the spot it was for, and the round is there', async () => {
  seed({ measurementEnabled: ['neck', 'waist'] })
  await click(await render(<MeasureRound />), 'Start')
  camera.kept = photo('first')
  camera.to = '/measurements/round?spot=waist&typed=84.2'
  const host = await render(<MeasureRound />, camera.to)
  expect(title(host)).toBe('Waist')
  expect(host.querySelector('input')?.value).toBe('84.2')
  expect(onTheWay).toHaveLength(1)
  await landed()
  expect(Object.keys(kept() ?? {})).toEqual(['waist'])
  expect(camera.kept).toBeNull()
})

it('is taken away in the full view, after a question, and leaves the note', async () => {
  const m = { kind: 'image', hash: 'a'.repeat(64), mime: 'image/webp', size: 3, width: 3, height: 4, at: 1 }
  seed({ measureSpots: { waist: { m, note: 'At the navel', _ts: 1 } } })
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Your picture of')
  const viewer = await sheet()
  await click(viewer, 'Remove')
  expect(kept()?.waist).toHaveProperty('m')
  const sure = [...viewer.querySelectorAll<HTMLButtonElement>('.mviewer-ask button')].find(
    b => b.textContent === 'Remove'
  )
  act(() => sure?.click())
  expect(kept()?.waist).toMatchObject({ note: 'At the navel' })
  expect(kept()?.waist).not.toHaveProperty('m')
  expect(host.querySelector('.spot-photo')).toBeNull()
})

it('an older server, which would show it to API tokens, is given neither picture nor note', async () => {
  const older = { user: { id: 'u' }, config: { media: { imageMB: 2, avatar: true } } }
  seed({}, older)
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  expect(title(host)).toBe('Waist')
  expect(button(host, 'Remember the exact place')).toBeUndefined()
})

it('a note is written only by who typed it, and one that was cleared stays cleared', async () => {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Remember the exact place')
  const place = await sheet()
  typeNote(place, 'At the navel')
  await click(place, 'Take a picture') // keeps it, and there is no picture
  typeNote(place, '')
  act(() => roots.pop()?.unmount()) // swiped away
  expect(kept() ?? {}).toEqual({})

  await click(host, 'Remember the exact place')
  const again = await sheet()
  act(() => editGymRecords((s: State) => setPlaceNote(s, 'waist', 'From the other phone', Date.now())))
  await click(again, 'Done')
  expect(kept()?.waist?.note).toBe('From the other phone')
})

it('the picture and the note are marked, so that no problem report shows them', async () => {
  const m = { kind: 'image', hash: 'a'.repeat(64), mime: 'image/webp', size: 3, width: 3, height: 4, at: 1 }
  seed({ measureSpots: { waist: { m, note: 'At the navel', _ts: 1 } } })
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  // lib/problem-report.ts goes by this
  for (const c of ['.spot-photo', '.mround-note']) expect(host.querySelector(c)?.classList).toContain('own-place')
  await click(host, 'Your picture of')
  expect((await sheet()).querySelector('.own-place')).not.toBeNull()
  await click(host, 'Change picture or note')
  expect((await sheet()).querySelector('.own-place')).not.toBeNull()
})
