// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Media from './Media.tsx'
import { createMediaStore, memoryBackend, _setMediaStore } from '../lib/media-store.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: { gifSize: 'full' } }
  state.snapshot = () => ({
    S: state.S,
    update: mut => {
      const next = structuredClone(state.S)
      mut(next)
      state.S = next
    },
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector(mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore }
})

const EX = { id: 'bench', n: 'bench press', gif: 'bench.gif', img: 'bench.jpg' }

let host, root
beforeEach(() => {
  window.happyDOM.settings.disableIframePageLoading = true
  mocks.S = { gifSize: 'full' }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = props => act(() => root.render(<Media ex={EX} {...props} />))

describe('no YouTube player', () => {
  it('a YouTube address in the notes mounts no player, frame or thumbnail', () => {
    mount({ notes: 'Exercise demo: https://www.youtube.com/watch?v=99QhMQoxmOk' })
    expect(host.querySelector('iframe')).toBeNull()
    expect(host.querySelector('.youtube-video')).toBeNull()
    expect(host.querySelector('img[src*="youtube"]')).toBeNull()
  })
})

describe('Media gifSize', () => {
  it('renders the full animation by default and toggles to mini in the workout', () => {
    mount({ minimizable: true })
    expect(host.querySelector('.exmedia img')).toBeTruthy()
    expect(host.querySelector('.exmedia.mini')).toBeFalsy()
    act(() => { host.querySelector('.giftoggle').click() })
    expect(mocks.S.gifSize).toBe('mini')
    mount({ minimizable: true })
    expect(host.querySelector('.exmedia.mini')).toBeTruthy()
  })

  it("renders nothing at all in the workout when gifSize is 'off'", () => {
    mocks.S = { gifSize: 'off' }
    mount({ minimizable: true })
    expect(host.querySelector('.exmedia')).toBeFalsy()
    expect(host.querySelector('img')).toBeFalsy()
    expect(host.innerHTML).toBe('')
  })

  it("'off' only applies to the workout — the detail sheet (not minimizable) still shows media", () => {
    mocks.S = { gifSize: 'off' }
    mount({})
    expect(host.querySelector('.exmedia img')).toBeTruthy()
  })

  it('treats a legacy/unknown value as full', () => {
    mocks.S = { gifSize: 'huge' }
    mount({ minimizable: true })
    expect(host.querySelector('.exmedia img')).toBeTruthy()
    expect(host.querySelector('.exmedia.mini')).toBeFalsy()
  })
})

/* ---------------------------------------------------------------- custom exercises -------- */

const H = c => c.repeat(64)
const MAIN = H('a'), POSTER = H('b')
const still = { hash: POSTER, mime: 'image/webp', size: 3, width: 48, height: 36 }
const image = { kind: 'image', hash: MAIN, mime: 'image/webp', size: 3, width: 80, height: 60, poster: still, at: 1 }
const anim = { ...image, kind: 'gif', mime: 'image/gif', dur: 1.2 }
const clip = (dur, over = {}) => ({ kind: 'video', hash: MAIN, mime: 'video/mp4', size: 3, width: 64, height: 36, dur, codec: 'avc1', poster: still, at: 1, ...over })
const custom = over => ({ id: 'c1', n: 'sandbag carry', bp: 'back', custom: true, ...over })

// Object URLs the store hands out, by file, so a test can tell which file an element shows.
let media, made
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)) }) }
const mountCustom = async (ex, props = {}) => { act(() => root.render(<Media ex={ex} {...props} />)); await settle() }
async function holding(...hashes) {
  for (const h of hashes) await media.put(h, new Blob(['x']), { mime: h === MAIN ? 'image/webp' : 'image/webp', pending: false })
}

describe('Media — a custom exercise', () => {
  beforeEach(() => {
  window.happyDOM.settings.disableIframePageLoading = true
    made = []
    media = createMediaStore(memoryBackend(), {
      objectURL: { createObjectURL: b => { const u = 'blob:t/' + made.length; made.push(u); return u }, revokeObjectURL: () => {} },
      canPlayType: () => ''
    })
    _setMediaStore(media)
    HTMLMediaElement.prototype.play = vi.fn(function () { return Promise.resolve() })
    HTMLMediaElement.prototype.pause = vi.fn()
  })
  afterEach(() => { _setMediaStore(null); delete window.matchMedia })

  it('a link alone is a card that opens it without an opener or a referrer — no img, no iframe, nothing fetched', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    await mountCustom(custom({ url: 'youtube.com/watch?v=abc' }))
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('iframe')).toBeNull()
    expect(host.querySelector('a[href]')).toBeNull()
    const card = host.querySelector('button.exlink-card')
    expect(card.textContent).toContain('Watch video')
    expect(card.textContent).toContain('youtube.com')
    act(() => { card.click() })
    expect(open).toHaveBeenCalledWith('https://youtube.com/watch?v=abc', '_blank', 'noopener,noreferrer')
    open.mockRestore()
  })

  it('a link that is not a web address renders nothing and opens nothing', async () => {
    await mountCustom(custom({ url: 'javascript:alert(1)' }))
    expect(host.innerHTML).toBe('')
  })

  it('shows no photo, GIF or video of its own, even one an older version kept', async () => {
    await mountCustom(custom({ media: { kind: 'image', hash: 'a'.repeat(64), type: 'image/jpeg', size: 1000 } }))
    expect(host.innerHTML).toBe('')
  })
})

describe('Media — built-in exercise tap to pause', () => {
  const VIDEO_EX = { id: 'squat', n: 'squat', gif: 'squat.mp4', img: 'squat.jpg' }
  let origPlay, origPause

  beforeEach(() => {
    origPlay = HTMLMediaElement.prototype.play
    origPause = HTMLMediaElement.prototype.pause
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
    HTMLMediaElement.prototype.pause = vi.fn()
  })

  afterEach(() => {
    HTMLMediaElement.prototype.play = origPlay
    HTMLMediaElement.prototype.pause = origPause
  })

  it('pauses a built-in video in place on the current frame and resumes on the next tap', () => {
    mount({ ex: VIDEO_EX })
    const v = host.querySelector('.exmedia video')
    expect(v).toBeTruthy()
    expect(host.querySelector('.exmedia img')).toBeNull()
    expect(host.querySelector('.gifhint').textContent).toContain('tap to pause')
    const playsBefore = HTMLMediaElement.prototype.play.mock.calls.length

    act(() => { host.querySelector('.exmedia').click() })
    expect(host.querySelector('.exmedia video')).toBe(v)
    expect(host.querySelector('.exmedia img')).toBeNull()
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
    expect(v.dataset.paused).toBe('1')
    expect(host.querySelector('.gifhint').textContent).toContain('tap to play')

    act(() => { host.querySelector('.exmedia').click() })
    expect(host.querySelector('.exmedia video')).toBe(v)
    expect(v.dataset.paused).toBeUndefined()
    expect(HTMLMediaElement.prototype.play.mock.calls.length).toBeGreaterThan(playsBefore)
    expect(host.querySelector('.gifhint').textContent).toContain('tap to pause')
  })

  it('still swaps a built-in GIF to its still image on tap', () => {
    mount({ ex: EX })
    const img = () => host.querySelector('.exmedia img')
    const animated = img().getAttribute('src')
    expect(animated).toContain('bench.gif')
    act(() => { host.querySelector('.exmedia').click() })
    expect(img().getAttribute('src')).toContain('bench.jpg')
    expect(host.querySelector('.gifhint').textContent).toContain('tap to play')
  })
})
