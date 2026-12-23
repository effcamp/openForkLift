// @vitest-environment happy-dom
// A label's photo when Android closes the app behind its camera: the next start opens the form.
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Saved {
  name: string
  size: number
  mtime: number
  uri: string
}
const disk = vi.hoisted(() => ({ files: [] as Saved[] }))
vi.mock('./mobile.ts', async importOriginal => ({ ...(await importOriginal<object>()), MOBILE: true }))
vi.mock('@capacitor/core', () => ({ Capacitor: { convertFileSrc: (u: string) => u } }))
vi.mock('@capacitor/filesystem', () => ({
  Directory: { External: 'EXTERNAL' },
  Filesystem: {
    readdir: async () => ({ files: [...disk.files] }),
    deleteFile: async ({ path }: { path: string }) => {
      disk.files = disk.files.filter(f => 'Pictures/' + f.name !== path)
    }
  }
}))

import {
  askPhoto,
  forgetScan,
  keepingTyped,
  keptFood,
  keptNote,
  keptScan,
  keptSupplement,
  resumeScan
} from './label-scan.ts'
import { emptyForm } from './own-food.ts'
import { emptySupplementForm } from './supplements.ts'

const FORM = '/food/foods/new?log=1&date=2026-12-15&meal=snacks'
const saved = (n: number, size: number, mtime = Date.now()): Saved => ({
  name: `JPEG_20261215_15175${n}_335334133912419100.jpg`,
  size,
  mtime,
  uri: `file:///Pictures/${n}`
})
const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})

beforeEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  disk.files = []
  forgetScan()
  history.replaceState(null, '', '#/home')
  vi.stubGlobal('fetch', async (url: string) => new Response('photo ' + url.slice(-1)))
})

describe('the app is closed while the camera is open', () => {
  it('starts on the form, with the photo and what was typed, and leaves no photo behind', async () => {
    void askPhoto('camera', FORM, emptyForm('Peanut butter'))
    disk.files = [saved(1, 900, Date.now() - 60_000), saved(2, 900)]
    await resumeScan()
    expect(location.hash).toBe('#' + FORM)
    expect(await keptScan().photo?.text()).toBe('photo 2')
    expect(keptFood()?.name).toBe('Peanut butter')
    expect(disk.files).toEqual([])
  })
  it('keeps a supplement being typed as well', async () => {
    void askPhoto('camera', '/food/supplements/new', emptySupplementForm('Vitamin D'))
    await resumeScan()
    expect(keptSupplement()?.name).toBe('Vitamin D')
    expect(keptSupplement()?.ingredients).toHaveLength(1)
    expect(keptFood()).toBeNull()
  })
  it('keeps a note being typed, for its own food only', async () => {
    void askPhoto('camera', '/food/details/a', { note: 'In the tin' })
    disk.files = [saved(1, 900)]
    await resumeScan()
    location.hash = '#/food/details/b'
    expect(keptScan().photo).toBeNull()
    forgetScan()
    expect(keptNote()).toBeNull()
    location.hash = '#/food/details/a'
    expect(keptNote()).toBe('In the tin')
    expect(await keptScan().photo?.text()).toBe('photo 1')
  })
  it('opens the form without a photo after backing out, which leaves an empty file', async () => {
    void askPhoto('camera', FORM)
    disk.files = [saved(1, 0)]
    await resumeScan()
    expect(location.hash).toBe('#' + FORM)
    expect(keptScan().photo).toBeNull()
  })
  it('does so once, and not for a scan given up long ago', async () => {
    void askPhoto('camera', FORM)
    await resumeScan()
    history.replaceState(null, '', '#/home')
    await resumeScan()
    expect(location.hash).toBe('#/home')

    void askPhoto('camera', FORM)
    vi.useFakeTimers({ now: Date.now() + 3_600_000, toFake: ['Date'] })
    await resumeScan()
    expect(location.hash).toBe('#/home')
  })
})

describe('the scanner, and the gallery behind it', () => {
  it('starts on the form with what was typed when the app is closed meanwhile', async () => {
    void keepingTyped(FORM, emptyForm('Peanut butter'), () => new Promise(() => {}))
    await resumeScan()
    expect(location.hash).toBe('#' + FORM)
    expect(keptFood()?.name).toBe('Peanut butter')
    expect(keptScan().photo).toBeNull()
  })
  it('leaves nothing to resume once it has answered, or failed', async () => {
    expect(await keepingTyped(FORM, emptyForm('Peanut butter'), async () => 'code')).toBe('code')
    const failed = keepingTyped(FORM, emptyForm('Peanut butter'), () => Promise.reject(new Error('no camera')))
    await expect(failed).rejects.toThrow('no camera')
    await resumeScan()
    expect(location.hash).toBe('#/home')
  })
})

it('a photo that came back the normal way leaves nothing to resume', async () => {
  const photo = askPhoto('camera', FORM)
  const input = click.mock.contexts.at(-1) as HTMLInputElement
  Object.defineProperty(input, 'files', { value: [new File(['label'], 'l.jpg', { type: 'image/jpeg' })] })
  input.dispatchEvent(new Event('change'))
  expect(await (await photo)?.text()).toBe('label')
  await resumeScan()
  expect(location.hash).toBe('#/home')
})
