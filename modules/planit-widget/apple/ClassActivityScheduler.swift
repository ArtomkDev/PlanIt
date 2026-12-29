import ActivityKit
import Foundation
import UIKit

@MainActor
final class ClassActivityScheduler {
    static let shared = ClassActivityScheduler()
    private typealias Card = Activity<ClassActivityAttributes>
    private typealias Lesson = ClassActivityAttributes.Lesson
    private struct Plan: Decodable {
        let classes: [Lesson]
        let scope: String?
        let timeLeft, startsIn, ended, sound: String
    }

    private var boundary: Task<Void, Never>?
    private var revision = 0

    func sync(_ json: String?) async throws -> String? {
        let plan = try json.map { try JSONDecoder().decode(Plan.self, from: Data($0.utf8)) }
        revision += 1
        let version = revision
        boundary?.cancel()
        boundary = nil
        guard let plan, ActivityAuthorizationInfo().areActivitiesEnabled else {
            for card in Card.activities where version == revision {
                await card.end(nil, dismissalPolicy: .immediate)
            }
            return nil
        }
        return await refresh(plan, version: version)
    }

    private func refresh(_ plan: Plan, version: Int) async -> String? {
        guard version == revision, !Task.isCancelled else { return nil }
        let now = Date()
        func content(for lesson: Lesson) -> ActivityContent<ClassActivityAttributes.ContentState> {
            let state = ClassActivityAttributes.ContentState(lesson: lesson, timeLeft: lesson.isBreak ? plan.startsIn : plan.timeLeft,
                                                             ended: plan.ended)
            return ActivityContent(state: state, staleDate: lesson.interval.upperBound)
        }
        let current = plan.classes.filter { $0.interval.lowerBound <= now && now < $0.interval.upperBound }
            .min(by: Self.precedes)
        // A scheduled card always alerts at its start. Only schedule classes.
        let next = plan.classes.filter { !$0.isBreak && $0.interval.lowerBound > now }.min {
            $0.start == $1.start ? Self.precedes($0, $1) : $0.start < $1.start
        }
        let cards = Card.activities.filter { $0.activityState != .ended && $0.activityState != .dismissed }
            .sorted(by: Self.prefersCard)
        let started = cards.filter { $0.attributes.scope == plan.scope && $0.content.state.lesson.interval.lowerBound <= now }
        // Prefer the scheduled class. Otherwise keep the current activity across consecutive intervals,
        // including when iOS allows a background update but won't allow a new request.
        let active = current.flatMap { lesson in
            started.first { $0.content.state.lesson.url == lesson.url }
                ?? started.first { card in
                    let previous = card.content.state.lesson
                    let start = card.attributes.startedAt ?? previous.start
                    return previous.end == lesson.start && lesson.end - start <= 8 * 60 * 60 * 1000
                }
        }
        var scheduled: String?
        for card in cards {
            guard version == revision else { return nil }
            guard card.attributes.scope == plan.scope else {
                await card.end(nil, dismissalPolicy: .immediate)
                continue
            }
            if let current, card.id == active?.id {
                let updated = content(for: current)
                if card.content.state != updated.state || card.content.staleDate != updated.staleDate {
                    await card.update(updated)
                }
                continue
            }
            // A scheduled card's start alert is fixed when ActivityKit accepts it.
            if let next, scheduled == nil, card.content.state == content(for: next).state {
                scheduled = next.url
                continue
            }
            await card.end(nil, dismissalPolicy: .immediate)
        }

        guard version == revision, !Task.isCancelled, UIApplication.shared.applicationState == .active,
              ActivityAuthorizationInfo().areActivitiesEnabled else { return scheduled }
        if let date = [current?.interval.upperBound, next?.interval.lowerBound].compactMap({ $0 }).min() {
            boundary = Task {
                do {
                    try await Task.sleep(for: .seconds(max(0, date.timeIntervalSinceNow)))
                } catch { return }
                if !Task.isCancelled { _ = await refresh(plan, version: version) }
            }
        }

        let push: PushType?
        if #available(iOS 17.2, *), plan.scope != nil { push = .token } else { push = nil }
        do {
            if let current, active == nil {
                let attributes = ClassActivityAttributes(scope: plan.scope, startedAt: floor(now.timeIntervalSince1970 * 1000))
                _ = try Card.request(attributes: attributes, content: content(for: current), pushType: push)
            }
            #if compiler(>=6.2)
            if #available(iOS 26.0, *), let next, scheduled == nil {
                let attributes = ClassActivityAttributes(scope: plan.scope, startedAt: next.start)
                let alert = AlertConfiguration(title: "\(next.subject)", body: "\(next.detail)",
                                               sound: .named(plan.sound))
                _ = try Card.request(attributes: attributes, content: content(for: next), pushType: push, style: .standard,
                                     alertConfiguration: alert, start: next.interval.lowerBound)
                scheduled = next.url
            }
            #endif
        } catch {
            // The device may be at its activity limit. Keep the ordinary reminder in that case.
            return scheduled
        }
        return scheduled
    }

    // Match the cloud plan even if ActivityKit returns cards in a different order.
    nonisolated static func precedes(_ a: ClassActivityAttributes.Lesson, _ b: ClassActivityAttributes.Lesson) -> Bool {
        if a.start != b.start { return a.start > b.start }
        if a.end != b.end { return a.end < b.end }
        return a.url < b.url
    }

    // A push and a local refresh can both create the same card. Both observers must keep the same ID.
    static func prefersCard(_ a: Activity<ClassActivityAttributes>, _ b: Activity<ClassActivityAttributes>) -> Bool {
        let left = a.content.state.lesson, right = b.content.state.lesson
        if left.start == right.start && left.end == right.end && left.url == right.url { return a.id < b.id }
        return precedes(left, right)
    }
}
