// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.ts'
import NoRoom from './NoRoom.tsx'

/* A browser without room for the save: the app stops with this screen until a save works again. That the save fails, and
   works later, is in useStore.full-storage.test.jsx. */
vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }))

let root: Root
let page: HTMLElement
const screen = () => page.querySelector('.no-room')
const behind = () => page.querySelector<HTMLElement>('main')
const press = async (label: string) => {
  const button = [...page.querySelectorAll('button')].find(b => b.textContent === label)
  await act(async () => button?.click())
}
/** The browser has room for the save, or not. */
const room = (yes: boolean) =>
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    if (!yes) throw new DOMException('full', 'QuotaExceededError')
  })
const change = (restSec: number) =>
  act(async () => {
    useStore.getState().update(S => void (S.restSec = restSec))
    await useStore.getState().saveNow()
  })

beforeEach(() => {
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  act(() =>
    root.render(
      <>
        <main>the app</main>
        <NoRoom />
      </>
    )
  )
})
afterEach(async () => {
  vi.restoreAllMocks()
  await change(90)
  act(() => root.unmount())
  page.remove()
})

it('is not there while the app can save', async () => {
  await change(100)
  expect(screen()).toBeNull()
})

it('stops the app when it cannot, and lets it go on once a save works', async () => {
  room(false)
  await change(105)
  expect(screen()?.textContent).toContain('This browser has no room left')
  expect(screen()?.textContent).toContain('only on this page so far')
  expect(behind()?.inert).toBe(true)
  expect(document.activeElement).toBe(screen())

  await press('Try again')
  expect(screen()?.textContent).toContain('Still no room.')

  room(true)
  await press('Try again')
  expect(screen()).toBeNull()
  expect(behind()?.inert).toBe(false)
  expect(useStore.getState().S.restSec).toBe(105)
})

it('goes on by itself when somebody comes back to it and there is room, also signed out', async () => {
  room(false)
  await change(108)
  expect(useStore.getState().user).toBeNull()
  expect(screen()).not.toBeNull()
  room(true)
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(screen()).toBeNull()
})

it('says so when the server has it all', async () => {
  room(false)
  await change(110)
  const { user, sync } = useStore.getState()
  await act(async () => useStore.setState({ user: { id: 'u1', name: 'me' }, sync: { ...sync, status: 'ok' } }))
  expect(screen()?.textContent).toContain('Everything you logged is on your server.')
  await act(async () => useStore.setState({ user, sync }))
})

it('gives what is on the page as a backup file', async () => {
  room(false)
  await change(115)
  const made = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:backup')
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await press('Save a backup file')
  expect(click).toHaveBeenCalledTimes(1)
  const file = made.mock.lastCall?.[0] as Blob | undefined
  expect(JSON.parse((await file?.text()) ?? '')).toMatchObject({ restSec: 115 })
})
