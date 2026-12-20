import Foundation
import SwiftUI

@main
struct WidgetTimelineTest {
    @MainActor
    static func checkPalette(_ first: ScheduledClass) {
        var item = first
        item.gradient = .init(radial: true, angle: 210, stops: [
            .init(color: "#7DF0FB", position: 0),
            .init(color: "#B2BACC", position: 0.35),
            .init(color: "#CC4E7E", position: 1),
        ])
        precondition(LessonFill(item).foreground == .white)
        let stripe = item.stripeGradient.stops
        precondition(stripe.map { $0.location } == [0, 0.35, 1])
        precondition(item.accent(in: .light) != item.accent(in: .dark))
        item.gradient = .init(radial: false, angle: 0, stops: item.gradient!.stops)
        precondition(item.stripeGradient.stops.map { $0.color } == stripe.map { $0.color })

        item.gradient = .init(radial: false, angle: 90, stops: [
            .init(color: "#E8F9FF", position: 0), .init(color: "#FFE4EC", position: 1),
        ])
        precondition(LessonFill(item).foreground != .white)
        item.gradient = nil
        let solid = item.stripeGradient.stops
        precondition(solid.count == 2 && solid[0].color != solid[1].color)
    }

    static func checkSnapshot(_ data: Data) throws {
        let suite = "PlanIt.widget.test." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(String(decoding: data, as: UTF8.self), forKey: "schedule.v1")
        let initial = WidgetSchedule.read(from: defaults)!
        precondition(WidgetSchedule.read(from: defaults)?.selected(id: "pinned") != nil)

        var updated = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        updated["name"] = initial.name + " 2"
        updated["alternatives"] = []
        let changed = try JSONSerialization.data(withJSONObject: updated)
        defaults.set(String(decoding: changed, as: UTF8.self), forKey: "schedule.v1")
        let next = WidgetSchedule.read(from: defaults)!
        precondition(next.name == initial.name + " 2" && next.selected(id: "pinned") == nil)
        defaults.set("{", forKey: "schedule.v1")
        precondition(WidgetSchedule.read(from: defaults) == nil)
        defaults.removeObject(forKey: "schedule.v1")
        precondition(WidgetSchedule.read(from: defaults) == nil)
    }

    static func checkNavigation(_ calendar: Calendar, at now: Date, target: Date) {
        let suite = "PlanIt.widget.test." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        func navigation(_ scope: String = "account", _ id: String = "a", active: Bool = true,
                        name: String? = nil) -> AgendaNavigation {
            AgendaNavigation(scope: scope, scheduleID: id, followsApp: active, shortName: name, defaults: defaults)
        }

        let key = navigation().id
        AgendaNavigation.select(target, for: key, at: now, defaults: defaults)
        let saved = navigation()
        precondition(saved.prefersLocalTimeline(at: now))
        precondition(navigation().prefersLocalTimeline(at: now.addingTimeInterval(2)))
        precondition(navigation().prefersLocalTimeline(at: now.addingTimeInterval(10)))
        precondition(saved.day(at: now, calendar: calendar) == target)
        precondition(saved.day(at: now.addingTimeInterval(599), calendar: calendar) == target)
        precondition(saved.day(at: now.addingTimeInterval(600), calendar: calendar) == nil)
        for other in [navigation("other"), navigation("account", "b"), navigation(active: false), navigation(name: "Uni")] {
            precondition(other.day(at: now, calendar: calendar) == nil)
            precondition(!other.prefersLocalTimeline(at: now))
        }

        // Delayed and duplicate reloads stay local, then background updates can use the network.
        AgendaNavigation.select(target, for: key, at: now.addingTimeInterval(1), defaults: defaults)
        precondition(navigation().prefersLocalTimeline(at: now.addingTimeInterval(10)))
        precondition(navigation().prefersLocalTimeline(at: now.addingTimeInterval(11)))
        AgendaNavigation.select(nil, for: key, at: now.addingTimeInterval(12), defaults: defaults)
        precondition(navigation().prefersLocalTimeline(at: now.addingTimeInterval(71)))
        precondition(!navigation().prefersLocalTimeline(at: now.addingTimeInterval(72)))

        let midnight = calendar.startOfDay(for: target)
        AgendaNavigation.select(target, for: key, at: midnight.addingTimeInterval(-10), defaults: defaults)
        precondition(navigation().day(at: midnight, calendar: calendar) == nil)
        AgendaNavigation.select(nil, for: key, at: now, defaults: defaults)
        precondition(navigation().day(at: now, calendar: calendar) == nil)

        let displayed = calendar.startOfDay(for: now)
        func step(_ offset: Int, at instant: Date) -> Date? {
            AgendaNavigation.select(displayed, offset: offset, for: key, at: instant,
                                    defaults: defaults, calendar: calendar)
            return navigation().day(at: instant, calendar: calendar)
        }
        // All three taps use the same rendered button payload.
        precondition(step(1, at: now) == target)
        precondition(step(1, at: now) == calendar.date(byAdding: .day, value: 1, to: target))
        precondition(step(-1, at: now) == target)
        precondition(step(1, at: now.addingTimeInterval(600)) == target)
        precondition(step(-1, at: midnight) == calendar.date(byAdding: .day, value: -1, to: displayed))
    }

    static func checkStudy(_ schedule: WidgetSchedule) {
        var root = schedule
        let now = Date(timeIntervalSince1970: 1000)
        precondition(root.studyTransitions(from: now).first?.block == nil)
        root.study = []
        precondition(root.studyTransitions(from: now).count == 1)
        root.study = (0...25).map { index in
            let start = Double(1000 + index * 60) * 1000
            return .init(title: String(index), start: start, end: start + 30000)
        }
        let before = now.addingTimeInterval(-10)
        let entries = root.studyTransitions(from: before)
        precondition(entries.count == 49 && entries.first?.date == before)
        precondition(entries[0].block?.title == "0" && entries[1].date == now)
        precondition(entries[2].date == now.addingTimeInterval(30) && entries[2].block?.title == "1")
        precondition(entries.last?.block?.title == "24")
        let rest = root.studyTransitions(from: entries.last!.date)
        precondition(rest.compactMap { $0.block?.title } == ["24", "24", "25", "25"])
        precondition(rest.last?.block == nil && rest.last?.date == root.study?.last?.endsAt)
        let snapshot = root.studyTransitions(from: now.addingTimeInterval(12), snapshot: true)
        precondition(snapshot.count == 1 && snapshot[0].block?.title == "0")
        root.study = [.init(title: "A", start: 990000, end: 1030000),
                      .init(title: "B", start: 1010000, end: 1020000),
                      .init(title: "C", start: 1030000, end: 1050000)]
        let overlap = root.studyTransitions(from: now)
        precondition(overlap.compactMap { $0.block?.title } == ["A", "C"])
        precondition(overlap[1].date == now.addingTimeInterval(30))
    }

    static func checkClockChanges(_ data: Data) throws {
        var root = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        var lesson = (root["days"] as! [[[String: Any]]]).flatMap { $0 }.first!
        lesson["start"] = 23 * 60
        lesson["end"] = 30
        var morning = lesson
        morning["start"] = 10 * 60
        morning["end"] = 11 * 60
        root["days"] = [[morning, lesson]]
        let schedule = try JSONDecoder().decode(WidgetSchedule.self, from: JSONSerialization.data(withJSONObject: root))
        let timeline = ScheduleTimeline(schedule, timeZone: TimeZone(identifier: "Europe/Kyiv")!)!
        for (month, day) in [(3, 29), (3, 30), (10, 25)] {
            func local(_ hour: Int, _ minute: Int = 0) -> Date {
                timeline.calendar.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour, minute: minute))!
            }
            let overnight = timeline.agenda(at: local(0, 15))
            precondition(overnight.phase == .current && overnight.classes.first?.end == local(0, 30))
            let live = timeline.agenda(at: local(10))
            precondition(live.phase == .current && live.classes.first?.end == local(11))
            precondition(live.classes.last?.start == local(23))
        }
    }

    @MainActor
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        try checkSnapshot(data)
        try checkClockChanges(data)
        let schedule = try JSONDecoder().decode(WidgetSchedule.self, from: data)
        checkStudy(schedule)
        precondition(schedule.selected(id: nil)?.scheduleId == "a+b & c")
        precondition(schedule.selected(id: "pinned")?.scheduleId == "pinned")
        precondition(schedule.selected(id: "removed") == nil)
        precondition(schedule.selected(id: "pinned")?.gradients == nil)
        let timeline = ScheduleTimeline(schedule, timeZone: TimeZone(identifier: "Europe/Kyiv")!)!
        func local(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            timeline.calendar.date(from: DateComponents(year: 2026, month: 3, day: day, hour: hour, minute: minute))!
        }

        let morning = local(30, 9)
        precondition(timeline.transitions(from: local(30, 8)).contains(morning))
        checkNavigation(timeline.calendar, at: morning, target: local(31, 0))
        checkNavigation(timeline.calendar, at: local(29, 9), target: local(30, 0))
        let upcoming = timeline.agenda(at: morning)
        precondition(upcoming.phase == .upcoming && upcoming.position == 1 && upcoming.total == 2)
        precondition(upcoming.progressInterval == nil)
        let first = upcoming.classes.first!
        checkPalette(first)
        precondition(first.timeRange == "10:00–10:45")
        var twelveHour = schedule
        twelveHour.is24Hour = false
        let alternate = ScheduleTimeline(twelveHour, timeZone: timeline.calendar.timeZone)!
        precondition(alternate.agenda(at: morning).classes.first?.timeRange == "10:00 AM–10:45 AM")
        precondition(first.gradient?.angle == 30 && first.gradient?.radial == false)
        precondition(first.gradient?.stops.last?.color == "#007D86")
        precondition(!first.isCurrent(at: morning) && first.isCurrent(at: first.start))
        precondition(!first.isCurrent(at: first.end))
        let live = timeline.agenda(at: first.start)
        precondition(live.phase == .current && live.classes.first?.lesson.index == 0)
        precondition(live.progressInterval == (first.start...first.end))
        let pause = timeline.agenda(at: first.end)
        precondition(pause.classes.first?.gradient == nil)
        precondition(pause.phase == .intermission(since: first.end))
        precondition(pause.progressInterval == (first.end...local(30, 11)))
        precondition(pause.classes.first?.lesson.index == 1 && pause.position == 2 && pause.total == 2)
        precondition(timeline.agenda(at: local(30, 11)).phase == .current)
        let transitions = timeline.transitions(from: morning)
        let reset = local(30, 9, 10)
        let withReset = [morning, reset] + Array(transitions.dropFirst())
        precondition(timeline.transitions(from: morning, resetAt: reset) == withReset)
        precondition(timeline.transitions(from: morning, resetAt: first.start) == transitions)
        precondition(timeline.transitions(from: morning, resetAt: local(30, 8)) == transitions)
        precondition(transitions == [morning, local(30, 10), local(30, 10, 45), local(30, 11),
                                      local(30, 11, 45), local(31, 0), local(32, 0)])
        let browsing = timeline.navigationTransitions(from: local(30, 9, 55), showing: local(31, 0),
                                                       resetAt: local(30, 10, 5))
        precondition(browsing == [local(30, 9, 55), local(30, 10, 5), first.end])
        precondition(timeline.agenda(at: browsing[2]).phase == .intermission(since: first.end))
        precondition(timeline.agenda(at: browsing[1]).phase == .current)
        let today = timeline.navigationTransitions(from: morning, showing: local(30, 0), resetAt: reset)
        precondition(today == Array(withReset.prefix(6)))
        let automatic = timeline.navigationTransitions(from: morning, showing: nil, resetAt: nil)
        precondition(automatic == Array(transitions.prefix(6)))
        let late = timeline.navigationTransitions(from: local(29, 23, 55), showing: local(31, 0),
                                                   resetAt: local(30, 0, 5))
        precondition(late[1] == local(30, 0) && !late.contains(local(30, 0, 5)))
        let weekend = timeline.agenda(at: local(28, 18))
        precondition(weekend.phase == .overview && weekend.classes.first?.start == local(30, 10))
        let empty = timeline.agenda(at: first.start, showing: local(29, 12))
        precondition(empty.classes.isEmpty && empty.day == local(29, 0) && empty.position == 0)
        let past = timeline.agenda(at: local(31, 11), showing: morning)
        precondition(past.phase == .overview && past.classes.map { $0.lesson.index } == [0, 1])
        precondition(timeline.agenda(at: first.start, showing: morning).phase == .current)
        let finished = timeline.agenda(at: local(30, 11, 45))
        precondition(finished.phase == .finished && finished.progressInterval == nil)
        let next = finished.classes.first!
        precondition(next.start == local(44, 10))
        let future = timeline.agenda(at: first.start, showing: next.start)
        precondition(future.phase == .overview && future.classes.first?.url == next.url)
        print(next.url!.absoluteString)
    }
}
