import ActivityKit
import Foundation

@MainActor
final class FocusActivityScheduler {
    static let shared = FocusActivityScheduler()
    private typealias Card = Activity<FocusAttributes>
    private var boundary: Task<Void, Never>?

    func endExpired() async {
        for card in Card.activities where card.content.state.endDate <= Date() {
            await card.end(nil, dismissalPolicy: .immediate)
        }
    }

    func sync(_ json: String?) async throws {
        let plan = try json.map { try JSONDecoder().decode(FocusAttributes.ContentState.self, from: Data($0.utf8)) }
        boundary?.cancel()
        boundary = nil
        guard let plan, plan.startDate < plan.workDate, plan.workDate < plan.endDate,
              plan.endDate > Date(), ActivityAuthorizationInfo().areActivitiesEnabled else {
            for card in Card.activities { await card.end(nil, dismissalPolicy: .immediate) }
            return
        }
        // The two system countdowns continue even when iOS suspends the app.
        await endExpired()
        let content = ActivityContent(state: plan, staleDate: plan.endDate)
        let cards = Card.activities.filter { $0.content.state.endDate > Date() }
        if let card = cards.first {
            await card.update(content)
            for duplicate in cards.dropFirst() { await duplicate.end(nil, dismissalPolicy: .immediate) }
        } else {
            _ = try Card.request(attributes: FocusAttributes(), content: content, pushType: nil)
        }
        boundary = Task {
            do {
                try await Task.sleep(for: .seconds(max(0, plan.endDate.timeIntervalSinceNow)))
            } catch { return }
            if !Task.isCancelled { await endExpired() }
        }
    }
}
