// Looking an exercise up on the web (#163): the app has no pictures of its own, so one tap opens
// Google in the phone's browser. Nothing is asked from inside the app and nothing is kept.
import type { Exercise } from '@forklift/core/model'

/**
 * The Google search for an exercise, or null where there is no name to look up:
 * an exercise this app no longer knows only has a placeholder (exOr). The catalogue's English name
 * whatever the app's language, since that is what most guides and videos are written under; your
 * own exercise goes by the name you gave it.
 */
export function exerciseSearchUrl(ex: Pick<Exercise, 'n' | 'missing'> | null | undefined): string | null {
  if (ex?.missing) return null
  const name = (ex?.n ?? '').trim().replace(/\s+/g, ' ')
  return name ? 'https://www.google.com/search?q=' + encodeURIComponent(name + ' exercise form') : null
}
