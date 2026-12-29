import SwiftUI
import WidgetKit

private struct StudyEntry: TimelineEntry {
    let date: Date
    let block: WidgetSchedule.StudyBlock?
    var style: String?
    var emptyMessage: LocalizedStringKey?
    var locale = Locale.current
}

private struct StudyProvider: TimelineProvider {
    func placeholder(in context: Context) -> StudyEntry {
        let now = Date()
        let start = now.timeIntervalSince1970 + 900
        return StudyEntry(date: now, block: .init(title: NSLocalizedString("widget.preview_math", comment: ""),
                                                  start: start * 1000, end: (start + 1800) * 1000))
    }

    private func entries(snapshot: Bool = false) -> [StudyEntry] {
        let now = Date()
        guard let root = WidgetSchedule.read(), WidgetCloud.cached(root, scope: root.cloudScope) != nil else {
            return [StudyEntry(date: now, block: nil)]
        }
        let empty: LocalizedStringKey = root.study == nil ? "weekly_planner.widget_empty" : "weekly_planner.nothing_to_export"
        let locale = Locale(identifier: root.locale)
        return root.studyTransitions(from: now, snapshot: snapshot).map {
            StudyEntry(date: $0.date, block: $0.block, style: root.widgetStyle, emptyMessage: empty, locale: locale)
        }
    }

    func getSnapshot(in context: Context, completion: @escaping (StudyEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : entries(snapshot: true)[0])
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<StudyEntry>) -> Void) {
        let values = entries()
        let policy: TimelineReloadPolicy
        if values[0].emptyMessage == nil {
            policy = .after(values[0].date.addingTimeInterval(21600))
        } else {
            policy = values.count > 1 ? .atEnd : .never
        }
        completion(Timeline(entries: values, policy: policy))
    }
}

struct StudyWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PlanItStudy", provider: StudyProvider()) { entry in
            let content = VStack(alignment: .leading, spacing: 6) {
                if let block = entry.block {
                    Label(LocalizedStringKey(block.startsAt <= entry.date ? "widget.now" : "weekly_planner.widget_title"),
                          systemImage: "checklist").font(.caption.bold()).foregroundStyle(.secondary)
                    Text(block.title).font(.headline).lineLimit(3)
                    Text(block.startsAt, format: .dateTime.weekday().hour().minute())
                        .font(.subheadline).monospacedDigit()
                } else {
                    Text(entry.emptyMessage ?? "widget.open_app")
                        .font(.subheadline)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .environment(\.locale, entry.locale)
            .privacySensitive()
            .widgetURL(URL(string: "planit://settings/premium/planner"))
            if #available(iOS 17.0, *) {
                content.containerBackground(for: .widget) { WidgetSurface(style: entry.style) }
            } else {
                content.padding().background { WidgetSurface(style: entry.style) }
            }
        }
        .configurationDisplayName("weekly_planner.widget_title")
        .description("weekly_planner.widget_desc")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
