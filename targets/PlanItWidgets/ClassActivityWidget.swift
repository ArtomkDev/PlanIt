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
            let fill = context.state.lesson.fill
            VStack(spacing: 12) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(context.state.lesson.subject).font(.headline).lineLimit(2)
                        Text(context.state.lesson.detail).font(.subheadline).lineLimit(1)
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
                if context.isStale {
                    Text(context.state.ended).font(.caption.bold())
                } else {
                    progress(context).tint(fill.foreground)
                }
            }
            .padding(16)
            .foregroundStyle(fill.foreground)
            .background {
                fill.overlay {
                    if let icon = context.state.lesson.icon {
                        subjectPattern(icon, color: fill.foreground)
                    }
                }
            }
            .activityBackgroundTint(.clear)
            .widgetURL(URL(string: context.state.lesson.url))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(context.state.lesson.subject).font(.headline).lineLimit(1)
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
            Image(systemName: "checkmark").accessibilityLabel(Text(context.state.ended))
        } else {
            Text(timerInterval: context.state.lesson.interval, countsDown: true)
                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }
    }

    private func symbol(_ context: ClassContext) -> some View {
        let fill = context.state.lesson.fill
        return Image(systemName: context.isStale ? "checkmark" : "book.closed.fill")
            .font(.caption2.bold()).foregroundStyle(fill.foreground)
            .frame(width: 22, height: 22).background { fill }.clipShape(Circle())
            .accessibilityLabel(Text(context.state.lesson.subject))
    }
}
