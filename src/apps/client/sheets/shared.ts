import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import type { State } from '@forklift/core/model'

export const S = () => useStore.getState().S
export const update: (fn: (s: State) => void, push?: boolean) => void = (fn, push) =>
  useStore.getState().update(fn, push)
export const ui = () => useUI.getState()
export const toast = (m: string) => ui().toast(m)
export const snd = () => S().sound
