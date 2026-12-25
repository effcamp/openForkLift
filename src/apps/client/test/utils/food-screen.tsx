// A food screen driven as a person does: controls are found by the name a screen reader says, typed in
// key by key, and what is checked is what shows and what the server was asked to keep. Nothing here
// knows how a screen saves. The server is food-server.ts, and it refuses what the real one's schemas
// (packages/contract/food/schemas.ts) would, so a body the API would not take fails the test.
//
//   const s = serveFood({ 'food.targets.get': () => info, ... })
//   const screen = foodScreen()          // once per file: cleans up after each test
//   await screen.open('/food/targets', { '/food/targets': <FoodTargets /> })
//   await screen.type('Energy (kcal)', '2300')
//   await screen.tap('Save')
//   await screen.until(() => expect(s.sent('food.targets.set')).toEqual([...]))
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import * as takes from '@forklift/contract/food/schemas'
import Modals from '../../components/Modals.tsx'
import Toast from '../../components/Toast.tsx'
import { bindUI } from '../../components/ui.tsx'
import { _forgetDays } from '../../lib/food-days.ts'
import { _forgetNames } from '../../lib/food-names.ts'
import { queryClient } from '../../lib/query.ts'
import { useFood } from '../../store/useFood.ts'
import { useDetailsWaiting } from '../../store/useFoodDetails.ts'
import { useNamesWaiting } from '../../store/useFoodNames.ts'
import { useWeightsWaiting } from '../../store/useFoodWeights.ts'
import { usePantryWaiting } from '../../store/usePantry.ts'
import { useUI } from '../../store/useUI.ts'
import { fakeServer, Refuse } from './food-server.ts'

/** What each write takes, as in services/api/trpc/food/router.ts. */
const INPUT = {
  'food.me.update': takes.updateMeInput,
  'food.targets.set': takes.targetsSchema,
  'food.checkIn.decide': takes.decideInput,
  'food.diary.add': takes.addEntryInput,
  'food.diary.update': takes.updateEntryInput,
  'food.diary.remove': takes.entryIdInput,
  'food.diary.copy': takes.copyInput,
  'food.foods.create': takes.contributionSchema,
  'food.foods.update': takes.updateFoodInput,
  'food.foods.remove': takes.foodIdInput,
  'food.foods.markDuplicate': takes.markDuplicateInput,
  'food.foods.note': takes.foodNoteInput,
  'food.foods.addPicture': takes.addPictureInput,
  'food.foods.removePicture': takes.removePictureInput,
  'food.pantry.put': takes.putPantryInput,
  'food.pantry.take': takes.takePantryInput,
  'food.recipes.create': takes.createRecipeInput,
  'food.recipes.update': takes.updateRecipeInput,
  'food.recipes.remove': takes.recipeIdInput,
  'food.recipes.import': takes.importRecipeSchema,
  'food.volumeWeights.set': takes.volumeWeightInput,
  'food.foodNames.set': takes.foodNamesInput,
  'food.supplements.create': takes.userSupplementSchema,
  'food.supplements.update': takes.updateSupplementInput,
  'food.supplements.remove': takes.supplementIdInput,
  'food.stack.add': takes.stackSchema,
  'food.stack.update': takes.updateStackInput,
  'food.stack.remove': takes.stackIdInput,
  'food.intakes.take': takes.takeIntakeInput,
  'food.intakes.remove': takes.intakeIdInput
}
const isWrite = (path: string): path is keyof typeof INPUT => path in INPUT

export type Procedures = Parameters<typeof fakeServer>[0]

/** The server, with the writes it took in and ways to make it fail. */
export function serveFood(procedures: Procedures) {
  const kept: { path: string; input: Record<string, unknown> }[] = []
  const failing = new Map<string, Refuse>()
  const checked = Object.entries(procedures).map(([path, run]): [string, (input: never) => unknown] => [
    path,
    input => {
      const no = failing.get(path)
      if (no) throw no
      if (!isWrite(path)) return run(input)
      const r = INPUT[path].safeParse(input)
      if (!r.success) {
        console.error(`${path} would be refused`, r.error.message)
        throw new Refuse(400, 'bad_request')
      }
      const answer = run(input)
      kept.push({ path, input })
      return answer
    }
  ])
  const s = fakeServer(Object.fromEntries(checked))
  return Object.assign(s, {
    /** What a write was sent with, each time the server took it. Without the key of the tap. */
    sent: (path: keyof typeof INPUT) =>
      kept.filter(c => c.path === path).map(({ input: { key: _key, ...input } }) => input),
    /** The keys those came with: one per tap, however often it is sent. */
    keys: (path: keyof typeof INPUT) => kept.filter(c => c.path === path).map(c => c.input.key),
    /** From now on this call is refused; with `null` it works again. */
    fail: (path: string, status: number | null, code: string | null = null) =>
      status === null ? failing.delete(path) : failing.set(path, new Refuse(status, code))
  })
}

bindUI(useUI) // as App.tsx does, for the controls that open a sheet

const CONTROLS =
  'button, input, textarea, select, summary, [role="button"], [role="switch"], [role="checkbox"], a[href]'

function nameOf(el: Element): string {
  const label = el.getAttribute('aria-label')
  if (label) return label
  if (el.id) {
    const named = document.querySelector(`label[for="${el.id}"]`)
    if (named) return named.textContent?.trim() ?? ''
  }
  return el.textContent?.trim() ?? ''
}
/** What can be touched: the sheet on top, if one is open, else the page; and the toast over either. */
const reach = (): Element[] => {
  const top = [...document.querySelectorAll('#modal-root [role="dialog"]')].at(-1)
  return [top ?? document.querySelector('main'), document.querySelector('#toast')].filter(
    x => x !== null && x !== undefined
  )
}
/** A name as it is read out, or a pattern for one with more in it ("Oats 60 g 220"). */
type Name = string | RegExp
const all = (name: Name): HTMLElement[] =>
  reach().flatMap(r =>
    [...r.querySelectorAll<HTMLElement>(CONTROLS)].filter(el =>
      typeof name === 'string' ? nameOf(el) === name : name.test(nameOf(el))
    )
  )

const setValue = (el: HTMLInputElement, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const Where = () => {
  const l = useLocation()
  return <output>{l.pathname + l.search}</output>
}

/** Registers the clean-up and answers what a person does with a screen. */
export function foodScreen() {
  let host: HTMLElement
  let root: Root
  // a whole form is typed key by key: well under a second, but not on a machine busy with other work
  vi.setConfig({ testTimeout: 20_000 })

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    queryClient.clear()
    localStorage.clear()
    _forgetDays()
    _forgetNames()
    useFood.setState({ outbox: [], refused: [] })
    usePantryWaiting.setState({ waiting: [] })
    useWeightsWaiting.setState({ waiting: [] })
    useNamesWaiting.setState({ waiting: [] })
    useDetailsWaiting.setState({ waiting: [] })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => {
      useUI.getState().closeAll()
      useUI.getState().dismissToast()
      root.unmount()
    })
    host.remove()
    vi.unstubAllGlobals()
  })

  /**
   * Checked outside act, since one that throws drops the updates it had waiting, and one after the
   * other: a wait given up in the middle of an act would break the next test's.
   */
  const until = async (check: () => void | Promise<void>) => {
    const end = Date.now() + 4000
    for (;;) {
      await act(async () => new Promise(r => setTimeout(r, 10)))
      try {
        await check()
        return
      } catch (e) {
        if (Date.now() > end) throw e
      }
    }
  }
  /** The one control of this name, once it is there. `nth` when a screen has several. */
  const get = async (name: Name, nth = 0): Promise<HTMLElement> => {
    let el: HTMLElement | undefined
    await until(() => {
      el = all(name)[nth]
      expect(el, `“${String(name)}” on the screen`).toBeTruthy()
    })
    return el as HTMLElement
  }
  const field = (name: Name, nth = 0) => get(name, nth) as Promise<HTMLInputElement>

  return {
    until,
    get,
    /** Opens an address; what is not among `routes` is a blank page. */
    async open(path: string, routes: Record<string, ReactElement>) {
      await act(async () =>
        root.render(
          <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[path]}>
              <main>
                <Routes>
                  {Object.entries(routes).map(([p, element]) => (
                    <Route key={p} path={p} element={element} />
                  ))}
                  <Route path="*" element={null} />
                </Routes>
              </main>
              <Where />
              <Modals />
              <Toast />
            </MemoryRouter>
          </QueryClientProvider>
        )
      )
    },
    /** Waits for a control that can be used, and taps it. */
    async tap(name: Name, nth = 0) {
      let el = await get(name, nth)
      await until(() => {
        el = all(name)[nth] ?? el
        expect(el.hasAttribute('disabled'), `“${String(name)}” can be tapped`).toBe(false)
      })
      await act(async () => el.click())
    },
    /** Types over what a field has, a key at a time, and leaves it. */
    async type(name: Name, text: string, nth = 0) {
      const first = await field(name, nth)
      await act(async () => first.focus())
      await act(async () => setValue(first, text.slice(0, 1)))
      for (const ch of text.slice(1)) {
        await act(async () => {
          const el = all(name)[nth] as HTMLInputElement
          setValue(el, el.value + ch)
        })
      }
      await act(async () => first.blur())
    },
    /** A date or a time, which its picker sets in one go. */
    async pick(name: Name, value: string, nth = 0) {
      const el = await field(name, nth)
      await act(async () => setValue(el, value))
    },
    /** What a field holds now. */
    value: async (name: Name, nth = 0) => (await field(name, nth)).value,
    isOn: async (name: Name) => {
      const el = await get(name)
      return (el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed')) === 'true'
    },
    can: async (name: Name) => !(await get(name)).hasAttribute('disabled'),
    has: (name: Name) => all(name).length > 0,
    /** The text of the page, without sheets and toasts. */
    page: () => (host.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' '),
    /** The text of the sheet on top, or null when none is open. */
    sheet: () => [...document.querySelectorAll('#modal-root [role="dialog"]')].at(-1)?.textContent ?? null,
    /** What the toast says. */
    said: () => document.querySelector('#toast .toast-msg')?.textContent ?? '',
    at: () => host.querySelector('output')?.textContent,
    /** The connection is back, as the browser says. */
    online: () => act(async () => void window.dispatchEvent(new Event('online')))
  }
}

/** What every food call says without a connection. */
export const OFFLINE = 'Could not reach the server. Check your connection.'
/** What one says when the server broke. */
export const BROKE = 'Something went wrong. Try again.'
