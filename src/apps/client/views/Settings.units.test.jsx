// @vitest-environment happy-dom

/* Settings, Units: what the switch of kg and lb says when the server could not do it, and that it runs once. */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const ui = vi.hoisted(() => ({ toast: vi.fn(), menu: null }))
vi.mock('../sheets.tsx', async real => ({ ...await real(), menuSheet: o => { ui.menu = o } }))

import Settings from './Settings.tsx'
import { MemoryRouter } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { queryClient } from '../lib/query.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.__APP_VERSION__ ??= 'test'

let host, root, answer
const setUnit = vi.fn(() => new Promise(resolve => { answer = resolve }))
beforeEach(async () => {
  useStore.setState({ S: { ...useStore.getState().S, unit: 'kg' }, setUnit })
  useUI.setState({ toast: ui.toast })
  setUnit.mockClear()
  ui.toast.mockClear()
  ui.menu = null
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<QueryClientProvider client={queryClient}><MemoryRouter><Settings page="units" /></MemoryRouter></QueryClientProvider>))
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const acts = run => act(async () => { run() })
/** Query tells the screen a moment later. */
const running = is => vi.waitFor(async () => { await act(async () => {}); expect(host.textContent.includes('Switching…')).toBe(is) })
const lb = () => acts(() => { [...host.querySelectorAll('button')].find(b => b.textContent === 'lb').click() })
const choose = i => acts(() => { ui.menu.items[i].onClick() })

it.each([[0, true], [1, false]])('asks for the choice made (%i), says it is running, and takes no second one', async (i, convert) => {
  await lb()
  await choose(i)
  expect(setUnit.mock.calls).toEqual([['lb', { convert }]])
  await running(true)
  ui.menu = null
  await lb()
  expect(ui.menu).toBeNull()
  await acts(() => { answer('done') })
  await running(false)
  expect(ui.toast).not.toHaveBeenCalled()
})

it.each([
  ['offline', 'needs a connection to your server. Nothing was changed.'],
  ['unheard', 'No answer from your server.'],
  ['refused', 'Your server did not switch the unit.'],
])('%s: it says so', async (is, words) => {
  await lb()
  await choose(0)
  await acts(() => { answer(is) })
  await vi.waitFor(() => expect(ui.toast.mock.calls.map(c => c[0]).join()).toContain(words))
})
