import Capacitor
import Foundation
import HealthKit
import UIKit

/**
 * Apple Health, write only: what a diary day adds up to (energy, protein, carbohydrates, fat and
 * a few more) goes to Apple Health as one sample per value spanning that day, behind the switch in
 * Settings → iPhone app (src/lib/client/appleHealth.ts decides what and when).
 *
 * Each sample carries a sync identifier of its own ("opennutrition-<day>-<value>") and a newer
 * sync version on every write, so writing a day again replaces what Apple Health has for it
 * instead of adding to it, and removing a day finds exactly what openNutrition wrote. Nothing is
 * read back.
 */
@objc(OnHealthPlugin)
public class OnHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OnHealthPlugin"
    public let jsName = "OnHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveDay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeDay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
    ]

    private let store = HKHealthStore()

    /// The payload keys (appleHealth.ts HEALTH_FIELDS) and what they are in Apple Health.
    static let fields: [(key: String, id: HKQuantityTypeIdentifier, unit: HKUnit)] = [
        ("energy", .dietaryEnergyConsumed, .kilocalorie()),
        ("protein", .dietaryProtein, .gram()),
        ("carbohydrate", .dietaryCarbohydrates, .gram()),
        ("fat", .dietaryFatTotal, .gram()),
        ("saturatedFat", .dietaryFatSaturated, .gram()),
        ("sugars", .dietarySugar, .gram()),
        ("fibre", .dietaryFiber, .gram()),
        ("sodium", .dietarySodium, .gramUnit(with: .milli)),
        ("caffeine", .dietaryCaffeine, .gramUnit(with: .milli)),
        ("water", .dietaryWater, .literUnit(with: .milli)),
    ]

    private var types: [HKQuantityType] { OnHealthPlugin.fields.compactMap { HKQuantityType.quantityType(forIdentifier: $0.id) } }
    private var energy: HKQuantityType { HKQuantityType.quantityType(forIdentifier: .dietaryEnergyConsumed)! }

    /// Energy is what the switch is about; a person may still refuse single values in the dialog.
    private var granted: Bool { store.authorizationStatus(for: energy) == .sharingAuthorized }

    @objc func status(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["status": "unsupported", "granted": false])
            return
        }
        call.resolve(["status": "available", "granted": granted])
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else { call.resolve(["granted": false]); return }
        store.requestAuthorization(toShare: Set(types), read: []) { _, _ in
            call.resolve(["granted": self.granted])
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: "x-apple-health://") { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    /// { date: "YYYY-MM-DD", values: { energy: 2140, protein: 151, ... } }: the day as it is now.
    /// A value the day no longer has (the last entry with fibre deleted) is removed from Apple Health.
    @objc func saveDay(_ call: CAPPluginCall) {
        guard let date = call.getString("date"), let range = OnHealthPlugin.dayRange(date) else {
            call.reject("date must be YYYY-MM-DD", "invalid")
            return
        }
        let (start, end) = range
        let values = call.getObject("values") ?? [:]
        Task {
            do {
                guard self.granted else { throw HKError(.errorAuthorizationDenied) }
                var samples: [HKQuantitySample] = []
                var gone: [(HKQuantityType, String)] = []
                for f in OnHealthPlugin.fields {
                    guard let type = HKQuantityType.quantityType(forIdentifier: f.id) else { continue }
                    let id = OnHealthPlugin.syncId(date, f.key)
                    let raw = values[f.key]
                    guard let v = (raw as? NSNumber)?.doubleValue ?? (raw as? Double), v.isFinite, v > 0 else {
                        gone.append((type, id))
                        continue
                    }
                    // a value refused in the Health dialog is skipped, the others still go in
                    guard self.store.authorizationStatus(for: type) == .sharingAuthorized else { continue }
                    samples.append(HKQuantitySample(type: type, quantity: HKQuantity(unit: f.unit, doubleValue: v),
                                                    start: start, end: end, metadata: OnHealthPlugin.syncMetadata(id)))
                }
                if !samples.isEmpty { try await self.store.save(samples) }
                for (type, id) in gone where self.store.authorizationStatus(for: type) == .sharingAuthorized {
                    try await self.delete(type, ids: [id])
                }
                call.resolve(["saved": samples.count])
            } catch {
                self.fail(call, error)
            }
        }
    }

    /// { date }: everything openNutrition wrote for that day comes out of Apple Health.
    @objc func removeDay(_ call: CAPPluginCall) {
        guard let date = call.getString("date"), OnHealthPlugin.dayRange(date) != nil else {
            call.reject("date must be YYYY-MM-DD", "invalid")
            return
        }
        Task {
            do {
                for f in OnHealthPlugin.fields {
                    guard let type = HKQuantityType.quantityType(forIdentifier: f.id),
                          self.store.authorizationStatus(for: type) == .sharingAuthorized else { continue }
                    try await self.delete(type, ids: [OnHealthPlugin.syncId(date, f.key)])
                }
                call.resolve()
            } catch {
                self.fail(call, error)
            }
        }
    }

    static func syncId(_ date: String, _ key: String) -> String { "opennutrition-\(date)-\(key)" }

    /// Each write a newer version than the last, so Apple Health replaces the one it has.
    static func syncMetadata(_ id: String) -> [String: Any] {
        [HKMetadataKeySyncIdentifier: id, HKMetadataKeySyncVersion: NSNumber(value: Int64(Date().timeIntervalSince1970 * 1000))]
    }

    /// The local calendar day: midnight to midnight on this iPhone, like the diary.
    static func dayRange(_ date: String) -> (Date, Date)? {
        let parts = date.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var c = DateComponents()
        c.year = parts[0]; c.month = parts[1]; c.day = parts[2]
        let cal = Calendar.current
        guard let start = cal.date(from: c), let next = cal.date(byAdding: .day, value: 1, to: start) else { return nil }
        // Apple Health counts a sample in the day it starts; ending a second early keeps it there.
        return (start, next.addingTimeInterval(-1))
    }

    private func delete(_ type: HKObjectType, ids: [String]) async throws {
        let predicate = HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeySyncIdentifier, allowedValues: ids)
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            store.deleteObjects(of: type, predicate: predicate) { _, _, error in
                if let error = error { cont.resume(throwing: error) } else { cont.resume() }
            }
        }
    }

    private func fail(_ call: CAPPluginCall, _ error: Error) {
        if let hk = error as? HKError, hk.code == .errorAuthorizationDenied || hk.code == .errorAuthorizationNotDetermined {
            call.reject("Apple Health permission not granted", "permission")
        } else if !HKHealthStore.isHealthDataAvailable() {
            call.reject("Apple Health is not available", "unavailable")
        } else {
            call.reject(error.localizedDescription, "failed")
        }
    }
}
