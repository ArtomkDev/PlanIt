import Foundation
import Security
import WidgetKit

private let group = "group.com.artomk.planit.widgets"

private struct WidgetAccess: Decodable {
    let scope, uid, projectId, deviceId, token: String

    static func load(scope: String) -> Self? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccessGroup as String: group,
            kSecAttrService as String: "PlanItWidgetCloud",
            kSecAttrAccount as String: "access.v1",
            kSecReturnData as String: true,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data, let access = try? JSONDecoder().decode(Self.self, from: data),
              access.scope == scope else { return nil }
        return access
    }

    func request(_ fields: [String: Any]) async throws -> (Data, Int) {
        let url = URL(string: "https://europe-west1-\(projectId).cloudfunctions.net/iosWidgetCloud")!
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: fields.merging([
            "uid": uid, "deviceId": deviceId,
        ]) { _, value in value })
        let (data, response) = try await URLSession.shared.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}

private final class RemoteSchedule: Decodable {
    let version: Int
    let deleted: Bool?
    let cycle: WidgetSchedule?

    static func key(_ scope: String, _ local: WidgetSchedule) -> String {
        "widget.remote.\(scope).\(local.locale).\(local.scheduleId)"
    }

    private static let snapshots: NSCache<NSData, RemoteSchedule> = {
        let cache = NSCache<NSData, RemoteSchedule>()
        cache.countLimit = 2
        return cache
    }()

    static func load(_ key: String) -> RemoteSchedule? {
        guard let data = WidgetSchedule.defaults?.data(forKey: key) else { return nil }
        if let cached = snapshots.object(forKey: data as NSData) { return cached }
        guard let remote = try? JSONDecoder().decode(RemoteSchedule.self, from: data) else { return nil }
        snapshots.setObject(remote, forKey: data as NSData)
        return remote
    }
}

actor WidgetCloud {
    static let shared = WidgetCloud()
    private var inFlight: [String: Task<Void, Never>] = [:]

    static func cached(_ local: WidgetSchedule, scope: String?) -> WidgetSchedule? {
        guard let scope else { return local }
        if WidgetSchedule.defaults?.bool(forKey: "widget.remote.revoked." + scope) == true { return nil }
        // Unsent edits have no cloudVersion. They always take precedence over a server copy.
        guard let version = local.cloudVersion,
              let remote = RemoteSchedule.load(RemoteSchedule.key(scope, local)),
              remote.version >= version else { return local }
        if remote.deleted == true { return nil }
        guard remote.version > version, var cycle = remote.cycle else { return local }
        cycle.is24Hour = local.is24Hour
        cycle.autoSelectDay = local.autoSelectDay
        cycle.widgetStyle = local.widgetStyle
        cycle.assistant = local.assistant
        return cycle
    }

    func refresh(root: WidgetSchedule?, scheduleID: String?) async -> Bool {
        guard let root, let scope = root.cloudScope,
              let local = root.selected(id: scheduleID), let version = local.cloudVersion else { return false }
        let key = RemoteSchedule.key(scope, local)
        if let task = inFlight[key] {
            await task.value
            return true
        }
        guard let defaults = WidgetSchedule.defaults,
              defaults.bool(forKey: "widget.remote.ready." + scope),
              !defaults.bool(forKey: "widget.remote.revoked." + scope),
              let access = WidgetAccess.load(scope: scope) else { return true }
        let task = Task {
            let known = max(version, RemoteSchedule.load(key)?.version ?? 0)
            var fields: [String: Any] = [
                "action": "read", "scheduleId": local.scheduleId, "version": known,
                "lang": local.locale.hasPrefix("uk") ? "uk" : "en",
            ]
            #if compiler(>=6.2)
            if #available(iOS 26.0, *), let info = await WidgetCenter.shared.currentPushInfo,
               let widgets = try? await WidgetCenter.shared.currentConfigurations() {
                fields["subscription"] = AgendaPushHandler.subscription(info, widgets, root)
            }
            #endif
            // A timeout or offline device leaves both the local cycle and the last cloud copy intact.
            guard let (data, status) = try? await access.request(fields),
                  let current = WidgetSchedule.read(), current.cloudScope == scope,
                  WidgetAccess.load(scope: scope)?.token == access.token else { return }
            if (status == 401 || status == 403),
               let failure = try? JSONDecoder().decode([String: String].self, from: data),
               ["invalid_key", "revoked"].contains(failure["error"] ?? "") {
                let revoked = "widget.remote.revoked." + scope
                if !defaults.bool(forKey: revoked) {
                    defaults.set(true, forKey: revoked)
                    WidgetCenter.shared.reloadAllTimelines()
                }
                return
            }
            guard status == 200, let active = current.selected(id: local.scheduleId),
                  let activeVersion = active.cloudVersion, active.locale == local.locale,
                  let response = try? JSONDecoder().decode(RemoteSchedule.self, from: data),
                  response.version >= max(known, activeVersion),
                  response.version >= (RemoteSchedule.load(key)?.version ?? 0) else { return }
            if response.deleted == true {
                defaults.set(data, forKey: key)
            } else if response.version > activeVersion, let cycle = response.cycle,
                      cycle.scheduleId == local.scheduleId, cycle.locale == local.locale,
                      ScheduleTimeline(cycle) != nil {
                defaults.set(data, forKey: key)
            }
        }
        inFlight[key] = task
        await task.value
        inFlight[key] = nil
        return true
    }
}

#if compiler(>=6.2)
@available(iOS 26.0, *)
struct AgendaPushHandler: WidgetPushHandler {
    static func subscription(_ info: WidgetPushInfo, _ widgets: [WidgetInfo], _ root: WidgetSchedule) -> [String: Any] {
        let ids = widgets.filter { $0.kind == "PlanItAgenda" }.compactMap { widget -> String? in
            let intent = widget.widgetConfigurationIntent(of: AgendaConfiguration.self)
            return root.selected(id: intent?.schedule?.scheduleID)?.scheduleId
        }
        return [
            "token": info.token.map { String(format: "%02x", $0) }.joined(),
            "sandbox": _isDebugAssertConfiguration(),
            "scheduleIds": Array(Set(ids)).sorted(),
        ]
    }

    func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
        guard let root = WidgetSchedule.read(), let scope = root.cloudScope,
              let access = WidgetAccess.load(scope: scope) else { return }
        let subscription = Self.subscription(pushInfo, widgets, root)
        Task {
            _ = try? await access.request(["action": "subscribe", "subscription": subscription])
        }
    }
}
#endif
