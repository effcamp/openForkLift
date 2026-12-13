import Capacitor
import Foundation
import WebKit

/**
 * Which openNutrition server this iPhone talks to. The shell (mobile/shell) asks for it on the
 * first start, checks it answers like an openNutrition server (/api/v1/health), and saves it here,
 * in UserDefaults, before it navigates there.
 *
 * It is also the web view's gatekeeper: Capacitor asks every plugin about a navigation before its
 * own rules (shouldOverrideLoad), and this one lets the saved server's origin load inside the app.
 * Any other web address the page opens at the top level goes to Safari, as Capacitor does by
 * default, so no other site ever runs with the native plugins in reach. Local pages of the shell
 * (capacitor://localhost) are not this plugin's business.
 */
@objc(OnServerPlugin)
public class OnServerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OnServerPlugin"
    public let jsName = "OnServer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    static let key = "openNutrition.serverURL"
    /// Saved instead of an address: no server at all, the app's own database on this phone.
    static let local = "local"

    /// "Use on this phone only" was chosen.
    static var isLocal: Bool {
        UserDefaults.standard.string(forKey: key) == local
    }

    /// The saved server: an origin only (scheme, host, port), never a path.
    static var saved: URL? {
        guard let s = UserDefaults.standard.string(forKey: key), s != local, let url = URL(string: s), url.host != nil else { return nil }
        return url
    }

    /**
     * A host on the person's own network, the only kind that may be plain http:// (the same rule as
     * isLocalHost in mobile/shell/server.ts and the Android app): localhost, a name without a dot,
     * *.local, a private IPv4 address (Tailscale's range included), or an IPv6 loopback,
     * unique-local or link-local one.
     */
    static func isLocalHost(_ host: String) -> Bool {
        var h = host.lowercased()
        if h.hasPrefix("[") { h.removeFirst() }
        if h.hasSuffix("]") { h.removeLast() }
        if h == "localhost" || h.hasSuffix(".local") || h.hasSuffix(".localhost") { return true }
        if h.range(of: #"^\d{1,3}(\.\d{1,3}){3}$"#, options: .regularExpression) != nil {
            return h.range(of: #"^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)"#, options: .regularExpression) != nil
        }
        if h.contains(":") {
            return h == "::1" || h.range(of: #"^(f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)"#, options: .regularExpression) != nil
        }
        return !h.contains(".")
    }

    @objc func get(_ call: CAPPluginCall) {
        var result: [String: Any] = ["shell": bridge?.config.localURL.absoluteString ?? "capacitor://localhost"]
        if let url = OnServerPlugin.saved { result["url"] = url.absoluteString }
        result["local"] = OnServerPlugin.isLocal
        result["canLocal"] = OnRouter.hasLocalApp
        result["platform"] = "ios"
        let info = Bundle.main.infoDictionary
        result["version"] = info?["CFBundleShortVersionString"] as? String ?? ""
        result["build"] = info?["CFBundleVersion"] as? String ?? ""
        call.resolve(result)
    }

    @objc func set(_ call: CAPPluginCall) {
        if call.getString("url") == OnServerPlugin.local {
            guard OnRouter.hasLocalApp else {
                call.reject("this build has no on-phone app", "unavailable")
                return
            }
            // no server, so no other origin is let into the app (shouldOverrideLoad)
            UserDefaults.standard.set(OnServerPlugin.local, forKey: OnServerPlugin.key)
            call.resolve()
            return
        }
        guard let s = call.getString("url"), let url = URL(string: s),
              let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http", let host = url.host else {
            call.reject("not a server address", "invalid")
            return
        }
        if scheme == "http" && !OnServerPlugin.isLocalHost(host) {
            call.reject("plain http only on the home network", "insecure")
            return
        }
        UserDefaults.standard.set(OnServerPlugin.origin(of: url), forKey: OnServerPlugin.key)
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        UserDefaults.standard.removeObject(forKey: OnServerPlugin.key)
        call.resolve()
    }

    static func origin(of url: URL) -> String {
        var c = URLComponents()
        c.scheme = url.scheme?.lowercased()
        c.host = url.host?.lowercased()
        // the default port is no port: https://host:443 and https://host are the same server
        if let port = url.port, !(c.scheme == "https" && port == 443), !(c.scheme == "http" && port == 80) { c.port = port }
        return c.url?.absoluteString ?? url.absoluteString
    }

    /// true cancels, false allows, nil leaves it to Capacitor (Safari for other sites).
    @objc override public func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https", let saved = OnServerPlugin.saved else { return nil }
        if OnServerPlugin.origin(of: url) == OnServerPlugin.origin(of: saved) { return false }
        return nil
    }
}
