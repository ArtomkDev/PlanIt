import Foundation

struct WidgetSchedule: Decodable {
    static var defaults: UserDefaults? { UserDefaults(suiteName: "group.com.artomk.planit.widgets") }

    struct Labels: Decodable {
        let now, next, tomorrow, empty: String
        let timeLeft, startsIn: String?
    }

    struct LessonGradient: Decodable {
        struct Stop: Decodable {
            let color: String
            let position: Double
        }

        let radial: Bool
        let angle: Double
        let stops: [Stop]
    }

    struct Lesson: Decodable {
        let index, start, end: Int
        let subject, location, color: String
        var gradientIndex: Int?
    }

    struct StudyBlock: Decodable {
        let title: String
        let start, end: Double

        var startsAt: Date { Date(timeIntervalSince1970: start / 1000) }
        var endsAt: Date { Date(timeIntervalSince1970: end / 1000) }
    }

    var study: [StudyBlock]?
    var widgetStyle: String?
    var assistant: String?
    let scheduleId, name, locale, anchor: String
    let labels: Labels
    let days: [[Lesson]]
    let gradients: [LessonGradient]?
    let alternatives: [WidgetSchedule]?
    let cloudScope: String?
    let cloudVersion: Int?
    var is24Hour: Bool?

    var choices: [WidgetSchedule] { [self] + (alternatives ?? []) }

    func selected(id: String?) -> WidgetSchedule? {
        guard let id else { return self }
        return choices.first { $0.scheduleId == id }
    }

    private final class Snapshot {
        let data: Data
        let root: WidgetSchedule

        init(data: Data) throws {
            self.data = data
            root = try JSONDecoder().decode(WidgetSchedule.self, from: data)
        }
    }

    private static let snapshots = NSCache<NSString, Snapshot>()

    static func read(from defaults: UserDefaults? = WidgetSchedule.defaults) -> WidgetSchedule? {
        let key = "schedule.v1"
        guard let json = defaults?.string(forKey: key) else {
            snapshots.removeAllObjects()
            return nil
        }
        // Reuse all decoded cycles across taps only while the exact published payload matches.
        let data = Data(json.utf8)
        if let snapshot = snapshots.object(forKey: key as NSString), snapshot.data == data { return snapshot.root }
        guard let snapshot = try? Snapshot(data: data) else { return nil }
        snapshots.setObject(snapshot, forKey: key as NSString)
        return snapshot.root
    }
}

struct ScheduledClass {
    let lesson: WidgetSchedule.Lesson
    let start, end: Date
    let url: URL?
    var gradient: WidgetSchedule.LessonGradient?

    var is24Hour = true

    private func timeLabel(_ minutes: Int) -> String {
        let hour = minutes / 60
        if is24Hour { return String(format: "%02d:%02d", hour, minutes % 60) }
        return String(format: "%d:%02d", hour % 12 == 0 ? 12 : hour % 12, minutes % 60)
            + (hour < 12 ? " AM" : " PM")
    }

    var startLabel: String { timeLabel(lesson.start) }
    var endLabel: String { timeLabel(lesson.end) }
    var timeRange: String { startLabel + "–" + endLabel }

    var countdownStart: Date { start.addingTimeInterval(-3600) }
    func isCurrent(at date: Date) -> Bool { start <= date && date < end }
}

struct AgendaDay {
    enum Phase: Equatable {
        case upcoming, current, intermission(since: Date), finished, overview
    }

    let day: Date
    let phase: Phase
    let classes: [ScheduledClass]
    let total: Int
    var position: Int { classes.isEmpty ? 0 : total - classes.count + 1 }

    var progressInterval: ClosedRange<Date>? {
        guard let first = classes.first else { return nil }
        switch phase {
        case .current: return first.start...first.end
        case .intermission(let start): return start...first.start
        default: return nil
        }
    }
}

final class ScheduleTimeline {
    let schedule: WidgetSchedule
    let calendar: Calendar
    private let anchor: Date
    private var days: [Date: [ScheduledClass]] = [:]

    init?(_ schedule: WidgetSchedule, timeZone: TimeZone = .current) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = Locale(identifier: schedule.locale)
        let parts = schedule.anchor.split(separator: "-").compactMap { Int($0) }
        guard !schedule.days.isEmpty, parts.count == 3,
              let anchor = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
        else { return nil }
        self.schedule = schedule
        self.calendar = calendar
        self.anchor = anchor
    }

    private func lessonURL(on day: Date, index: Int) -> URL? {
        let date = calendar.dateComponents([.year, .month, .day], from: day)
        guard let year = date.year, let month = date.month, let day = date.day else { return nil }
        let intent: [String: Any] = [
            "scheduleId": schedule.scheduleId,
            "lessonIndex": index,
            "targetDateStr": String(format: "%04d-%02d-%02d", year, month, day),
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: intent),
              let value = String(data: data, encoding: .utf8)?.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
        else { return nil }
        return URL(string: "planit://widget/lesson?lessonViewIntent=" + value)
    }

    private func classes(on day: Date) -> [ScheduledClass] {
        if let cached = days[day] { return cached }
        guard let offset = calendar.dateComponents([.day], from: anchor, to: day).day else { return [] }
        let count = schedule.days.count
        let lessons = schedule.days[(offset % count + count) % count]
        let classes: [ScheduledClass] = lessons.compactMap { lesson in
            let endDay = lesson.end < lesson.start ? calendar.date(byAdding: .day, value: 1, to: day) : day
            guard let endDay,
                  let start = calendar.date(bySettingHour: lesson.start / 60, minute: lesson.start % 60, second: 0, of: day),
                  let end = calendar.date(bySettingHour: lesson.end / 60, minute: lesson.end % 60, second: 0, of: endDay),
                  end > start else { return nil }
            let gradient = lesson.gradientIndex.flatMap { index -> WidgetSchedule.LessonGradient? in
                guard let gradients = schedule.gradients, gradients.indices.contains(index) else { return nil }
                return gradients[index]
            }
            return ScheduledClass(lesson: lesson, start: start, end: end,
                                  url: lessonURL(on: day, index: lesson.index), gradient: gradient,
                                  is24Hour: schedule.is24Hour ?? true)
        }
        days[day] = classes
        return classes
    }

    func agenda(at date: Date, showing selected: Date? = nil) -> AgendaDay {
        let today = calendar.startOfDay(for: date)
        if let selected {
            let day = calendar.startOfDay(for: selected)
            let items = classes(on: day)
            if day != today || !items.contains(where: { $0.end > date }) {
                return AgendaDay(day: day, phase: .overview, classes: items, total: items.count)
            }
        }

        let todaysClasses = classes(on: today)
        // Include overnight classes and the same weekday in the next cycle.
        for offset in -1...schedule.days.count {
            guard let day = calendar.date(byAdding: .day, value: offset, to: today) else { continue }
            let items = classes(on: day)
            let remaining = items.filter { $0.end > date }
            guard let first = remaining.first else { continue }
            let phase: AgendaDay.Phase
            if first.isCurrent(at: date) {
                phase = .current
            } else if day > today {
                phase = todaysClasses.isEmpty ? .overview : .finished
            } else if let end = items.lazy.map(\.end).filter({ $0 <= date }).max() {
                phase = .intermission(since: end)
            } else {
                phase = .upcoming
            }
            return AgendaDay(day: day, phase: phase, classes: remaining, total: items.count)
        }
        return AgendaDay(day: today, phase: .overview, classes: [], total: 0)
    }

    func navigationTransitions(from date: Date, showing selected: Date?, resetAt: Date?) -> [Date] {
        // Keep a few live entries in case WidgetKit defers the full reload after browsing.
        if let selected, !calendar.isDate(selected, inSameDayAs: date),
           let resetAt, resetAt > date, let today = calendar.dateInterval(of: .day, for: date) {
            return [date] + transitions(from: min(resetAt, today.end), limit: 5)
        }
        return transitions(from: date, resetAt: resetAt, limit: 6)
    }

    func transitions(from date: Date, resetAt: Date? = nil, limit: Int = 48) -> [Date] {
        let today = calendar.startOfDay(for: date)
        var changes: Set<Date> = [date]
        if let resetAt, resetAt > date, calendar.isDate(resetAt, inSameDayAs: date) {
            changes.insert(resetAt)
        }
        for offset in -1...2 {
            guard let day = calendar.date(byAdding: .day, value: offset, to: today) else { continue }
            if day > date { changes.insert(day) }
            if offset == 2 { break }
            if offset > 0, changes.count >= limit, changes.allSatisfy({ $0 <= day }) { break }
            let items = classes(on: day)
            if let first = items.first, first.countdownStart > max(day, date) {
                changes.insert(first.countdownStart)
            }
            for item in items {
                if item.start > date { changes.insert(item.start) }
                if item.end > date { changes.insert(item.end) }
            }
        }
        return Array(changes.sorted().prefix(limit))
    }
}
