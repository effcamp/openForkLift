// Whether this is a release or a debug APK, as Android says it (BuildInfoPlugin.java).
import { MOBILE } from './mobile.ts'

let debug: Promise<boolean | null> | null = null

/** Null when nobody can say: a browser, or an app without the plugin. */
async function ask(): Promise<boolean | null> {
  if (!MOBILE) return null
  try {
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    if (Capacitor.getPlatform() !== 'android') return null
    const r = await registerPlugin<{ get(): Promise<{ debug?: boolean } | null> }>('BuildInfo').get()
    return r?.debug ?? null
  } catch {
    return null
  }
}
const asked = () => (debug ??= ask())

/** Whether this is a release APK (BuildConfig.DEBUG false), which pairs with https:// servers
 *  only (lib/remote.ts, res/xml/network_security_config.xml). A debug APK, the browser and the
 *  mobile bundle in a dev browser are not held to it. */
export const httpsOnlyBuild = async (): Promise<boolean> => (await asked()) === false

/** Whether this is surely a debug APK. */
export const debugBuild = async (): Promise<boolean> => (await asked()) === true
