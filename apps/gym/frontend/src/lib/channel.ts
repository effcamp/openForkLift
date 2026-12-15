// Where this copy of the app came from, which decides who installs its updates:
//   'sideload' the APK built from this repository: whoever installed it updates it
//   'play'     Google Play, which updates it
//   'fdroid'   F-Droid, which builds it from source and updates it. Nothing from Google Play
//              services in it: no Wear OS link, and the check-in scanner is the browser's
//   'appstore' the iPhone app, updated by the App Store
//   'web'      the browser, updated with its server
// Android says which build it is (ChannelPlugin.java, the build flavour). An APK from before the
// plugin existed is a sideloaded one: the Play build never shipped without it.
import { MOBILE } from './mobile.ts'

const NATIVE = new Set(['play', 'fdroid'])

/** Where this build came from: 'play', 'fdroid', 'sideload', 'appstore' or 'web'. */
interface ChannelInfo {
  channel: string
  httpsOnly?: boolean
}
let infoP: Promise<ChannelInfo> | null = null
function channelInfo(): Promise<ChannelInfo> {
  return (
    infoP ||
    (infoP = (async () => {
      if (!MOBILE) return { channel: 'web', httpsOnly: false }
      const { Capacitor, registerPlugin } = await import('@capacitor/core')
      const platform = Capacitor.getPlatform()
      if (platform === 'ios') return { channel: 'appstore' }
      if (platform !== 'android') return { channel: 'web' }
      try {
        const r = await registerPlugin<{ get(): Promise<{ channel?: string; debug?: boolean } | null> }>(
          'Channel'
        ).get()
        const channel = r?.channel && NATIVE.has(r.channel) ? r.channel : 'sideload'
        return { channel, httpsOnly: r?.debug === false }
      } catch {
        return { channel: 'sideload', httpsOnly: false }
      }
    })().catch(() => ({ channel: 'web' })))
  )
}

export async function getChannel(): Promise<string> {
  return (await channelInfo()).channel
}

/** Whether this is a release APK (BuildConfig.DEBUG false), which pairs with https:// servers
 *  only (lib/remote.ts, res/xml/network_security_config.xml). A debug APK, the browser and the
 *  mobile bundle in a dev browser are not held to it. */
export async function httpsOnlyBuild(): Promise<boolean> {
  return (await channelInfo()).httpsOnly === true
}
