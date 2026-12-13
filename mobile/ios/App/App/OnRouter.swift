import Capacitor
import Foundation

/**
 * Which bundled file answers an address of the app's own origin (capacitor://localhost), the same
 * rules as the Android app's OnWebViewClient.localPath.
 *
 * The on-phone app ("Use on this phone only", local/README.md) is a static export, one .html per
 * page, next to the server picker in App.app/public. Capacitor's own router answers every address
 * without a file extension with the picker's index.html, so the address is turned into the file
 * that belongs to it first:
 *   /                    the app's start page while the phone runs on its own (else the picker;
 *                        /index.html is always the picker)
 *   /settings/general    /settings/general.html
 *   /recipes/<any id>    /recipes/_.html and its data files: one exported page for every recipe
 * Anything else falls through to Capacitor's router unchanged.
 */
struct OnRouter: Router {
    var basePath: String = ""

    static let appIndex = "/app-index.html"

    /// Was this build made with the on-phone app in it?
    static var hasLocalApp: Bool {
        let pub = Bundle.main.bundlePath + "/public"
        return isFile(pub + appIndex) && isFile(pub + "/local/w/worker.js")
    }

    private static func isFile(_ path: String) -> Bool {
        var dir: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &dir) && !dir.boolValue
    }

    private func exists(_ path: String) -> Bool {
        OnRouter.isFile(basePath + path)
    }

    private static func hasExtension(_ path: String) -> Bool {
        let last = path.split(separator: "/", omittingEmptySubsequences: false).last ?? ""
        return last.contains(".")
    }

    /// The file to serve for this path, or nil to leave it to Capacitor.
    func localPath(_ path: String) -> String? {
        if path.isEmpty || path == "/" {
            return OnServerPlugin.isLocal && OnRouter.hasLocalApp ? OnRouter.appIndex : nil
        }
        if path.contains("..") { return nil }
        if exists(path) { return nil }
        if !OnRouter.hasExtension(path) && exists(path + ".html") { return path + ".html" }
        let prefix = "/recipes/"
        if path.hasPrefix(prefix) {
            let rest = String(path.dropFirst(prefix.count))
            let cut = rest.firstIndex(where: { $0 == "/" || $0 == "." }) ?? rest.endIndex
            let id = rest[rest.startIndex..<cut]
            if !id.isEmpty && id != "_" {
                let alt = prefix + "_" + rest[cut...]
                if exists(alt) { return alt }
                if !OnRouter.hasExtension(alt) && exists(alt + ".html") { return alt + ".html" }
            }
        }
        return nil
    }

    func route(for path: String) -> String {
        if let file = localPath(path) { return basePath + file }
        var fallback = CapacitorRouter()
        fallback.basePath = basePath
        return fallback.route(for: path)
    }
}
