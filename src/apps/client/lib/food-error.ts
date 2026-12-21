// What went wrong with food, in words a person can read. Nutrition's own messages are English and
// meant for developers, so the app says what happened in its own. The tRPC client puts these on
// every error of a `food.*` call (lib/trpc.ts), so a screen shows `error.message` as it is.
import { t } from '@forklift/core/i18n'
import type { ApiError } from './api.ts'

/** A server from before these calls: a 404 that is not nutrition's own answer, which has a code. */
export const notServed = (e: { status?: number; code?: string }): boolean =>
  e.status === 404 && (!e.code || e.code === 'no-trpc')

export function foodMessage(e: ApiError): string {
  const { status, code } = e
  // No answer, or none from the server: lib/api.ts has said which in the app's words.
  if (!status) return code && e.message ? e.message : t('Could not reach the server. Check your connection.')
  if (code === 'cf-access') return e.message
  if (status === 401) return t('Sign in again to see your food.')
  if (code === 'app-old') return t('Update ForkLift to change this.')
  if (code === 'server-old') return t('Your server has to be updated before you can change this.')
  if (status === 503 || notServed(e)) return t('The food diary is not available on this server yet.')
  if (status === 404) return t('That is not there any more.')
  if (code === 'already_checked_in') return t('You already checked in today.')
  if (status < 500 && (code || status === 400))
    return t('The server did not take that. Check the amount and try again.')
  return t('Something went wrong. Try again.')
}
