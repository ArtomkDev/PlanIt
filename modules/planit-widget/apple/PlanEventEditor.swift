import EventKit
import EventKitUI
import UIKit

@available(iOS 17.0, *)
@MainActor
final class PlanEventEditor: NSObject, EKEventEditViewDelegate {
    static let shared = PlanEventEditor()

    func present(from parent: UIViewController, title: String, start: Double, end: Double) -> Bool {
        guard parent.presentedViewController == nil, !(parent is EKEventEditViewController) else { return false }
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = Date(timeIntervalSince1970: start / 1000)
        event.endDate = Date(timeIntervalSince1970: end / 1000)
        let editor = EKEventEditViewController()
        editor.eventStore = store
        editor.event = event
        editor.editViewDelegate = self
        parent.present(editor, animated: true)
        return true
    }

    func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
        controller.dismiss(animated: true)
    }
}
