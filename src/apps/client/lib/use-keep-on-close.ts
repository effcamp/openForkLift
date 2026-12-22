import { useEffect, useRef } from 'react'

/**
 * Keeps what was typed on a sheet however it closes: swiped away, Back, the backdrop, not only with its
 * Save. `draft` is everything that can be changed on it; left as it was opened, nothing is saved.
 *
 * Answers `leave`, for the buttons that already did what they say (Save, Remove): nothing is saved after it.
 */
export function useKeepOnClose(draft: unknown, save: () => void): () => void {
  const now = JSON.stringify(draft)
  const opened = useRef(now)
  const left = useRef(false)
  // The latest draft's save, for the clean-up below to run once the sheet has gone.
  const keep = useRef(() => {})
  useEffect(() => {
    keep.current = () => {
      if (left.current || now === opened.current) return
      left.current = true
      save()
    }
  })
  useEffect(() => () => keep.current(), [keep])
  return () => {
    left.current = true
  }
}
