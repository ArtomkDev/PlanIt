import ActivityKit
import SwiftUI
import WidgetKit

struct FocusActivityWidget: Widget {
    private typealias Context = ActivityViewContext<FocusAttributes>

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FocusAttributes.self) { context in
            intervals(context)
                .padding(16)
                .widgetURL(URL(string: "planit://tasks?focus=1"))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) { intervals(context) }
            } compactLeading: {
                Image(systemName: finished(context) ? "checkmark" : "timer")
            } compactTrailing: {
                if !finished(context) {
                    countdown(context.state.startDate...context.state.endDate).frame(width: 62)
                }
            } minimal: {
                if finished(context) {
                    Image(systemName: "checkmark")
                } else {
                    ProgressView(timerInterval: context.state.startDate...context.state.endDate, countsDown: true) {
                        EmptyView()
                    } currentValueLabel: {
                        EmptyView()
                    }
                    .progressViewStyle(.circular)
                }
            }
            .widgetURL(URL(string: "planit://tasks?focus=1"))
        }
    }

    private func finished(_ context: Context) -> Bool {
        context.isStale || context.state.endDate <= Date()
    }

    @ViewBuilder
    private func intervals(_ context: Context) -> some View {
        let state = context.state
        if finished(context) {
            Label(state.finished ?? state.work, systemImage: "checkmark.circle.fill")
                .font(.headline)
        } else {
            VStack(spacing: 6) {
                if state.workDate > Date() {
                    row(state.work, icon: "timer", interval: state.startDate...state.workDate)
                }
                row(state.rest, icon: "cup.and.saucer", interval: state.workDate...state.endDate)
            }
        }
    }

    private func row(_ label: String, icon: String, interval: ClosedRange<Date>) -> some View {
        HStack {
            Label(label, systemImage: icon).font(.headline)
            Spacer()
            countdown(interval).font(.title2.bold()).frame(width: 110)
        }
    }

    private func countdown(_ interval: ClosedRange<Date>) -> some View {
        Text(timerInterval: interval, countsDown: true)
            .monospacedDigit().lineLimit(1).minimumScaleFactor(0.65).multilineTextAlignment(.trailing)
    }
}
