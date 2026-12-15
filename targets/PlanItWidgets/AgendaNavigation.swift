import CryptoKit
import Foundation

struct AgendaNavigation {
    let id: String
    private let defaults: UserDefaults?
    private let tappedAt: Date?
    private let selected: Date?

    init(scope: String?, scheduleID: String, followsApp: Bool, shortName: String?, defaults: UserDefaults?) {
        // Keep the schedule and the user's display name out of the intent payload.
        let components = [scope ?? "", scheduleID, followsApp ? "active" : "pinned", shortName ?? ""]
        let value = components.map { "\($0.utf8.count):\($0)" }.joined()
        self.init(id: Data(SHA256.hash(data: Data(value.utf8))).base64EncodedString(), defaults: defaults)
    }

    private init(id: String, defaults: UserDefaults?) {
        self.id = id
        self.defaults = defaults
        let state = defaults?.dictionary(forKey: Self.key(id))
        tappedAt = state?["tapped"] as? Date
        selected = state?["day"] as? Date
    }

    private static func key(_ id: String) -> String { "widget.agenda.day." + id }

    static func select(_ day: Date?, offset: Int = 0, for id: String, at now: Date,
                       defaults: UserDefaults?, calendar: Calendar = .current) {
        var state = ["tapped": now]
        if offset == 0 {
            state["day"] = day
        } else {
            // Several intents can arrive before WidgetKit replaces the displayed day.
            let saved = Self(id: id, defaults: defaults)
            guard let base = saved.day(at: now, calendar: calendar) ?? day,
                  let target = calendar.date(byAdding: .day, value: offset, to: base) else { return }
            state["day"] = target
        }
        defaults?.set(state, forKey: key(id))
    }

    func consumeTap(at now: Date) -> Bool {
        guard let tappedAt, let defaults else { return false }
        let elapsed = now.timeIntervalSince(tappedAt)
        guard elapsed >= 0, elapsed < 60 else { return false }
        // WidgetKit may request the first timeline late, or request it twice in quick succession.
        let handledKey = "widget.agenda.handled." + id
        if defaults.object(forKey: handledKey) as? Date == tappedAt { return elapsed < 4 }
        // A separate key keeps an older reload from overwriting a newer selection.
        defaults.set(tappedAt, forKey: handledKey)
        return true
    }

    var resetAt: Date? {
        guard let tappedAt, selected != nil else { return nil }
        return tappedAt.addingTimeInterval(10 * 60)
    }

    func day(at date: Date, calendar: Calendar) -> Date? {
        guard let tappedAt, date >= tappedAt, let resetAt, date < resetAt,
              calendar.isDate(date, inSameDayAs: tappedAt) else { return nil }
        return selected
    }
}
