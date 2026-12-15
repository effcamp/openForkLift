// Opens this app's page in the phone's system settings (notifications, permissions), for a switch
// the app can't turn on by itself. The Android app only (AppSettingsPlugin.java); false elsewhere
// or when it could not be opened.
import { MOBILE } from './mobile.ts'

export async function openAppSettings(): Promise<boolean> {
  if (!MOBILE) return false
  try {
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    if (Capacitor.getPlatform() !== 'android') return false
    await registerPlugin<{ open(): Promise<void> }>('AppSettings').open()

    return true
  } catch {
    return false
  }
}
