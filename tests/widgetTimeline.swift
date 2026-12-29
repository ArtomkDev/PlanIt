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
        var manual = schedule
        manual.autoSelectDay = false
        let fixed = ScheduleTimeline(manual, timeZone: timeline.calendar.timeZone)!
        for (month, day) in [(3, 29), (3, 30), (10, 25)] {
            func local(_ hour: Int, _ minute: Int = 0) -> Date {
                timeline.calendar.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour, minute: minute))!
            }
            let overnight = timeline.agenda(at: local(0, 15))
            precondition(overnight.phase == .current && overnight.classes.first?.end == local(0, 30))
            precondition(fixed.agenda(at: local(0, 15)).classes.first?.end == local(0, 30))
            let live = timeline.agenda(at: local(10))
            precondition(live.phase == .current && live.classes.first?.end == local(11))
            precondition(live.classes.last?.start == local(23))
        }

        root["days"] = [[morning]]
        root["dateLessons"] = ["2026-09-07": [] as [[String: Any]]]
        let cancelled = try JSONDecoder().decode(WidgetSchedule.self, from: JSONSerialization.data(withJSONObject: root))
        let santiago = ScheduleTimeline(cancelled, timeZone: TimeZone(identifier: "America/Santiago")!)!
        func september(_ day: Int, _ hour: Int) -> Date {
            santiago.calendar.date(from: DateComponents(year: 2026, month: 9, day: day, hour: hour))!
        }
        let evening = september(6, 18)
        precondition(santiago.agenda(at: evening).classes.first?.start == september(8, 10))
        precondition(santiago.transitions(from: evening) == [evening, september(7, 0), september(8, 0)])
    }

    static func checkSkippedHour(_ data: Data) throws {
        var root = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        root["anchor"] = "2026-03-26"
        let skipped: [String: Any] = [
            "index": 0, "subject": "Class", "start": 195, "end": 225, "color": "#314BD2", "location": "",
        ]
        var later = skipped
        later["start"] = 600
        later["end"] = 645
        var week = Array(repeating: [[String: Any]](), count: 7)
        func timeline(_ replacements: [String: [[String: Any]]] = [:]) throws -> ScheduleTimeline {
            root["days"] = week
            root["dateLessons"] = replacements
            let schedule = try JSONDecoder().decode(WidgetSchedule.self, from: JSONSerialization.data(withJSONObject: root))
            return ScheduleTimeline(schedule, timeZone: TimeZone(identifier: "Europe/Kyiv")!)!
        }

        week[3] = [skipped] // Sunday in a cycle starting on Thursday.
        let weekly = try timeline()
        func at(_ month: Int, _ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            weekly.calendar.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour, minute: minute))!
        }
        let now = at(3, 28, 18)
        precondition(weekly.agenda(at: now, showing: at(3, 29, 12)).classes.isEmpty)
        precondition(weekly.agenda(at: now).classes.first?.start == at(4, 5, 3, 15))
        var partial = skipped
        partial["end"] = 255
        let shifted = try timeline(["2026-03-29": [partial]])
        let active = shifted.agenda(at: at(3, 29, 4, 5)).classes.first!
        precondition(active.lesson.start == 195 && active.start == at(3, 29, 4))
        precondition(active.timeRange == "04:00–04:15")
        var beforeGap = skipped
        beforeGap["start"] = 165
        let early = try timeline(["2026-03-29": [beforeGap]])
        precondition(early.agenda(at: at(3, 29, 2, 50)).classes.first?.timeRange == "02:45–04:00")
        let cancelled = try timeline(["2026-04-05": [], "2026-04-12": []])
        precondition(cancelled.agenda(at: now).classes.first?.start == at(4, 19, 3, 15))

        week[3] = []
        let empty = try timeline(["2026-03-29": [skipped]])
        precondition(empty.agenda(at: now).day == at(3, 28, 0))
        let moved = try timeline(["2026-03-29": [skipped], "2026-04-21": [later]])
        precondition(moved.agenda(at: now).classes.first?.start == at(4, 21, 10))
        week[4] = [later]
        let monday = try timeline(["2026-03-29": [skipped]])
        precondition(monday.agenda(at: now).classes.first?.start == at(3, 30, 10))
        var invalid = skipped
        invalid["end"] = invalid["start"]
        week[4] = [invalid]
        let malformed = try timeline(["2026-04-21": [invalid]])
        precondition(malformed.agenda(at: now).classes.isEmpty)
    }

    static func checkDateLessons(_ schedule: WidgetSchedule, timeZone: TimeZone) {
        let pinned = ScheduleTimeline(schedule.selected(id: "pinned")!, timeZone: timeZone)!
        func at(_ month: Int, _ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            pinned.calendar.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour, minute: minute))!
        }
        let morning = at(3, 30, 9)
        precondition(pinned.agenda(at: morning, showing: morning).classes.isEmpty)
        let moved = pinned.agenda(at: morning).classes
        precondition(moved.count == 1 && moved[0].lesson.index == 1 && moved[0].start == at(4, 13, 12, 15))
        precondition(pinned.transitions(from: at(4, 13, 12)).contains(moved[0].start))
        precondition(pinned.agenda(at: at(4, 13, 12, 30)).phase == .current)
        precondition(pinned.agenda(at: at(4, 27, 9)).classes.map { $0.lesson.index } == [0, 1])
        precondition(pinned.agenda(at: at(4, 27, 12)).classes.first?.start == at(6, 8, 10))
        let single = ScheduleTimeline(schedule.selected(id: "single")!, timeZone: timeZone)!
        precondition(single.agenda(at: morning).classes.first?.start == at(10, 25, 10))
        precondition(single.agenda(at: at(10, 25, 11)).classes.isEmpty)

        var local = pinned.schedule
        local.autoSelectDay = false
        let fixed = ScheduleTimeline(local, timeZone: timeZone)!
        precondition(fixed.agenda(at: morning).day == at(3, 30, 0))
        precondition(fixed.agenda(at: morning).classes.isEmpty)
        precondition(fixed.agenda(at: morning, showing: at(4, 13, 0)).classes.first?.start == moved[0].start)
        precondition(fixed.agenda(at: at(4, 27, 10)).phase == .current)
        let evening = at(4, 27, 18)
        let finished = fixed.agenda(at: evening)
        precondition(finished.day == at(4, 27, 0) && finished.phase == .finished && finished.total == 2)
        let midnight = at(4, 28, 0)
        precondition(fixed.transitions(from: evening).dropFirst().first == midnight)
        precondition(fixed.agenda(at: midnight).day == midnight && fixed.agenda(at: midnight).classes.isEmpty)
    }

    static func checkBreakRows(_ data: Data) throws {
        var root = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        func lesson(_ index: Int, _ start: Int, _ end: Int) -> [String: Any] {
            ["index": index, "subject": "Class \(index)", "start": start, "end": end,
             "color": "#314BD2", "location": "A1"]
        }
        var databases = lesson(1, 600, 680)
        databases["subject"] = "Бази даних"
        root["days"] = [[lesson(0, 510, 590), databases, lesson(2, 790, 870)]]
        func makeTimeline() throws -> ScheduleTimeline {
            let schedule = try JSONDecoder().decode(WidgetSchedule.self, from: JSONSerialization.data(withJSONObject: root))
            return ScheduleTimeline(schedule, timeZone: TimeZone(identifier: "Europe/Kyiv")!)!
        }
        let timeline = try makeTimeline()
        func at(_ hour: Int, _ minute: Int) -> Date {
            timeline.calendar.date(from: DateComponents(year: 2026, month: 12, day: 22, hour: hour, minute: minute))!
        }
        func rows(_ hour: Int, _ minute: Int) -> [ScheduledClass] {
            timeline.agenda(at: at(hour, minute)).rows(breakTitle: "Перерва", freeTimeTitle: "Вільний час",
                                                      calendar: timeline.calendar)
        }
        func next(_ hour: Int, _ minute: Int) -> ScheduledClass? {
            let date = at(hour, minute)
            return timeline.agenda(at: date).nextClass(after: date)
        }
        let early = at(4, 13)
        precondition(timeline.agenda(at: early).phase == .upcoming)
        precondition(next(4, 13)?.start.timeIntervalSince(early) == 4 * 3600 + 17 * 60)
        precondition(timeline.transitions(from: early).dropFirst().first == at(8, 30))
        precondition(next(7, 0)?.start == at(8, 30))
        precondition(next(8, 30)?.lesson.subject == "Бази даних")
        precondition(next(9, 49)?.start == at(10, 0))
        precondition(next(9, 50)?.start == at(10, 0))
        precondition(next(9, 50)?.lesson.subject == "Бази даних")
        precondition(next(9, 50)?.start.timeIntervalSince(at(9, 50)) == 600)
        precondition(next(9, 59)?.start.timeIntervalSince(at(9, 59)) == 60)
        precondition(next(10, 0)?.start == at(13, 10))
        precondition(next(13, 10) == nil && next(14, 30) == nil)
        precondition(!rows(8, 29).contains { $0.isBreak })
        let before = rows(9, 49)
        precondition(before.map { $0.lesson.subject } == ["Class 0", "Перерва", "Бази даних", "Class 2"])
        precondition(Set(before.map(\.rowID)).count == before.count)
        precondition(before[1].isBreak && before[1].timeRange == "09:50–10:00")
        let pause = rows(9, 50)
        precondition(pause.map(\.rowID) == before.dropFirst().map(\.rowID))
        precondition(next(9, 49)?.url == pause[1].url && next(9, 50)?.url == pause[1].url)
        precondition(pause.map { $0.lesson.subject } == ["Перерва", "Бази даних", "Class 2"])
        precondition(pause[0].isCurrent(at: at(9, 50)) && !pause[0].isCurrent(at: at(10, 0)))
        precondition(pause[0].lesson.location.isEmpty && pause[0].url == pause[1].url)
        precondition(timeline.agenda(at: at(9, 55)).total == 3)
        let resumed = rows(10, 0)
        precondition(resumed.map { $0.lesson.subject } == ["Бази даних", "Перерва", "Class 2"])
        precondition(resumed[1].timeRange == "11:20–13:10")
        precondition(rows(11, 20).first?.isBreak == true)
        precondition(rows(13, 10).count == 1 && rows(13, 10).first?.isBreak == false)
        precondition(!rows(14, 30).contains { $0.isBreak })
        let browsing = timeline.agenda(at: at(9, 55), showing: at(0, 0).addingTimeInterval(86400))
        precondition(browsing.nextClass(after: at(9, 55)) == nil)
        precondition(browsing.rows(breakTitle: "Break", freeTimeTitle: "Free time").count == 3)
        precondition(Set(browsing.classes.map(\.rowID)).isDisjoint(with: before.map(\.rowID)))

        let full = (0..<6).map { lesson($0, 510 + 90 * $0, 590 + 90 * $0) }
        root["anchor"] = "2026-12-22"
        root["days"] = [full, [full[0]], full, [], Array(full.prefix(3))]
        let varied = try makeTimeline()
        func unexpectedTitle() -> String { preconditionFailure("Browsing does not display breaks") }
        func browse(_ offset: Int) -> [ScheduledClass.RowID] {
            let day = varied.calendar.date(byAdding: .day, value: offset, to: at(0, 0))!
            let agenda = varied.agenda(at: early, showing: day)
            return agenda.rows(breakTitle: unexpectedTitle(), freeTimeTitle: unexpectedTitle()).map(\.rowID)
        }
        let pages = [1, 2, 3, 4, 3, 2, 1].map(browse)
        precondition(pages.map(\.count) == [1, 6, 0, 3, 0, 6, 1])
        precondition(pages[0] == pages[6] && pages[1] == pages[5])
        precondition(Set(pages[1]).isDisjoint(with: pages[0] + pages[3]))

        var first = lesson(0, 510, 590)
        first["freeFrom"] = 480
        var last = lesson(2, 790, 870)
        last["freeFrom"] = 680
        root["days"] = [[first, lesson(1, 600, 680), last]]
        let withFreeTime = try makeTimeline()
        let morning = at(8, 15)
        precondition(withFreeTime.agenda(at: morning).nextClass(after: morning)?.start == at(8, 30))
        func gaps(_ hour: Int, _ minute: Int) -> [String] {
            let agenda = withFreeTime.agenda(at: at(hour, minute))
            return agenda.rows(breakTitle: "Break", freeTimeTitle: "Free time", calendar: withFreeTime.calendar)
                .filter { $0.isBreak }.map { $0.lesson.subject + " " + $0.timeRange }
        }
        precondition(withFreeTime.transitions(from: at(7, 59)).contains(at(8, 0)))
        precondition(gaps(7, 59).isEmpty)
        precondition(gaps(8, 0) == ["Free time 08:00–08:30"])
        precondition(gaps(8, 30) == ["Break 09:50–10:00"])
        precondition(gaps(9, 50) == ["Break 09:50–10:00"])
        precondition(gaps(10, 0) == ["Free time 11:20–13:10"])
        precondition(gaps(11, 20) == ["Free time 11:20–13:10"])
        precondition(gaps(13, 10).isEmpty)

        root["is24Hour"] = false
        root["days"] = [[lesson(0, 510, 630), lesson(1, 600, 615), lesson(2, 630, 680), lesson(3, 790, 870)]]
        let concurrent = try makeTimeline().agenda(at: at(10, 5))
        let overlap = concurrent.rows(breakTitle: "Break", freeTimeTitle: "Free time", calendar: timeline.calendar)
        precondition(concurrent.nextClass(after: at(10, 5))?.startLabel == "10:30 AM")
        precondition(overlap.filter { $0.isBreak }.map { $0.timeRange } == ["11:20 AM–1:10 PM"])

        root["days"] = [(0..<40).map { index in
            lesson(index, 360 + index * 20, 375 + index * 20)
        }]
        let packed = try makeTimeline()
        let start = at(6, 0)
        let batch = packed.transitions(from: start)
        let deadline = at(18, 0)
        let refill = ScheduleTimeline.refreshDate(for: batch, by: deadline)
        precondition(refill > start && refill < batch.last!)
        precondition(ScheduleTimeline.refreshDate(for: batch, by: at(6, 30)) == at(6, 30))
        let changes = Set(batch + packed.transitions(from: refill))
        for index in 0..<40 {
            let time = start.addingTimeInterval(TimeInterval(index * 1200))
            let end = time.addingTimeInterval(900)
            precondition(changes.contains(time) && changes.contains(end))
            let current = packed.agenda(at: time)
            precondition(current.nextClass(after: time)?.lesson.index == (index < 39 ? index + 1 : nil))
            precondition(current.position == index + 1 && current.total == 40)
            let items = current.rows(breakTitle: "Break", freeTimeTitle: "Free time", calendar: packed.calendar)
            precondition(items.first?.lesson.index == index && items.last?.lesson.index == 39)
            precondition(items.filter { $0.isBreak }.count == (index == 39 ? 0 : 1))
            if index < 39 {
                precondition(items[1].isBreak && items[2].lesson.index == index + 1)
                let gap = packed.agenda(at: end).rows(breakTitle: "Break", freeTimeTitle: "Free time",
                                                     calendar: packed.calendar)
                precondition(gap.count == 40 - index && gap[0].isBreak && gap[1].lesson.index == index + 1)
            } else {
                precondition(packed.agenda(at: end).phase == .finished)
            }
        }
    }

    @MainActor
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        try checkSnapshot(data)
        try checkClockChanges(data)
        try checkSkippedHour(data)
        try checkBreakRows(data)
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
        checkDateLessons(schedule, timeZone: timeline.calendar.timeZone)
        checkDateLessons(schedule, timeZone: TimeZone(identifier: "America/Los_Angeles")!)
        precondition(timeline.transitions(from: local(30, 8)).dropFirst().first == local(30, 8, 30))
        checkNavigation(timeline.calendar, at: morning, target: local(31, 0))
        checkNavigation(timeline.calendar, at: local(29, 9), target: local(30, 0))
        let upcoming = timeline.agenda(at: local(30, 8))
        let free = timeline.agenda(at: morning)
        precondition(free.phase == .intermission(since: local(30, 8, 30)))
        precondition(free.progressInterval == (local(30, 8, 30)...local(30, 10)))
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
