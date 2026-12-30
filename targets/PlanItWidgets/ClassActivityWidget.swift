import ActivityKit
import SwiftUI
import WidgetKit

private typealias ClassContext = ActivityViewContext<ClassActivityAttributes>

private extension ClassActivityAttributes.Lesson {
    var fill: LessonFill {
        let stops = gradient?.stops.map { WidgetSchedule.LessonGradient.Stop(color: $0.color, position: $0.position) }
        return LessonFill(source: stops ?? [.init(color: color, position: 0)],
                          radial: gradient?.radial == true, angle: gradient?.angle ?? 0)
    }
}

struct ClassActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ClassActivityAttributes.self) { context in
            let lesson = context.state.lesson
            let fill = lesson.fill
            VStack(spacing: 12) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            if lesson.isBreak {
                                Image(systemName: "cup.and.saucer.fill").font(.subheadline).accessibilityHidden(true)
                            }
                            Text(lesson.subject).font(.headline).lineLimit(2)
                        }
                        Text(lesson.detail).font(.subheadline).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    if !context.isStale {
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(context.state.timeLeft).font(.caption.weight(.medium))
                            timer(context).font(.title2.bold()).multilineTextAlignment(.trailing)
                        }
                        .frame(width: 100, alignment: .trailing)
                    }
                }
                if !context.isStale {
                    progress(context).tint(fill.foreground)
                } else if !lesson.isBreak {
                    Text(context.state.ended).font(.caption.bold())
                }
            }
            .padding(16)
            .foregroundStyle(fill.foreground)
            .background {
                fill.overlay {
                    if let icon = lesson.icon {
                        subjectPattern(icon, color: fill.foreground)
                    }
                }
                // The next class's colors, muted while nothing is running.
                .saturation(lesson.isBreak ? 0.35 : 1)
            }
            .activityBackgroundTint(.clear)
            .widgetURL(URL(string: lesson.url))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        if context.state.lesson.isBreak {
                            Image(systemName: "cup.and.saucer.fill").accessibilityHidden(true)
                        }
                        Text(context.state.lesson.subject).lineLimit(1)
                    }
                    .font(.headline)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    timer(context).font(.headline)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(context.state.lesson.detail).font(.caption).lineLimit(1)
                        if !context.isStale { progress(context) }
                    }
                }
            } compactLeading: {
                symbol(context)
            } compactTrailing: {
                timer(context).font(.caption.bold()).frame(maxWidth: 58)
            } minimal: {
                symbol(context)
            }
            .widgetURL(URL(string: context.state.lesson.url))
        }
    }

    private func subjectPattern(_ icon: String, color: Color) -> some View {
        // Each 92 × 76 pt tile contains two staggered rows. Fade beneath the labels and timer.
        Image(decorative: "subject-\(icon)")
            .renderingMode(.template)
            .resizable(resizingMode: .tile)
            .foregroundStyle(color)
            .frame(maxHeight: 76)
            .padding(.bottom, 8)
            .mask(LinearGradient(stops: [
                .init(color: .clear, location: 0),
                .init(color: .white.opacity(0.04), location: 0.05),
                .init(color: .white.opacity(0.04), location: 0.30),
                .init(color: .white.opacity(0.16), location: 0.45),
                .init(color: .white.opacity(0.16), location: 0.68),
                .init(color: .white.opacity(0.03), location: 0.80),
                .init(color: .white.opacity(0.03), location: 0.95),
                .init(color: .clear, location: 1),
            ], startPoint: .leading, endPoint: .trailing))
    }

    private func progress(_ context: ClassContext) -> some View {
        ProgressView(timerInterval: context.state.lesson.interval, countsDown: true) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .progressViewStyle(.linear)
        .accessibilityLabel(Text(context.state.timeLeft))
    }

    @ViewBuilder private func timer(_ context: ClassContext) -> some View {
        if context.isStale {
            let lesson = context.state.lesson
            Image(systemName: symbolName(context))
                .accessibilityLabel(Text(lesson.isBreak ? lesson.subject : context.state.ended))
        } else {
            Text(timerInterval: context.state.lesson.interval, countsDown: true)
                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }
    }

    // A break ends when its class starts, so a stale break points to that class.
    private func symbolName(_ context: ClassContext) -> String {
        if context.state.lesson.isBreak { return context.isStale ? "book.closed.fill" : "cup.and.saucer.fill" }
        return context.isStale ? "checkmark" : "book.closed.fill"
    }

    private func symbol(_ context: ClassContext) -> some View {
        let lesson = context.state.lesson
        let fill = lesson.fill
        return Image(systemName: symbolName(context))
            .font(.caption2.bold()).foregroundStyle(fill.foreground)
            .frame(width: 22, height: 22).background { fill.saturation(lesson.isBreak ? 0.35 : 1) }.clipShape(Circle())
            .accessibilityLabel(Text(lesson.subject))
    }
}
