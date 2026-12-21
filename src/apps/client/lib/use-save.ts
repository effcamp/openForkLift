import { useRef } from 'react'
import { useMutation, type UseMutationOptions } from '@tanstack/react-query'
import type { ApiError } from './api.ts'

/**
 * useMutation for a button that saves: `busy` disables it, and a second tap does nothing until the
 * first one is answered and `onSuccess` is done. `busy` alone lets a fast one through, because Query
 * tells the screen a moment after the tap.
 *
 * What the save sends goes in as its input, since the callbacks are those of the last render, and
 * they run also when the screen or the sheet is gone by then.
 */
export function useSave<Data, Err = ApiError, Input = void>(options: UseMutationOptions<Data, Err, Input>) {
  const running = useRef(false)
  const { mutateAsync, isPending, error } = useMutation(options)
  const save = (input: Input): void => {
    if (running.current) return
    running.current = true
    const release = () => {
      running.current = false
    }
    mutateAsync(input).then(release, release)
  }
  return { save, busy: isPending, error }
}
