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
            WidgetCenter.shared.reloadTimelines(ofKind: "PlanItAgenda")
        }

        Function("clearAccess") {
            SecItemDelete(accessQuery as CFDictionary)
            clearCache()
        }
    }
}
