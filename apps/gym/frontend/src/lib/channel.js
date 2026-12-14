// Where this copy of the app came from, which decides who installs its updates:
//   'sideload' the APK built from this repository: whoever installed it updates it
//   'play'     Google Play, which updates it
//   'fdroid'   F-Droid, which builds it from source and updates it. Nothing from Google Play
//              services in it: no Wear OS link, and the check-in scanner is the browser's
//   'offline'  openGym Offline: the F-Droid build without the INTERNET permission, its own package
//              next to the normal app. Nobody updates it from inside; lib/build-caps.js hides
//              everything that would need a network
//   'appstore' the iPhone app, updated by the App Store
//   'web'      the browser, updated with its server
// Android says which build it is (ChannelPlugin.java, the build flavour). An APK from before the
// plugin existed is a sideloaded one: the Play build never shipped without it.
import { MOBILE } from './mobile.js'
import { setOfflineBuild } from './build-caps.js'

const NATIVE = new Set(['play', 'fdroid', 'offline'])

let infoP = null
function channelInfo() {
  return infoP || (infoP = (async () => {
    if (!MOBILE) return { channel: 'web', httpsOnly: false }
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    const platform = Capacitor.getPlatform()
    if (platform === 'ios') return { channel: 'appstore' }
    if (platform !== 'android') return { channel: 'web' }
    try {
      const r = await registerPlugin('Channel').get()
      const channel = NATIVE.has(r?.channel) ? r.channel : 'sideload'
      return { channel, httpsOnly: r?.debug === false }
    } catch {
      return { channel: 'sideload', httpsOnly: false }
    }
  })().catch(() => ({ channel: 'web' })))
}

export async function getChannel() {
  return (await channelInfo()).channel
}

/** Whether this is a release APK (BuildConfig.DEBUG false), which pairs with https:// servers
 *  only (lib/remote.js, res/xml/network_security_config.xml). A debug APK, the browser and the
 *  mobile bundle in a dev browser are not held to it. */
export async function httpsOnlyBuild() {
  return (await channelInfo()).httpsOnly === true
}

/** Whether the native (ML Kit) barcode scanner is in this build. The F-Droid build and openGym
 *  Offline leave it out (closed source) and scan with the WebView's camera, like the browser
 *  (lib/scan.js). */
export async function nativeScanner() {
  if (!MOBILE) return false
  const c = await getChannel()
  return c !== 'fdroid' && c !== 'offline'
}

/** Asks the shell once which build this is and sets lib/build-caps.js from it. main.jsx waits
 *  for it (briefly) before the first render, so no screen ever shows a sync button first. */
export async function initBuildCaps() {
  if (!MOBILE) return false
  const offline = (await getChannel()) === 'offline'
  setOfflineBuild(offline)
  return offline
}

