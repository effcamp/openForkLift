// What went wrong with food, in words a person can read. Nutrition's own messages are English and
// meant for developers, so the app says what happened in its own. The tRPC client puts these on
// every error of a `food.*` call (lib/trpc.ts), so a screen shows `error.message` as it is.
import { t } from './i18n-core.ts'
import type { ApiError } from './api.ts'

export function foodMessage(e: ApiError): string {
  const { status, code } = e
  // No answer, or none from the server: lib/api.ts has said which in the app's words.
  if (!status) return code && e.message ? e.message : t('Could not reach the server. Check your connection.')
  if (code === 'cf-access') return e.message
  if (status === 401) return t('Sign in again to see your food.')
  // A server from before these calls has no such procedure: a 404 without nutrition's code.
  if (status === 503 || (status === 404 && (!code || code === 'no-trpc')))
    return t('The food diary is not available on this server yet.')
  if (status === 404) return t('That is not there any more.')
  if (status < 500 && (code || status === 400))
    return t('The server did not take that. Check the amount and try again.')
  return t('Something went wrong. Try again.')
}
