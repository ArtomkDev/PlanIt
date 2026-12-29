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

struct WidgetSurface: View {
    @Environment(\.colorScheme) private var scheme
    let style: String?

    private var colors: [Color] {
        switch style {
        case "ocean":
            return scheme == .dark
                ? [Color(red: 0.03, green: 0.23, blue: 0.30), Color(red: 0.02, green: 0.08, blue: 0.18)]
                : [Color(red: 0.75, green: 0.95, blue: 0.97), Color(red: 0.93, green: 0.97, blue: 1)]
        case "plum":
            return scheme == .dark
                ? [Color(red: 0.32, green: 0.14, blue: 0.27), Color(red: 0.14, green: 0.10, blue: 0.19)]
                : [Color(red: 1, green: 0.85, blue: 0.93), Color(red: 0.97, green: 0.94, blue: 1)]
        default:
            // iOS lightens dark widgets with the same gradient as dark icons, so only pure black matches them.
            return [scheme == .dark ? .black : .white]
        }
    }

    var body: some View {
        LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing)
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
    private let rows: [ScheduledClass]

    init(entry: ScheduleEntry) {
        self.entry = entry
        rows = entry.agenda?.rows(breakTitle: entry.text("schedule.day_schedule.break"),
                                  freeTimeTitle: entry.text("schedule.day_schedule.free_time")) ?? []
    }

    private var small: Bool { family == .systemSmall }
    private var large: Bool { family == .systemLarge }
    private var countdownClass: ScheduledClass? {
        guard small || entry.agenda?.phase == .upcoming else { return nil }
        return entry.agenda?.nextClass(after: entry.date)
    }
    private var firstRow: ScheduledClass? { countdownClass ?? rows.first }
    private var live: Bool { entry.agenda?.phase == .current || rows.first?.isBreak == true }
    private var showsDayBar: Bool { large && entry.navigationID != nil }
    private var displayedDay: Date? { showsDayBar ? entry.agenda?.day : nil }
    private var dayBarHeight: CGFloat { showsDayBar ? 46 : 0 }

    private var usesLessonColor: Bool { renderingMode == .fullColor && showsBackground }

    private var currentFill: LessonFill? {
        guard usesLessonColor, live, let first = firstRow else { return nil }
        return LessonFill(first)
    }

    private func accent(_ item: ScheduledClass, ink: Color) -> Color {
        guard usesLessonColor, !live else { return ink }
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
        if small || rows.count < 2 { return height }
        if !large { return height * (showsCompactPair ? 0.56 : 0.61) }
        let count = min(rows.count - 1, 4)
        let minimum: CGFloat = typeSize >= .xxLarge ? 178 : 156
        return min(height * 0.54, max(minimum, height - CGFloat(count) * 68))
    }

    private var showsCompactPair: Bool {
        !small && !large && rows.count >= 3 && (rows[0].isBreak || rows[1].isBreak) && typeSize < .xxLarge
    }

    private func background(_ fill: LessonFill?) -> some View {
        GeometryReader { proxy in
            WidgetSurface(style: entry.widgetStyle)
            if let fill {
                fill.frame(height: focusHeight(proxy.size.height))
            } else if scheme == .light, usesLessonColor, entry.widgetStyle == nil, let first = entry.classes.first {
                first.wash
            }
        }
        .animation(nil, value: displayedDay)
    }

    private func content(_ fill: LessonFill?) -> some View {
        GeometryReader { proxy in
            let ink = fill?.foreground ?? .primary
            VStack(spacing: 0) {
                if let day = displayedDay {
                    dayBar(ink: ink, labelWidth: proxy.size.width * 0.36)
                        .padding(.horizontal, 16)
                        .padding(.top, 9)
                        .frame(height: dayBarHeight, alignment: .top)
                    // Replace the whole day so WidgetKit never moves a row between two different layouts.
                    agendaContent(size: proxy.size, ink: ink)
                        .frame(height: max(0, proxy.size.height - dayBarHeight))
                        .clipped()
                        .id(day)
                        .transition(.identity)
                        .contentTransition(.identity)
                } else {
                    agendaContent(size: proxy.size, ink: ink)
                }
            }
            .animation(nil, value: displayedDay)
        }
        .environment(\.locale, entry.locale)
        .privacySensitive()
        .widgetURL(firstRow?.url ?? URL(string: "planit://"))
    }

    @ViewBuilder
    private func agendaContent(size: CGSize, ink: Color) -> some View {
        if let first = firstRow {
            let focus = focusHeight(size.height)
            VStack(spacing: 0) {
                if small {
                    compact(first, ink: ink)
                        .padding(size.width < 155 ? 12 : 15)
                } else {
                    featured(first, ink: ink, height: focus)
                    if rows.count > 1 {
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
            .foregroundStyle(live ? ink : Color.secondary)
            .lineLimit(1).truncationMode(.tail)
    }

    @ViewBuilder
    private func status(_ item: ScheduledClass) -> some View {
        if let next = countdownClass {
            HStack(spacing: 4) {
                Text(entry.agenda?.phase == .upcoming ? entry.heading : entry.text("widget.starts_in"))
                Text(timerInterval: entry.date...next.start, countsDown: true)
                    .monospacedDigit().frame(width: next.start.timeIntervalSince(entry.date) >= 3600 ? 68 : 48, alignment: .leading)
            }
        } else if let interval = entry.agenda?.progressInterval {
            HStack(spacing: 4) {
                Text(item.isBreak ? entry.text("widget.time_left") : entry.heading)
                Text(timerInterval: interval, countsDown: true)
                    .monospacedDigit().frame(width: small ? 60 : 68, alignment: .leading)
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
            } else if large, !item.isBreak, let summary = entry.summary {
                Text(summary).font(.caption.weight(.medium)).monospacedDigit()
                    .foregroundStyle(live ? ink : Color.secondary)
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
        return VStack(alignment: .leading, spacing: 3) {
            header(item, ink: ink)
                .layoutPriority(2)
            if let next = entry.nextDayLabel {
                Text(next).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            if countdownClass == nil || rows.first?.isBreak == true {
                progress(item, ink: ink)
            }
            Spacer(minLength: 0)
            Text(lesson.subject)
                .font(.headline).tracking(-0.3)
                .lineLimit(3).minimumScaleFactor(0.76)
                .padding(.leading, live ? 0 : 11)
                .overlay(alignment: .leading) { if !live { rowMarker(item) } }
                .layoutPriority(2)
            Spacer(minLength: 0)
            ViewThatFits(in: .horizontal) {
                Text(item.timeRange)
                Text(item.startLabel)
            }
            .font(.subheadline.weight(.semibold)).monospacedDigit()
            .lineLimit(1).minimumScaleFactor(0.75)
            .layoutPriority(1)
            ViewThatFits(in: .vertical) {
                if let pause = rows.first, pause.isBreak {
                    Label(pause.lesson.subject, systemImage: "cup.and.saucer.fill")
                        .font(.caption).lineLimit(1).minimumScaleFactor(0.8)
                } else {
                    location(lesson, color: live ? ink : .secondary)
                }
                Color.clear.frame(height: 0)
            }
        }
        .foregroundStyle(ink)
        .accessibilityElement(children: .combine)
    }

    private func featured(_ item: ScheduledClass, ink: Color, height: CGFloat) -> some View {
        let title: Font = height > 205 ? .title2 : (large ? .title3 : .headline)
        return VStack(alignment: .leading, spacing: showsCompactPair ? 1 : 3) {
            header(item, ink: ink)
            Spacer(minLength: 0)
            adaptiveRow(item, font: title.weight(.semibold), live: live, ink: ink)
                .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            progress(item, ink: ink)
        }
        .foregroundStyle(ink)
        .padding(.horizontal, 16)
        .padding(.top, showsDayBar ? 0 : (showsCompactPair ? 6 : 10))
        .padding(.bottom, showsCompactPair ? 6 : 10)
        .frame(height: max(0, height - dayBarHeight))
        .clipped()
        .overlay(alignment: .bottom) {
            if !live && rows.count > 1 { Divider().padding(.horizontal, 16) }
        }
    }

    private func following(height: CGFloat) -> some View {
        let upcoming = rows.dropFirst()
        let hasRooms = upcoming.prefix(4).contains { !$0.lesson.location.isEmpty }
        let minHeight: CGFloat = typeSize >= .xxLarge ? 64 : (hasRooms ? 56 : 49)
        let capacity = large ? max(1, min(4, Int(height / minHeight))) : (showsCompactPair ? 2 : 1)
        let visible = upcoming.prefix(capacity)
        let rowHeight = height / CGFloat(visible.count)
        return VStack(spacing: 0) {
            ForEach(visible, id: \.rowID) { item in
                let row = adaptiveRow(item, font: .subheadline.weight(.medium), live: false, ink: .primary,
                                      singleLine: showsCompactPair)
                    .frame(height: rowHeight)
                    .clipped()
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

    @ViewBuilder
    private func adaptiveRow(_ item: ScheduledClass, font: Font, live: Bool, ink: Color, singleLine: Bool = false) -> some View {
        if singleLine {
            classRow(item, font: font, live: live, ink: ink, singleLine: true)
        } else {
            ViewThatFits(in: .vertical) {
                classRow(item, font: font, live: live, ink: ink, singleLine: false)
                classRow(item, font: font, live: live, ink: ink, singleLine: true)
            }
        }
    }

    private func classRow(_ item: ScheduledClass, font: Font, live: Bool, ink: Color, singleLine: Bool) -> some View {
        let lesson = item.lesson
        let muted = live ? ink : Color.secondary
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    if item.isBreak {
                        Image(systemName: "cup.and.saucer.fill").accessibilityHidden(true)
                    }
                    Text(lesson.subject).tracking(-0.25)
                        .lineLimit(singleLine ? 1 : 2).minimumScaleFactor(0.8)
                }
                .font(font)
                if !singleLine { location(lesson, color: muted) }
            }
            .multilineTextAlignment(.leading)
            .padding(.leading, live ? 0 : 13)
            .overlay(alignment: .leading) { if !live { rowMarker(item, compact: singleLine) } }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 1) {
                if singleLine {
                    Text(item.timeRange).font(.caption.weight(.semibold))
                } else {
                    Text(item.startLabel).font(.subheadline.weight(.semibold))
                    Text(item.endLabel).font(.footnote).foregroundStyle(muted)
                }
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

    private func rowMarker(_ item: ScheduledClass, compact: Bool = false) -> some View {
        Group {
            if item.isBreak {
                VStack(spacing: 5) {
                    Circle().frame(width: 6, height: 6)
                    Circle().frame(width: 6, height: 6)
                }
                .foregroundStyle(.secondary)
            } else {
                LinearGradient(gradient: item.stripeGradient, startPoint: .top, endPoint: .bottom)
                    .frame(width: 4, height: compact ? 18 : min(twoLineStripeHeight, 44))
                    .clipShape(Capsule())
            }
        }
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
