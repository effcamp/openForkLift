// @vitest-environment happy-dom
// The photo, GIF or video of a custom exercise, and its link, in the create/edit form: a picked
// file becomes a MediaRef in the draft (the ingest itself is lib/media-ingest.ts, mocked here —
// its parts have their own tests), Save writes the ref and the cleaned link, Remove takes the
// ref off, a link that is not a web address stops the save, and an edit that leaves the media
// alone keeps it.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'

const h = vi.hoisted(() => ({ ingest: null }))
vi.mock('./lib/media-ingest.ts', () => ({ ingestMediaFile: (...a) => h.ingest(...a) }))

import { registerCustom } from './lib/exercises.ts'
import { DEF, useStore } from './store/useStore.ts'
import { useUI } from './store/useUI.ts'
import { _setLangState } from './lib/i18n-core.ts'
import { bindUI } from './components/ui.tsx'
import { createMediaStore, memoryBackend, _setMediaStore } from './lib/media-store.ts'
import { customExSheet } from './sheets.tsx'

bindUI(useUI)

const mounted = []
const S = () => useStore.getState().S
const HASH = 'a'.repeat(64)
const POSTER = 'b'.repeat(64)
const REF = { kind: 'image', hash: HASH, mime: 'image/webp', size: 204800, width: 1600, height: 1200, poster: { hash: POSTER, mime: 'image/webp', size: 20480, width: 480, height: 360 }, at: 1727000000000 }

function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
function type(el, value) {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const click = (host, sel, text) => {
  const el = [...host.querySelectorAll(sel)].find(e => e.textContent.trim() === text)
  if (!el) throw new Error(`nothing with text "${text}"`)
  act(() => el.click())
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)) }) }
// The picked file goes through a dynamic import of the ingest; a busy run needs more than a
// fixed number of ticks, so this waits for the form to stop being busy.
async function pick(form, file = new File(['x'], 'IMG_0042.HEIC', { type: 'image/heic' })) {
  const input = form.querySelector('input[type="file"]')
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  act(() => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  const end = Date.now() + 4000
  const busy = () => form.textContent.includes('Loading…') || !h.ingest.mock.calls.length
  while (busy() && Date.now() < end) await act(async () => { await new Promise(r => setTimeout(r, 10)) })
  await settle()
}
const custom = (over = {}) => ({ id: 'cm1', n: 'Sandbag carry', bp: 'back', eq: 'barbell', custom: true, desc: '', tg: '', sm: [], primaries: [], secondaries: [], muscleGroups: [], ...over })
function seed(ex) {
  useStore.setState(s => ({ S: { ...s.S, customEx: [ex] } }))
  registerCustom([ex])
}

let media
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({ S: structuredClone(DEF), user: null, config: null })
  registerCustom([])
  _setLangState('en', null, null, null)
  document.body.innerHTML = ''
  media = createMediaStore({ ...memoryBackend(), persistent: true, name: 'test' }, { objectURL: { createObjectURL: () => 'blob:t/1', revokeObjectURL() {} } })
  _setMediaStore(media)
  h.ingest = vi.fn(async () => ({
    media: REF,
    blobs: [{ hash: HASH, blob: new Blob(['main']), mime: 'image/webp' }, { hash: POSTER, blob: new Blob(['poster']), mime: 'image/webp' }],
    warnings: []
  }))
})
afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  _setMediaStore(null)
  registerCustom([])
})

describe('custom exercise link (its own photo, GIF or video is cut)', () => {

  it('has no photo, GIF or video field; Create saves the cleaned link', () => {
    customExSheet(null)
    const form = renderTop()
    expect(form.querySelector('input[type="file"]')).toBeNull()
    act(() => type(form.querySelector('input.input'), 'Sandbag carry'))
    click(form, '.chip', 'back')
    click(form, '.chip', 'barbell')
    act(() => type(form.querySelector('input[type="url"]'), '  youtu.be/dQw4w9WgXcQ '))
    click(form, 'button', 'Create exercise')
    const c = S().customEx.find(x => x.n === 'Sandbag carry')
    expect(c.media).toBeUndefined()
    expect(c.url).toBe('https://youtu.be/dQw4w9WgXcQ')
  })

  it('a link that is not a web address says so and saves nothing', () => {
    seed(custom({ url: 'https://exrx.net/a' }))
    customExSheet(S().customEx[0])
    const form = renderTop()
    act(() => type(form.querySelector('input[type="url"]'), 'javascript:alert(1)'))
    click(form, 'button', 'Save')
    expect(useUI.getState().toastMsg).toBe('That link is not a web address')
    expect(S().customEx[0].url).toBe('https://exrx.net/a')
    expect(useUI.getState().sheets).toHaveLength(1)   // the form stays open with the edit
  })

  it('an edit keeps media an older version stored; an empty link field removes the link', () => {
    seed(custom({ media: REF, url: 'https://exrx.net/a' }))
    customExSheet(S().customEx[0])
    const form = renderTop()
    act(() => type(form.querySelector('input.input'), 'Sandbag carry, heavy'))
    act(() => type(form.querySelector('input[type="url"]'), ''))
    click(form, 'button', 'Save')
    expect(S().customEx[0]).toMatchObject({ n: 'Sandbag carry, heavy', media: REF })
    expect(S().customEx[0].url).toBeUndefined()
  })

  it('an edit that leaves the media alone keeps a ref this version cannot read (a newer app wrote it)', () => {
    const future = { ...REF, kind: 'video', mime: 'video/mp4', codec: 'vvc1', dur: 12 }
    seed(custom({ media: future }))
    customExSheet(S().customEx[0])
    const form = renderTop()
    act(() => type(form.querySelector('input.input'), 'Sandbag carry, renamed'))
    click(form, 'button', 'Save')
    expect(S().customEx[0]).toMatchObject({ n: 'Sandbag carry, renamed', media: future })
  })

})
