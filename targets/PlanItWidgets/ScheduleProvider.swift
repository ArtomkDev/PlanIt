import Foundation
import WidgetKit

struct ScheduleEntry: TimelineEntry {
    let date: Date
    let name: String
    var heading: String
    var agenda: AgendaDay?
    var dayLabel = ""
    var nextDayLabel: String?
    var navigationID: String?
    var isBrowsing = false
    var hasShortName = false
    var locale = Locale.current
    var widgetStyle: String?
    var assistantLabel: String?
    var assistantURL: URL?

    var classes: [ScheduledClass] { agenda?.classes ?? [] }

    func text(_ key: String) -> String {
        let language = locale.language.languageCode?.identifier ?? "en"
        let bundle = Bundle.main.url(forResource: language, withExtension: "lproj")
            .flatMap { Bundle(url: $0) } ?? .main
        return bundle.localizedString(forKey: key, value: nil, table: nil)
    }

    var summary: String? {
        guard let agenda, agenda.total > 1, let first = classes.first,
              let last = classes.max(by: { $0.end < $1.end }) else { return nil }
        if agenda.phase == .overview || agenda.phase == .finished {
            return first.startLabel + "–" + last.endLabel
        }
        return text("widget.day_progress")
            .replacingOccurrences(of: "{position}", with: String(agenda.position))
            .replacingOccurrences(of: "{total}", with: String(agenda.total))
            .replacingOccurrences(of: "{time}", with: last.endLabel)
    }
}

struct ScheduleProvider: TimelineProvider {
    var scheduleID: String?
    var shortName: String?
    var allowsNavigation = false

    func placeholder(in context: Context) -> ScheduleEntry {
        let date = Date()
        let calendar = Calendar.current
        let samples = [
            ("widget.preview_math", "#314BD2"),
            ("widget.preview_physics", "#F58B28"),
            ("widget.preview_art", "#D3579F"),
            ("widget.preview_music", "#119B85"),
            ("widget.preview_code", "#8866DD"),
        ]
        let gradient = WidgetSchedule.LessonGradient(radial: false, angle: 32, stops: [
            .init(color: samples[0].1, position: 0), .init(color: "#007D86", position: 1),
        ])
        func minutes(_ time: Date) -> Int {
            calendar.component(.hour, from: time) * 60 + calendar.component(.minute, from: time)
        }
        let classes = samples.enumerated().map { index, sample in
            let start = date.addingTimeInterval(Double(index * 3600 - 1200))
            let end = start.addingTimeInterval(2700)
            let lesson = WidgetSchedule.Lesson(
                index: index, start: minutes(start), end: minutes(end),
                subject: NSLocalizedString(sample.0, comment: ""), location: "A\(index + 1)", color: sample.1
            )
            return ScheduledClass(lesson: lesson, start: start, end: end, url: nil,
                                  gradient: index == 0 ? gradient : nil)
        }
        let agenda = AgendaDay(day: calendar.startOfDay(for: date), phase: .current,
                               classes: classes, total: classes.count)
        return ScheduleEntry(date: date, name: "PlanIt", heading: String(localized: "widget.time_left"),
                             agenda: agenda, dayLabel: date.formatted(.dateTime.weekday().day().month()))
    }

    func getSnapshot(in context: Context, completion: @escaping (ScheduleEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : snapshot())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ScheduleEntry>) -> Void) {
        Task { completion(await timeline()) }
    }

    private func navigation(for root: WidgetSchedule?) -> AgendaNavigation? {
        guard let root, let local = root.selected(id: scheduleID) else { return nil }
        return AgendaNavigation(scope: root.cloudScope, scheduleID: local.scheduleId, followsApp: scheduleID == nil,
                                shortName: shortName, defaults: WidgetSchedule.defaults)
    }

    private func loadTimeline(_ root: WidgetSchedule?) -> ScheduleTimeline? {
        guard let root, let local = root.selected(id: scheduleID),
              let schedule = WidgetCloud.cached(local, scope: root.cloudScope) else { return nil }
        return ScheduleTimeline(schedule)
    }

    func snapshot() -> ScheduleEntry {
        let root = WidgetSchedule.read()
        return entry(at: Date(), timeline: loadTimeline(root), navigation: allowsNavigation ? navigation(for: root) : nil)
    }

    func timeline() async -> Timeline<ScheduleEntry> {
        var root = WidgetSchedule.read()
        let interaction = self.navigation(for: root)
        var navigation = allowsNavigation ? interaction : nil
        let cloud: Bool
        // Matching smaller widgets can reload too. Only the large one follows the selected day.
        let localReload = interaction?.prefersLocalTimeline(at: Date()) == true
        if localReload {
            cloud = root?.cloudScope != nil
        } else {
            cloud = await WidgetCloud.shared.refresh(root: root, scheduleID: scheduleID)
            root = WidgetSchedule.read()
            navigation = allowsNavigation ? self.navigation(for: root) : nil
        }
        let now = Date()
        guard let timeline = loadTimeline(root) else {
            // The shared container can be unavailable before the first unlock after a restart.
            let empty = entry(at: now, timeline: nil, navigation: nil)
            return Timeline(entries: [empty], policy: .after(now.addingTimeInterval(cloud ? 1800 : 21600)))
        }
        let dates: [Date]
        let delay: TimeInterval
        if localReload {
            let selected = navigation?.day(at: now, calendar: timeline.calendar)
            dates = timeline.navigationTransitions(from: now, showing: selected, resetAt: navigation?.resetAt)
            delay = cloud ? 60 : 600
        } else {
            dates = timeline.transitions(from: now, resetAt: navigation?.resetAt)
            delay = cloud ? 1800 : 12 * 3600
        }
        let entries = dates.map { entry(at: $0, timeline: timeline, navigation: navigation) }
        let refresh = ScheduleTimeline.refreshDate(for: dates, by: now.addingTimeInterval(delay))
        return Timeline(entries: entries, policy: .after(refresh))
    }

    private func entry(at date: Date, timeline: ScheduleTimeline?, navigation: AgendaNavigation?) -> ScheduleEntry {
        guard let timeline else {
            let message = scheduleID == nil ? String(localized: "widget.open_app") : String(localized: "widget.choose_another")
            return ScheduleEntry(date: date, name: "PlanIt", heading: message)
        }
        let schedule = timeline.schedule
        let locale = Locale(identifier: schedule.locale)
        let calendar = timeline.calendar
        let selected = navigation?.day(at: date, calendar: calendar)
        let agenda = timeline.agenda(at: date, showing: selected)
        let format = Date.FormatStyle().weekday(.abbreviated).day().month(.abbreviated).locale(locale)
        let dayLabel = agenda.day.formatted(format)
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: date))
        let relativeDay = agenda.day == tomorrow ? schedule.labels.tomorrow : dayLabel
        let name = shortName ?? schedule.name
        var result = ScheduleEntry(date: date, name: name, heading: schedule.labels.empty,
                                   agenda: agenda, dayLabel: dayLabel, navigationID: navigation?.id,
                                   isBrowsing: selected != nil && agenda.phase == .overview,
                                   hasShortName: shortName != nil, locale: locale, widgetStyle: schedule.widgetStyle)
        if let label = schedule.assistant {
            var components = URLComponents(string: "planit://settings/assistant")
            components?.queryItems = [URLQueryItem(name: "scheduleId", value: schedule.scheduleId)]
            result.assistantLabel = label
            result.assistantURL = components?.url
        }
        guard let first = agenda.classes.first else { return result }
        switch agenda.phase {
        case .current:
            result.heading = schedule.labels.timeLeft ?? schedule.labels.now
        case .upcoming:
            result.heading = schedule.labels.startsIn ?? result.text("widget.starts_in")
        case .intermission(let start):
            result.heading = result.text(first.freeTimeStart == start ? "schedule.day_schedule.free_time" : "schedule.day_schedule.break")
        case .finished:
            result.heading = result.text("widget.finished")
            if !calendar.isDate(agenda.day, inSameDayAs: date) { result.nextDayLabel = relativeDay }
        case .overview:
            if result.isBrowsing {
                result.heading = name
            } else {
                result.heading = navigation != nil && relativeDay == dayLabel ? schedule.labels.next : relativeDay
            }
        }
        return result
    }
}
