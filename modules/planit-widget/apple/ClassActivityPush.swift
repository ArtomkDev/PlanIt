import ActivityKit
import CryptoKit
import ExpoModulesCore
import Foundation
import UIKit
import UserNotifications

// A push-to-start can launch iOS without loading the React Native screen.
public class ClassActivityAppDelegateSubscriber: ExpoAppDelegateSubscriber {
    public func application(_ application: UIApplication,
                            didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        if #available(iOS 17.2, *) {
            Task { @MainActor in ClassActivityPush.shared.observe() }
        }
        return true
    }
}

@available(iOS 17.2, *)
@MainActor
final class ClassActivityPush {
    static let shared = ClassActivityPush()
    private typealias Card = Activity<ClassActivityAttributes>
    private let settingsKey = "planit.classPush.v1"
    private var observing = false
    private var watchers: [String: Task<Void, Never>] = [:]
    private var publisher: Task<Void, Never>?
    private var changed = false
    private var lastSent: Data?
    private var configuration = 0
    private var retry: Task<Void, Never>?
    private var attempts = 0

    func observe() {
        guard !observing else { return }
        observing = true
        Task {
            for await _ in Card.pushToStartTokenUpdates { publish() }
        }
        Task {
            for await _ in ActivityAuthorizationInfo().activityEnablementUpdates { publish() }
        }
        Task {
            for await card in Card.activityUpdates {
                guard card.activityState != .ended && card.activityState != .dismissed else { continue }
                await retireOverlaps(with: card)
                watch(card)
                publish()
            }
        }
        publish()
    }

    private func retireOverlaps(with card: Card) async {
        let now = Date()
        let lesson = card.content.state.lesson
        guard card.activityState == .active, let scope = card.attributes.scope, lesson.interval.lowerBound <= now,
              now < lesson.interval.upperBound else { return }
        for other in Card.activities where other.id != card.id && other.attributes.scope == scope {
            guard other.activityState == .active || other.activityState == .stale else { continue }
            let previous = other.content.state.lesson
            guard previous.interval.lowerBound <= now else { continue }
            if now < previous.interval.upperBound && ClassActivityScheduler.prefersCard(other, card) {
                await card.end(nil, dismissalPolicy: .immediate)
                return
            }
            await other.end(nil, dismissalPolicy: .immediate)
        }
    }

    private func watch(_ card: Card) {
        guard watchers[card.id] == nil, card.activityState != .ended, card.activityState != .dismissed else { return }
        watchers[card.id] = Task {
            let tokens = Task {
                for await _ in card.pushTokenUpdates { publish() }
            }
            // A transition can change the lesson without changing the activity state or token.
            let content = Task {
                for await _ in card.contentUpdates { publish() }
            }
            defer {
                tokens.cancel()
                content.cancel()
                watchers.removeValue(forKey: card.id)
            }
            for await state in card.activityStateUpdates {
                if state == .active { await retireOverlaps(with: card) }
                publish()
                if state == .ended || state == .dismissed { break }
            }
        }
    }

    func configure(scope: String, scheduleId: String, lang: String, is24Hour: Bool, enabled: Bool) async {
        configuration += 1
        let revision = configuration
        let pending = enabled ? await UNUserNotificationCenter.current().pendingNotificationRequests() : []
        guard configuration == revision else { return }
        let reminders = pending.filter { $0.identifier.hasPrefix("lesson-reminder-") }
            .map { hex(Data(SHA256.hash(data: Data($0.identifier.utf8)))) }.sorted()
        UserDefaults.standard.set([
            "scope": scope, "scheduleId": scheduleId, "lang": lang,
            "is24Hour": is24Hour, "enabled": enabled, "reminders": reminders,
        ], forKey: settingsKey)
        attempts = 0
        observe()
        publish()
    }

    func clear() {
        configuration += 1
        retry?.cancel()
        UserDefaults.standard.removeObject(forKey: settingsKey)
        lastSent = nil
        changed = false
    }

    private func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    private func snapshot(_ settings: [String: Any], scope: String) -> [String: Any]? {
        guard settings["enabled"] as? Bool == true, ActivityAuthorizationInfo().areActivitiesEnabled else {
            return ["enabled": false]
        }
        var live = settings
        live.removeValue(forKey: "scope")
        if let token = Card.pushToStartToken {
            live["startToken"] = hex(token)
        } else if live["reminders"] == nil {
            return nil
        }
        live["zone"] = TimeZone.current.identifier
        live["inputToken"] = ProcessInfo.processInfo.isOperatingSystemAtLeast(.init(majorVersion: 18, minorVersion: 0, patchVersion: 0))
        #if DEBUG
        live["sandbox"] = true
        #else
        live["sandbox"] = false
        #endif
        let now = Date()
        let cards = Card.activities.sorted {
            let a = $0.content.state.lesson, b = $1.content.state.lesson
            if a.interval.lowerBound > now && b.interval.lowerBound > now && a.start != b.start {
                return a.start < b.start
            }
            return ClassActivityScheduler.prefersCard($0, $1)
        }
        for card in cards where card.attributes.scope == scope {
            guard card.activityState != .ended && card.activityState != .dismissed else { continue }
            watch(card)
            let lesson = card.content.state.lesson
            var info: [String: Any] = [
                "id": hex(Data(SHA256.hash(data: Data(lesson.url.utf8)))),
                "activityId": hex(Data(SHA256.hash(data: Data(card.id.utf8)))),
                "start": lesson.start, "end": lesson.end,
            ]
            if let startedAt = card.attributes.startedAt { info["startedAt"] = startedAt }
            if let token = card.pushToken { info["token"] = hex(token) }
            let slot = lesson.interval.lowerBound > now ? "pending" : "current"
            if live[slot] == nil { live[slot] = info }
        }
        return live
    }

    private func retryRegistration() {
        guard attempts < 3 else { return }
        attempts += 1
        retry?.cancel()
        retry = Task {
            do { try await Task.sleep(for: .seconds(attempts * 3)) } catch { return }
            publish()
        }
    }

    // Serialize rotations so a slow upload can never overwrite a newer token.
    func publish(force: Bool = false) {
        if force { lastSent = nil }
        changed = true
        guard publisher == nil else { return }
        publisher = Task {
            defer { publisher = nil }
            while changed && !Task.isCancelled {
                changed = false
                guard let settings = UserDefaults.standard.dictionary(forKey: settingsKey),
                      let scope = settings["scope"] as? String,
                      let access = classPushAccess(scope: scope),
                      let live = snapshot(settings, scope: scope) else { continue }
                do {
                    let data = try JSONSerialization.data(withJSONObject: [
                        "action": "live", "uid": access.uid, "deviceId": access.deviceId, "live": live,
                    ], options: .sortedKeys)
                    if lastSent == data { continue }
                    var request = URLRequest(url: access.url, timeoutInterval: 8)
                    request.httpMethod = "POST"
                    request.setValue("Bearer " + access.token, forHTTPHeaderField: "Authorization")
                    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                    request.httpBody = data
                    let (_, response) = try await URLSession.shared.data(for: request)
                    if (response as? HTTPURLResponse)?.statusCode == 200 && !Task.isCancelled {
                        lastSent = data
                        retry?.cancel()
                        attempts = 0
                    } else {
                        retryRegistration()
                    }
                } catch {
                    if !Task.isCancelled { retryRegistration() }
                }
            }
        }
    }
}
