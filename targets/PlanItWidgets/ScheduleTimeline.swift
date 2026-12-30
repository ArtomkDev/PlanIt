import Foundation

struct WidgetSchedule: Decodable {
    static let defaults = UserDefaults(suiteName: "group.com.artomk.planit.widgets")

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
        var freeFrom: Int?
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
    let dateLessons: [String: [Lesson]]?
    let gradients: [LessonGradient]?
    let alternatives: [WidgetSchedule]?
    let cloudScope: String?
    let cloudVersion: Int?
    var is24Hour: Bool?
    var autoSelectDay: Bool?

    var choices: [WidgetSchedule] { [self] + (alternatives ?? []) }

    func selected(id: String?) -> WidgetSchedule? {
        guard let id else { return self }
        return scheduleId == id ? self : alternatives?.first { $0.scheduleId == id }
    }

    func studyTransitions(from now: Date, snapshot: Bool = false) -> [(date: Date, block: StudyBlock?)] {
        // Blocks arrive in start order across schedules. Keep the next block at the reload boundary.
        let limit = snapshot ? 1 : 49
        var entries: [(Date, StudyBlock?)] = []
        var cursor = now
        for block in study ?? [] where block.endsAt > cursor {
            entries.append((cursor, block))
            if entries.count >= limit { return entries }
            if block.startsAt > cursor {
                entries.append((block.startsAt, block))
                if entries.count >= limit { return entries }
            }
            cursor = block.endsAt
        }
        entries.append((cursor, nil))
        return entries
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
    struct RowID: Hashable {
        let start: Date
        let index: Int
        let isBreak: Bool
    }

    let lesson: WidgetSchedule.Lesson
    let start, end: Date
    let url: URL?
    var gradient: WidgetSchedule.LessonGradient?

    var is24Hour = true
    var calendar: Calendar = .current
    var isBreak = false
    var freeTimeStart: Date?

    var rowID: RowID { RowID(start: start, index: lesson.index, isBreak: isBreak) }

    private func timeLabel(_ date: Date) -> String {
        let hour = calendar.component(.hour, from: date)
        let minute = calendar.component(.minute, from: date)
        if is24Hour { return String(format: "%02d:%02d", hour, minute) }
        return String(format: "%d:%02d", hour % 12 == 0 ? 12 : hour % 12, minute)
            + (hour < 12 ? " AM" : " PM")
    }

    var startLabel: String { timeLabel(start) }
    var endLabel: String { timeLabel(end) }
    var timeRange: String { startLabel + "–" + endLabel }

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

    func nextClass(after date: Date) -> ScheduledClass? {
        switch phase {
        case .current, .intermission, .upcoming:
            return classes.first { $0.start > date }
        case .finished, .overview:
            return nil
        }
    }

    // Keep the class count and deep links independent of the one visible break.
    func rows(breakTitle: @autoclosure () -> String, freeTimeTitle: @autoclosure () -> String,
              calendar: Calendar = .current) -> [ScheduledClass] {
        guard let first = classes.first else { return [] }
        var since: Date
        var index = 0
        switch phase {
        case .intermission(let start):
            since = start
        case .current:
            since = first.end
            index = 1
            while index < classes.count && classes[index].start <= since {
                since = max(since, classes[index].end)
                index += 1
            }
        case .upcoming, .finished, .overview:
            return classes
        }
        guard index < classes.count else { return classes }
        let next = classes[index]
        let minutes = calendar.component(.hour, from: since) * 60 + calendar.component(.minute, from: since)
        let title = next.freeTimeStart == since ? freeTimeTitle() : breakTitle()
        let pause = WidgetSchedule.Lesson(index: next.lesson.index, start: minutes, end: next.lesson.start,
                                          subject: title, location: "", color: next.lesson.color)
        var rows = classes
        rows.insert(ScheduledClass(lesson: pause, start: since, end: next.start, url: next.url,
                                   gradient: next.gradient, is24Hour: next.is24Hour, calendar: next.calendar, isBreak: true), at: index)
        return rows
    }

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
    private static let transitionLimit = 48
    let schedule: WidgetSchedule
    let calendar: Calendar
    private let anchor: Date
    private let dateLessons: [Date: [WidgetSchedule.Lesson]]
    private let encodedScheduleID: String
    private var days: [Date: [ScheduledClass]] = [:]

    init?(_ schedule: WidgetSchedule, timeZone: TimeZone = .current) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = Locale(identifier: schedule.locale)
        func localDay(_ key: String) -> Date? {
            let parts = key.split(separator: "-").compactMap { Int($0) }
            guard parts.count == 3,
                  let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
            else { return nil }
            return calendar.startOfDay(for: date)
        }
        guard !schedule.days.isEmpty, let anchor = localDay(schedule.anchor),
              let id = try? JSONEncoder().encode(schedule.scheduleId) else { return nil }
        var overrides: [Date: [WidgetSchedule.Lesson]] = [:]
        for (key, lessons) in schedule.dateLessons ?? [:] {
            if let day = localDay(key) { overrides[day] = lessons }
        }
        dateLessons = overrides
        self.schedule = schedule
        self.calendar = calendar
        self.anchor = anchor
        encodedScheduleID = String(decoding: id, as: UTF8.self)
    }

    private func lessonURLPrefix(on day: Date) -> String? {
        let date = calendar.dateComponents([.year, .month, .day], from: day)
        guard let year = date.year, let month = date.month, let day = date.day else { return nil }
        let target = String(format: "%04d-%02d-%02d", year, month, day)
        // Only the integer slot varies between links for the same day.
        let prefix = #"{"scheduleId":\#(encodedScheduleID),"targetDateStr":"\#(target)","lessonIndex":"#
        guard let value = prefix.addingPercentEncoding(withAllowedCharacters: .alphanumerics) else { return nil }
        return "planit://widget/lesson?lessonViewIntent=" + value
    }

    private func recurringLessons(on day: Date) -> [WidgetSchedule.Lesson] {
        guard let offset = calendar.dateComponents([.day], from: anchor, to: day).day else { return [] }
        let count = schedule.days.count
        return schedule.days[(offset % count + count) % count]
    }

    private func classes(on day: Date) -> [ScheduledClass] {
        if let cached = days[day] { return cached }
        let lessons = dateLessons[day] ?? recurringLessons(on: day)
        guard !lessons.isEmpty else {
            days[day] = []
            return []
        }
        let prefix = lessonURLPrefix(on: day)
        // Wall-clock minutes match elapsed minutes only on ordinary, midnight-based days.
        let interval = calendar.dateInterval(of: .day, for: day)
        let regular = interval?.duration == 86400 && interval?.start == day && calendar.component(.hour, from: day) == 0
        func time(_ minutes: Int, overnight: Bool = false) -> Date? {
            guard (0..<1440).contains(minutes) else { return nil }
            if regular && !overnight { return day.addingTimeInterval(Double(minutes * 60)) }
            guard let base = overnight ? interval?.end : day else { return nil }
            return calendar.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: base)
        }
        let classes: [ScheduledClass] = lessons.compactMap { lesson in
            guard let start = time(lesson.start),
                  let end = time(lesson.end, overnight: lesson.end < lesson.start),
                  end > start else { return nil }
            let gradient = lesson.gradientIndex.flatMap { index -> WidgetSchedule.LessonGradient? in
                guard let gradients = schedule.gradients, gradients.indices.contains(index) else { return nil }
                return gradients[index]
            }
            return ScheduledClass(lesson: lesson, start: start, end: end,
                                  url: prefix.flatMap { URL(string: $0 + String(lesson.index) + "%7D") },
                                  gradient: gradient,
                                  is24Hour: schedule.is24Hour ?? true, calendar: calendar,
                                  freeTimeStart: lesson.freeFrom.flatMap { time($0) })
        }
        days[day] = classes
        return classes
    }

    private func shiftedDay(_ offset: Int, from start: Date) -> Date? {
        guard let date = calendar.date(byAdding: .day, value: offset, to: start) else { return nil }
        // A day that started at 01:00 must not shift the next day's lookup past midnight.
        return calendar.startOfDay(for: date)
    }

    private func nextClassDay(after today: Date) -> Date? {
        var next = dateLessons.compactMap { day, lessons in
            day > today && !lessons.isEmpty ? day : nil
        }.sorted().first { !classes(on: $0).isEmpty }
        for offset in 1...schedule.days.count {
            guard var day = shiftedDay(offset, from: today) else { continue }
            if let next, day >= next { break }
            guard !recurringLessons(on: day).isEmpty else { continue }
            // Allow one retry per replacement and one for a class lost to a clock change.
            for _ in 0...(dateLessons.count + 1) {
                if dateLessons[day] == nil {
                    if !classes(on: day).isEmpty {
                        next = day
                        break
                    }
                    guard let interval = calendar.dateInterval(of: .day, for: day), interval.duration < 86400 else { break }
                }
                guard let later = shiftedDay(schedule.days.count, from: day), later > day else { break }
                if let next, later >= next { break }
                day = later
            }
        }
        return next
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
        // A class that started yesterday may still be running after midnight.
        for offset in -1...0 {
            guard let day = shiftedDay(offset, from: today) else { continue }
            let items = classes(on: day)
            let remaining = items.filter { $0.end > date }
            guard let first = remaining.first else { continue }
            let phase: AgendaDay.Phase
            if first.isCurrent(at: date) {
                phase = .current
            } else if let end = items.lazy.map(\.end).filter({ $0 <= date }).max() {
                phase = .intermission(since: end)
            } else if let start = first.freeTimeStart, start <= date {
                phase = .intermission(since: start)
            } else {
                phase = .upcoming
            }
            return AgendaDay(day: day, phase: phase, classes: remaining, total: items.count)
        }
        let phase: AgendaDay.Phase = todaysClasses.isEmpty ? .overview : .finished
        if schedule.autoSelectDay == false {
            return AgendaDay(day: today, phase: phase, classes: todaysClasses, total: todaysClasses.count)
        }
        if let day = nextClassDay(after: today) {
            let items = classes(on: day)
            return AgendaDay(day: day, phase: phase, classes: items, total: items.count)
        }
        return AgendaDay(day: today, phase: .overview, classes: [], total: 0)
    }

    func navigationTransitions(from date: Date, showing selected: Date?, resetAt: Date?) -> [Date] {
        // Keep a few live entries in case WidgetKit defers the full reload after browsing.
        if let selected, !calendar.isDate(selected, inSameDayAs: date),
           let resetAt, resetAt > date, let today = calendar.dateInterval(of: .day, for: date) {
            return [date] + transitions(from: min(resetAt, today.end), limit: 2)
        }
        return transitions(from: date, resetAt: resetAt, limit: 6)
    }

    static func refreshDate(for dates: [Date], by deadline: Date) -> Date {
        // Leave six transitions ready if WidgetKit defers the next batch on a packed day.
        let boundary = dates.count == transitionLimit ? dates.dropLast(6).last : dates.last
        return min(boundary ?? deadline, deadline)
    }

    func transitions(from date: Date, resetAt: Date? = nil, limit: Int = ScheduleTimeline.transitionLimit) -> [Date] {
        let today = calendar.startOfDay(for: date)
        var changes: Set<Date> = [date]
        if let resetAt, resetAt > date, calendar.isDate(resetAt, inSameDayAs: date) {
            changes.insert(resetAt)
        }
        for offset in -1...2 {
            guard let day = shiftedDay(offset, from: today) else { continue }
            if day > date { changes.insert(day) }
            if offset == 2 { break }
            if offset > 0, changes.count >= limit, changes.allSatisfy({ $0 <= day }) { break }
            let items = classes(on: day)
            if let start = items.first?.freeTimeStart, start > date { changes.insert(start) }
            for item in items {
                if item.start > date { changes.insert(item.start) }
                if item.end > date { changes.insert(item.end) }
            }
        }
        return Array(changes.sorted().prefix(limit))
    }
}
