import { useRef, type RefObject } from 'react'
import { useMutation, type UseMutationOptions } from '@tanstack/react-query'
import type { ApiError } from './api.ts'

/**
 * useMutation for a button that saves: `busy` disables it, and a second tap does nothing until the
 * first one is answered and `onSuccess` is done. `busy` alone lets a fast one through, because Query
 * tells the screen a moment after the tap. Buttons that wait for each other share `running`, a ref.
 *
 * What the save sends goes in as its input, since the callbacks are those of the last render, and
 * they run also when the screen or the sheet is gone by then.
 */
export function useSave<Data, Err = ApiError, Input = void>(
  options: UseMutationOptions<Data, Err, Input>,
  running?: RefObject<boolean>
) {
  const own = useRef(false)
  const turn = running ?? own
  const { mutateAsync, isPending } = useMutation(options)
  const save = (input: Input): void => {
    if (turn.current) return
    turn.current = true
    const release = () => {
      turn.current = false
    }
    mutateAsync(input).then(release, release)
  }
  return { save, busy: isPending }
}
