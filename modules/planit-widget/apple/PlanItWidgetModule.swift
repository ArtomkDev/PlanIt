import ActivityKit
import CryptoKit
import ExpoModulesCore
import Foundation
import Security
import WidgetKit

private let group = "group.com.artomk.planit.widgets"
private let tipKey = "planit.widget.scheduleTipDismissed"
private let accessQuery: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrAccessGroup as String: group,
    kSecAttrService as String: "PlanItWidgetCloud",
    kSecAttrAccount as String: "access.v1",
]

func classPushAccess(scope: String) -> (url: URL, uid: String, deviceId: String, token: String)? {
    var query = accessQuery
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
          let data = result as? Data,
          let saved = try? JSONDecoder().decode([String: String].self, from: data),
          saved["scope"] == scope, let uid = saved["uid"], let device = saved["deviceId"],
          let token = saved["token"], let project = saved["projectId"],
          let url = URL(string: "https://europe-west1-\(project).cloudfunctions.net/iosWidgetCloud") else { return nil }
    return (url, uid, device, token)
}

private func digest(_ value: String) -> String {
    SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
}

private func clearCache() {
    guard let defaults = UserDefaults(suiteName: group) else { return }
    for key in defaults.dictionaryRepresentation().keys where key.hasPrefix("widget.remote.") {
        defaults.removeObject(forKey: key)
    }
}

private func prepareAccess(project: String, uid: String, device: String) throws -> String {
    let scope = digest(project + "/" + uid)
    var query = accessQuery
    query[kSecReturnData as String] = true
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecSuccess, let data = item as? Data,
       let saved = try? JSONDecoder().decode([String: String].self, from: data),
       saved["scope"] == scope, saved["deviceId"] == device, let key = saved["token"] {
        return digest(key)
    }
    guard status == errSecItemNotFound || status == errSecSuccess else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }

    clearCache()
    let key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0).base64EncodedString() }
    let data = try JSONEncoder().encode([
        "scope": scope, "uid": uid, "deviceId": device, "projectId": project, "token": key,
    ])
    let attributes: [String: Any] = [
        kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        kSecValueData as String: data,
    ]
    let result = status == errSecSuccess
        ? SecItemUpdate(accessQuery as CFDictionary, attributes as CFDictionary)
        : SecItemAdd(accessQuery.merging(attributes) { _, value in value } as CFDictionary, nil)
    guard result == errSecSuccess else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(result))
    }
    return digest(key)
}

public class PlanItWidgetModule: Module {
    public func definition() -> ModuleDefinition {
        Name("PlanItWidget")

        AsyncFunction("openCalendarEvent") { (title: String, start: Double, end: Double) async -> Bool in
            guard #available(iOS 17.0, *) else { return false }
            return await MainActor.run {
                guard let parent = self.appContext?.utilities?.currentViewController() else { return false }
                return PlanEventEditor.shared.present(from: parent, title: title, start: start, end: end)
            }
        }

        OnCreate {
            Task { await FocusActivityScheduler.shared.endExpired() }
        }

        OnAppEntersForeground {
            Task { await FocusActivityScheduler.shared.endExpired() }
        }

        AsyncFunction("syncFocus") { (json: String?) async throws in
            try await FocusActivityScheduler.shared.sync(json)
        }

        AsyncFunction("syncLiveClasses") { (json: String?) async throws -> String? in
            let scheduled = try await ClassActivityScheduler.shared.sync(json)
            if #available(iOS 17.2, *) { await ClassActivityPush.shared.publish() }
            return scheduled
        }

        AsyncFunction("configureClassPush") { (scope: String, id: String, lang: String, clock: Bool, enabled: Bool) async in
            if #available(iOS 17.2, *) {
                await ClassActivityPush.shared.configure(scope: scope, scheduleId: id, lang: lang,
                                                         is24Hour: clock, enabled: enabled)
            }
        }

        AsyncFunction("shouldShowScheduleTip") { () async throws -> Bool in
            guard !UserDefaults.standard.bool(forKey: tipKey) else { return false }
            let widgets: [WidgetInfo] = try await withCheckedThrowingContinuation { continuation in
                WidgetCenter.shared.getCurrentConfigurations { continuation.resume(with: $0) }
            }
            return widgets.contains { $0.kind == "PlanItAgenda" }
        }

        Function("dismissScheduleTip") {
            UserDefaults.standard.set(true, forKey: tipKey)
        }

        Function("accountScope") { (project: String, uid: String) in
            digest(project + "/" + uid)
        }

        Function("prepareAccess") { (project: String, uid: String, device: String) throws -> String in
            try prepareAccess(project: project, uid: uid, device: device)
        }

        Function("accessReady") { (scope: String) in
            UserDefaults(suiteName: group)?.removeObject(forKey: "widget.remote.revoked." + scope)
            UserDefaults(suiteName: group)?.set(true, forKey: "widget.remote.ready." + scope)
            if #available(iOS 17.2, *) { Task { @MainActor in ClassActivityPush.shared.publish(force: true) } }
            WidgetCenter.shared.reloadTimelines(ofKind: "PlanItAgenda")
            WidgetCenter.shared.reloadTimelines(ofKind: "PlanItStudy")
        }

        Function("clearAccess") {
            if #available(iOS 17.2, *) { Task { @MainActor in ClassActivityPush.shared.clear() } }
            SecItemDelete(accessQuery as CFDictionary)
            clearCache()
        }
    }
}
