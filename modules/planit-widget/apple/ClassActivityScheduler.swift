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

    func sync(_ json: String?) async throws -> String? {
        boundary?.cancel()
        boundary = nil
        let plan = try json.map { try JSONDecoder().decode(Plan.self, from: Data($0.utf8)) }
        guard let plan, ActivityAuthorizationInfo().areActivitiesEnabled else {
            for card in Card.activities { await card.end(nil, dismissalPolicy: .immediate) }
            return nil
        }
        return await refresh(plan)
    }

    private func refresh(_ plan: Plan) async -> String? {
        let now = Date()
        func content(for lesson: Lesson) -> ActivityContent<ClassActivityAttributes.ContentState> {
            let state = ClassActivityAttributes.ContentState(lesson: lesson, timeLeft: lesson.isBreak ? plan.startsIn : plan.timeLeft,
                                                             ended: plan.ended)
            return ActivityContent(state: state, staleDate: lesson.interval.upperBound)
        }
        let current = plan.classes.filter { $0.interval.lowerBound <= now && now < $0.interval.upperBound }
            .min(by: Self.precedes)
        // A scheduled card always alerts at its start, so breaks only appear while PlanIt runs or by push.
        let next = plan.classes.filter { !$0.isBreak && $0.interval.lowerBound > now }.min {
            $0.start == $1.start ? Self.precedes($0, $1) : $0.start < $1.start
        }
        var hasCurrent = false
        var scheduled: String?
        for card in Card.activities {
            guard card.attributes.scope == plan.scope else {
                await card.end(nil, dismissalPolicy: .immediate)
                continue
            }
            let previous = card.content.state.lesson
            if let current, !hasCurrent, previous.url == current.url, previous.interval.lowerBound <= now {
                let updated = content(for: current)
                if card.content.state != updated.state { await card.update(updated) }
                hasCurrent = true
                continue
            }
            // A scheduled card's start alert is fixed when ActivityKit accepts it.
            if let next, scheduled == nil, card.content.state == content(for: next).state {
                scheduled = next.url
                continue
            }
            await card.end(nil, dismissalPolicy: .immediate)
        }

        guard !Task.isCancelled, UIApplication.shared.applicationState == .active else { return scheduled }
        if let date = [current?.interval.upperBound, next?.interval.lowerBound].compactMap({ $0 }).min() {
            boundary = Task {
                do {
                    try await Task.sleep(for: .seconds(max(0, date.timeIntervalSinceNow)))
                } catch { return }
                if !Task.isCancelled { _ = await refresh(plan) }
            }
        }

        let attributes = ClassActivityAttributes(scope: plan.scope)
        let push: PushType?
        if #available(iOS 17.2, *), plan.scope != nil { push = .token } else { push = nil }
        do {
            if let current, !hasCurrent {
                _ = try Card.request(attributes: attributes, content: content(for: current), pushType: push)
            }
            #if compiler(>=6.2)
            if #available(iOS 26.0, *), let next, scheduled == nil {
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
}
