// Browser side of passkeys: the WebAuthn prompts, wrapped around the server's two-step routes.
import { browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'
import { api } from './api'
import { isNativeApp } from './native'

// Not in the iPhone app: a web view may only use passkeys for the domains the app itself lists
// (Associated Domains), and a self-hosted server is never one of them, so the app signs in with
// the password (docs/APP_STORES.md, "Passkeys").
export const passkeysSupported = () => typeof window !== 'undefined' && !isNativeApp() && browserSupportsWebAuthn()

/** The person closed the prompt or the device said no: not an error worth a red banner. */
export const passkeyCancelled = (e: unknown) => e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError')

/** One passkey tap, not yet used: signs in, or proves the owner is here (deleting a passkey-only account). */
export async function passkeyAssertion() {
  const { cid, options } = await api<{ cid: string; options: PublicKeyCredentialRequestOptionsJSON }>('/api/v1/auth/passkey/options', { body: {} })
  const credential = await startAuthentication({ optionsJSON: options })
  return { cid, credential }
}

export async function signInWithPasskey() {
  return api('/api/v1/auth/passkey', { body: await passkeyAssertion() })
}

export async function signUpWithPasskey(email: string, displayName: string, locale: string, invite?: string) {
  const { cid, options } = await api<{ cid: string; options: PublicKeyCredentialCreationOptionsJSON }>('/api/v1/auth/passkey/register/options', { body: { email, displayName, locale, ...(invite ? { invite } : {}) } })
  const credential = await startRegistration({ optionsJSON: options })
  return api('/api/v1/auth/passkey/register', { body: { cid, credential } })
}

export async function addPasskey(name?: string) {
  const { cid, options } = await api<{ cid: string; options: PublicKeyCredentialCreationOptionsJSON }>('/api/v1/me/passkeys/options', { body: {} })
  const credential = await startRegistration({ optionsJSON: options })
  return api('/api/v1/me/passkeys', { body: { cid, credential, name } })
}

/** "Chrome on Android" style default name for a new passkey, so the list tells them apart. */
export function deviceLabel(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  return [br, os].filter(Boolean).join(' · ') || 'Passkey'
}
