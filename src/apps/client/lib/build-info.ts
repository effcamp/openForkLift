// Whether this is a release APK, as Android says it (BuildInfoPlugin.java).
import { MOBILE } from './mobile.ts'

let release: Promise<boolean> | null = null

async function ask(): Promise<boolean> {
  if (!MOBILE) return false
  try {
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    if (Capacitor.getPlatform() !== 'android') return false
    const r = await registerPlugin<{ get(): Promise<{ debug?: boolean } | null> }>('BuildInfo').get()
    return r?.debug === false
  } catch {
    return false
  }
}

/** Whether this is a release APK (BuildConfig.DEBUG false), which pairs with https:// servers
 *  only (lib/remote.ts, res/xml/network_security_config.xml). A debug APK, the browser and the
 *  mobile bundle in a dev browser are not held to it. */
export function httpsOnlyBuild(): Promise<boolean> {
  return (release ??= ask())
}
