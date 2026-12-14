import AppIntents
import Foundation
import WidgetKit

@available(iOS 17.0, *)
struct ScheduleChoice: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "common.schedule"
    static var defaultQuery = ScheduleQuery()

    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
    var scheduleID: String? { Self.scheduleID(for: id) }

    static func scheduleID(for id: String) -> String? {
        id.hasPrefix("schedule:") ? String(id.dropFirst("schedule:".count)) : nil
    }

    static var active: Self { Self(id: "active", name: String(localized: "widget.follow_app")) }
}

@available(iOS 17.0, *)
struct ScheduleQuery: EntityQuery {
    func defaultResult() async -> ScheduleChoice? { .active }

    func suggestedEntities() async throws -> [ScheduleChoice] {
        let root = WidgetSchedule.read()
        let choices = root?.choices.compactMap { WidgetCloud.cached($0, scope: root?.cloudScope) } ?? []
        return [.active] + choices.map { ScheduleChoice(id: "schedule:" + $0.scheduleId, name: $0.name) }
    }

    func entities(for identifiers: [String]) async throws -> [ScheduleChoice] {
        let root = identifiers.contains { $0 != "active" } ? WidgetSchedule.read() : nil
        return identifiers.map { id in
            if id == "active" { return .active }
            if let scheduleID = ScheduleChoice.scheduleID(for: id), let root,
               let local = root.selected(id: scheduleID),
               let schedule = WidgetCloud.cached(local, scope: root.cloudScope) {
                return ScheduleChoice(id: id, name: schedule.name)
            }
            return ScheduleChoice(id: id, name: String(localized: "widget.unavailable"))
        }
    }
}

@available(iOS 17.0, *)
struct AgendaConfiguration: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "common.schedule"

    @Parameter(title: "common.schedule")
    var schedule: ScheduleChoice?

    @Parameter(title: "widget.short_name")
    var shortName: String?
}

@available(iOS 17.0, *)
struct ShowAgendaDay: AppIntent {
    static var title: LocalizedStringResource = "widget.browse_day"
    static var isDiscoverable: Bool { false }

    @Parameter(title: "common.schedule")
    var navigationID: String

    @Parameter(title: "schedule.header.view_day")
    var day: Date?

    @Parameter(title: "widget.browse_day")
    var offset: Int?

    init() {}

    init(navigationID: String, day: Date?, offset: Int = 0) {
        self.navigationID = navigationID
        self.day = day
        self.offset = offset
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        AgendaNavigation.select(day, offset: offset ?? 0, for: navigationID, at: Date(), defaults: WidgetSchedule.defaults)
        return .result()
    }
}

@available(iOS 17.0, *)
struct ConfiguredScheduleProvider: AppIntentTimelineProvider {
    private func provider(for configuration: AgendaConfiguration, in context: Context) -> ScheduleProvider {
        let title = configuration.shortName?.trimmingCharacters(in: .whitespacesAndNewlines)
        return ScheduleProvider(scheduleID: configuration.schedule?.scheduleID,
                                shortName: title?.isEmpty == false ? title : nil,
                                allowsNavigation: context.family == .systemLarge)
    }

    func placeholder(in context: Context) -> ScheduleEntry {
        ScheduleProvider().placeholder(in: context)
    }

    func snapshot(for configuration: AgendaConfiguration, in context: Context) async -> ScheduleEntry {
        let provider = provider(for: configuration, in: context)
        return context.isPreview ? provider.placeholder(in: context) : provider.snapshot()
    }

    func timeline(for configuration: AgendaConfiguration, in context: Context) async -> Timeline<ScheduleEntry> {
        await provider(for: configuration, in: context).timeline()
    }
}
