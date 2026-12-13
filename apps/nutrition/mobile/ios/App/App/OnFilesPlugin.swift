import Capacitor
import Foundation
import UIKit

/**
 * Hands a file the app made (an export, a backup) to the iPhone's share sheet, from where the
 * person saves it to Files, a cloud drive or sends it on (the Android app's OnFilesPlugin, same
 * method). In a browser these are plain downloads; a web view has no downloads of its own.
 *
 * save({ name, mime, data }): data is the file's bytes in base64.
 */
@objc(OnFilesPlugin)
public class OnFilesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OnFilesPlugin"
    public let jsName = "OnFiles"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
    ]

    @objc func save(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? "opennutrition-export"
        guard let b64 = call.getString("data"), let bytes = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            call.reject("no data", "invalid")
            return
        }
        // a file name, never a path
        var safe = name.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
        if safe.isEmpty || safe.hasPrefix(".") { safe = "opennutrition-export" }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("exports", isDirectory: true)
        let file = dir.appendingPathComponent(safe)
        do {
            try? FileManager.default.removeItem(at: dir)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try bytes.write(to: file, options: .atomic)
        } catch {
            call.reject("The file could not be saved", "failed")
            return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController else {
                call.reject("The file could not be saved", "failed")
                return
            }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, completed, _, _ in
                call.resolve(["shared": completed])
            }
            if let pop = sheet.popoverPresentationController {
                pop.sourceView = host.view
                pop.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
                pop.permittedArrowDirections = []
            }
            host.present(sheet, animated: true)
        }
    }
}
