import AppIntents
import SwiftUI
import WidgetKit

@main
struct PlanItWidgets: WidgetBundle {
    var body: some Widget {
        AgendaWidget()
        StudyWidget()
        ClassActivityWidget()
        FocusActivityWidget()
    }
}

struct AgendaWidget: Widget {
    private let kind = "PlanItAgenda"

    var body: some WidgetConfiguration {
        let agenda = configuration()
            .configurationDisplayName("widget.classes")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])

        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            return agenda.pushHandler(AgendaPushHandler.self)
        }
        #endif
        return agenda
    }

    private func configuration() -> some WidgetConfiguration {
        if #available(iOS 17.0, *) {
            return AppIntentConfiguration(kind: kind, intent: AgendaConfiguration.self,
                                          provider: ConfiguredScheduleProvider()) { entry in
                AgendaView(entry: entry)
            }
            .description("widget.gallery_description")
            .contentMarginsDisabled()
        } else {
            return StaticConfiguration(kind: kind, provider: ScheduleProvider()) { entry in
                AgendaView(entry: entry)
            }
            .description("widget.gallery_legacy")
        }
    }
}

private struct AgendaView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.showsWidgetContainerBackground) private var showsBackground
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var twoLineStripeHeight: CGFloat = 38
    let entry: ScheduleEntry

    private var small: Bool { family == .systemSmall }
    private var large: Bool { family == .systemLarge }
    private var showsDayBar: Bool { large && entry.navigationID != nil }
    private var displayedDay: Date? { showsDayBar ? entry.agenda?.day : nil }

    private var usesLessonColor: Bool { renderingMode == .fullColor && showsBackground }

    private var currentFill: LessonFill? {
        guard usesLessonColor, entry.agenda?.phase == .current, let first = entry.classes.first else { return nil }
        return LessonFill(first)
    }

    private func accent(_ item: ScheduledClass, ink: Color) -> Color {
        guard usesLessonColor, entry.agenda?.phase != .current else { return ink }
        return item.accent(in: scheme)
    }

    var body: some View {
        let fill = currentFill
        if #available(iOS 17.0, *) {
            content(fill).containerBackground(for: .widget) { background(fill) }
        } else {
            content(fill).background { background(fill) }
        }
    }

    private func focusHeight(_ height: CGFloat) -> CGFloat {
        if small || entry.classes.count < 2 { return height }
        if !large { return height * 0.61 }
        let rows = min(entry.classes.count - 1, 4)
        let minimum: CGFloat = typeSize >= .xxLarge ? 178 : 156
        return min(height * 0.54, max(minimum, height - CGFloat(rows) * 68))
    }

    private func background(_ fill: LessonFill?) -> some View {
        GeometryReader { proxy in
            WidgetSurface(style: entry.widgetStyle)
            if let fill {
                fill.frame(height: focusHeight(proxy.size.height))
            } else if usesLessonColor, entry.widgetStyle == nil, let first = entry.classes.first {
                first.wash(in: scheme)
            }
        }
        .animation(nil, value: displayedDay)
    }

    private func content(_ fill: LessonFill?) -> some View {
        GeometryReader { proxy in
            let ink = fill?.foreground ?? .primary
            VStack(spacing: 0) {
                if showsDayBar {
                    dayBar(ink: ink, labelWidth: proxy.size.width * 0.36)
                        .padding(.horizontal, 16)
                        .padding(.top, 9)
                        .padding(.bottom, 3)
                }
                agendaContent(size: proxy.size, ink: ink)
            }
            .animation(nil, value: displayedDay)
        }
        .environment(\.locale, entry.locale)
        .privacySensitive()
        .widgetURL(entry.classes.first?.url ?? URL(string: "planit://"))
    }

    @ViewBuilder
    private func agendaContent(size: CGSize, ink: Color) -> some View {
        if let first = entry.classes.first {
            let focus = focusHeight(size.height)
            VStack(spacing: 0) {
                if small {
                    compact(first, ink: ink)
                        .padding(size.width < 155 ? 12 : 15)
                } else {
                    featured(first, ink: ink, height: focus)
                    if entry.classes.count > 1 {
                        following(height: size.height - focus)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                if entry.navigationID == nil || entry.isBrowsing {
                    Text(entry.name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                HStack {
                    Text(entry.heading).font(.headline).minimumScaleFactor(0.8)
                    if !small {
                        Spacer(minLength: 4)
                        assistantLink(ink)
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder
    private func dayBar(ink: Color, labelWidth: CGFloat) -> some View {
        if #available(iOS 17.0, *), let id = entry.navigationID, let day = entry.agenda?.day {
            let calendar = Calendar.current
            HStack(spacing: 4) {
                dayButton(-1, from: day, id: id)
                Text(entry.dayLabel)
                    .invalidatableContent()
                    .font(.subheadline.weight(.semibold))
                    .frame(width: labelWidth)
                    .layoutPriority(1)
                dayButton(1, from: day, id: id)
                Spacer(minLength: 4)
                if entry.isBrowsing {
                    let today = calendar.startOfDay(for: entry.date)
                    Button(intent: ShowAgendaDay(navigationID: id, day: day == today ? nil : today)) {
                        Text(entry.text(day == today ? "widget.now" : "common.today"))
                            .font(.footnote.weight(.semibold))
                            .padding(.horizontal, 10).frame(height: 30)
                            .background(ink.opacity(0.12), in: Capsule())
                    }
                    .buttonStyle(.plain)
                } else {
                    scheduleName(ink: ink)
                }
            }
            .foregroundStyle(ink)
            .lineLimit(1).minimumScaleFactor(0.78)
        }
    }

    @available(iOS 17.0, *)
    private func dayButton(_ direction: Int, from day: Date, id: String) -> some View {
        Button(intent: ShowAgendaDay(navigationID: id, day: day, offset: direction)) {
            Image(systemName: direction < 0 ? "chevron.left" : "chevron.right")
                .font(.footnote.weight(.semibold))
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(entry.text(direction < 0 ? "schedule.header.previous_day" : "schedule.header.next_day")))
    }

    private func scheduleName(ink: Color) -> some View {
        Text(entry.name)
            .font(.caption)
            .foregroundStyle(entry.agenda?.phase == .current ? ink : Color.secondary)
            .lineLimit(1).truncationMode(.tail)
    }

    @ViewBuilder
    private func status(_ item: ScheduledClass) -> some View {
        if let interval = entry.agenda?.progressInterval {
            HStack(spacing: 4) {
                Text(entry.heading)
                Text(timerInterval: interval, countsDown: true)
                    .monospacedDigit().frame(width: small ? 60 : 68, alignment: .leading)
            }
        } else if entry.agenda?.phase == .upcoming {
            if #available(iOS 18.0, *) {
                Text(.currentDate, format: .reference(to: item.start))
            } else if entry.date >= item.countdownStart {
                HStack(spacing: 4) {
                    Text(entry.heading)
                    Text(item.start, style: .relative)
                }
            } else {
                Text(entry.heading)
            }
        } else {
            Text(entry.heading)
        }
    }

    @ViewBuilder
    private func assistantLink(_ ink: Color) -> some View {
        if !small, let url = entry.assistantURL, let label = entry.assistantLabel {
            Link(destination: url) {
                Image(systemName: "sparkles").font(.body)
                    .frame(width: 32, height: 30)
                    .background(ink.opacity(0.12), in: Capsule())
            }
            .foregroundStyle(ink)
            .accessibilityLabel(Text(label))
        }
    }

    private func header(_ item: ScheduledClass, ink: Color) -> some View {
        HStack(spacing: 6) {
            status(item)
                .fontWeight(.semibold)
                .foregroundStyle(accent(item, ink: ink))
                .layoutPriority(1)
            Spacer(minLength: 0)
            if !small, let nextDay = entry.nextDayLabel, entry.navigationID == nil {
                Text(nextDay).foregroundStyle(.secondary).layoutPriority(2)
            } else if large, let summary = entry.summary {
                Text(summary).font(.caption.weight(.medium)).monospacedDigit()
                    .foregroundStyle(entry.agenda?.phase == .current ? ink : Color.secondary)
                    .layoutPriority(2)
            } else if entry.navigationID == nil && !small {
                scheduleName(ink: ink)
                    .frame(maxWidth: entry.hasShortName ? 120 : nil, alignment: .trailing)
                    .layoutPriority(entry.hasShortName ? 2 : 0)
            } else if small && entry.hasShortName {
                ViewThatFits(in: .horizontal) {
                    scheduleName(ink: ink).fixedSize(horizontal: true, vertical: false)
                    Color.clear.frame(width: 0, height: 0)
                }
            }
            assistantLink(ink)
        }
        .font(.footnote).lineLimit(1).minimumScaleFactor(0.78)
    }

    private func compact(_ item: ScheduledClass, ink: Color) -> some View {
        let lesson = item.lesson
        let live = entry.agenda?.phase == .current
        return VStack(alignment: .leading, spacing: 3) {
            header(item, ink: ink)
            if let next = entry.nextDayLabel {
                Text(next).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            progress(item, ink: ink)
            Spacer(minLength: 0)
            Text(lesson.subject)
                .font(.headline).tracking(-0.3)
                .lineLimit(3).minimumScaleFactor(0.76)
                .padding(.leading, live ? 0 : 11)
                .overlay(alignment: .leading) { if !live { stripe(item) } }
            Spacer(minLength: 0)
            Text(item.timeRange).font(.subheadline.weight(.semibold)).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.75)
            location(lesson, color: live ? ink : .secondary)
        }
        .foregroundStyle(ink)
        .accessibilityElement(children: .combine)
    }

    private func featured(_ item: ScheduledClass, ink: Color, height: CGFloat) -> some View {
        let live = entry.agenda?.phase == .current
        let title: Font = height > 205 ? .title2 : (large ? .title3 : .headline)
        return VStack(alignment: .leading, spacing: 3) {
            header(item, ink: ink)
            Spacer(minLength: 0)
            classRow(item, font: title.weight(.semibold), live: live, ink: ink)
                .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            progress(item, ink: ink)
        }
        .foregroundStyle(ink)
        .padding(.horizontal, 16)
        .padding(.top, showsDayBar ? 0 : (large ? 9 : 11))
        .padding(.bottom, 10)
        .frame(height: showsDayBar ? nil : height)
        .overlay(alignment: .bottom) {
            if !live && entry.classes.count > 1 { Divider().padding(.horizontal, 16) }
        }
    }

    private func following(height: CGFloat) -> some View {
        let upcoming = entry.classes.dropFirst()
        let hasRooms = upcoming.prefix(4).contains { !$0.lesson.location.isEmpty }
        let minHeight: CGFloat = typeSize >= .xxLarge ? 66 : (hasRooms ? 56 : 49)
        let capacity = large ? max(1, min(4, Int(height / minHeight))) : 1
        let rows = upcoming.prefix(capacity)
        let rowHeight = height / CGFloat(rows.count)
        return VStack(spacing: 0) {
            ForEach(rows.indices, id: \.self) { index in
                let item = rows[index]
                let row = classRow(item, font: .subheadline.weight(.medium), live: false, ink: .primary)
                    .frame(height: rowHeight)
                    .contentShape(Rectangle())
                    .accessibilityElement(children: .combine)
                if let url = item.url {
                    Link(destination: url) { row }.buttonStyle(.plain)
                } else {
                    row
                }
            }
        }
        .padding(.horizontal, 16)
    }

    private func classRow(_ item: ScheduledClass, font: Font, live: Bool, ink: Color) -> some View {
        let lesson = item.lesson
        let muted = live ? ink : Color.secondary
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(lesson.subject).font(font).tracking(-0.25)
                    .lineLimit(2).minimumScaleFactor(0.8)
                location(lesson, color: muted)
            }
            .multilineTextAlignment(.leading)
            .padding(.leading, live ? 0 : 13)
            .overlay(alignment: .leading) { if !live { stripe(item) } }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 1) {
                Text(item.startLabel).font(.subheadline.weight(.semibold))
                Text(item.endLabel).font(.footnote).foregroundStyle(muted)
            }
            .lineLimit(1).monospacedDigit().minimumScaleFactor(0.78).layoutPriority(1)
        }
        .foregroundStyle(ink)
    }

    @ViewBuilder
    private func location(_ lesson: WidgetSchedule.Lesson, color: Color) -> some View {
        if !lesson.location.isEmpty {
            Text(lesson.location).font(.caption).foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.8)
        }
    }

    private func stripe(_ item: ScheduledClass) -> some View {
        LinearGradient(gradient: item.stripeGradient, startPoint: .top, endPoint: .bottom)
            .frame(width: 4, height: min(twoLineStripeHeight, 44))
            .clipShape(Capsule())
            .widgetAccentable().accessibilityHidden(true)
    }

    @ViewBuilder
    private func progress(_ item: ScheduledClass, ink: Color) -> some View {
        if let interval = entry.agenda?.progressInterval {
            ProgressView(timerInterval: interval, countsDown: true) {
                EmptyView()
            } currentValueLabel: {
                EmptyView()
            }
            .progressViewStyle(.linear).tint(accent(item, ink: ink)).frame(height: 3).clipped()
            .accessibilityHidden(true)
        }
    }
}
