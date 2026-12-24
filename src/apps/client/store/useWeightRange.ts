import { create } from 'zustand'

/** The days shown on the body weight card, 0 for all: one choice for Home and Stats, until the app is closed. */
export const useWeightRange = create<{ range: number; setRange: (range: number) => void }>()(set => ({
  range: 90,
  setRange: range => set({ range })
}))
