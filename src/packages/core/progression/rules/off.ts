import type { ProgressionRule } from '../types.ts'

export const off: ProgressionRule = {
  id: 'off',
  name: 'No automatic progression',
  description: 'Targets stay where you set them.',
  modes: ['reps', 'time', 'cardio'],
  next: ({ policy }) => ({ policy, kind: 'off' })
}
