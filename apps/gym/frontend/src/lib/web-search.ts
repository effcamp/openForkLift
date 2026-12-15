// Looking an exercise up on the web (#163): the app has no pictures of its own, so one tap opens
// Google in the phone's browser. Nothing is asked from inside the app and nothing is kept.
import type { Exercise } from '../types/model.ts'

/**
 * The Google search for an exercise, or null for one without a name. The catalogue's English name
 * whatever the app's language, since that is what most guides and videos are written under; your
 * own exercise goes by the name you gave it.
 */
export function exerciseSearchUrl(ex: Pick<Exercise, 'n'> | null | undefined): string | null {
  const name = (ex?.n ?? '').trim().replace(/\s+/g, ' ')
  return name ? 'https://www.google.com/search?q=' + encodeURIComponent(name + ' exercise form') : null
}
