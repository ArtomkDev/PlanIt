import ActivityKit
import Foundation

struct ClassActivityAttributes: ActivityAttributes {
    var scope: String? = nil
    var startedAt: Double? = nil

    struct ContentState: Codable, Hashable {
        let lesson: Lesson
        let timeLeft, ended: String
    }

    struct Paint: Codable, Hashable {
        struct Stop: Codable, Hashable {
            let color: String
            let position: Double
        }

        let radial: Bool
        let angle: Double
        let stops: [Stop]
    }

    struct Lesson: Codable, Hashable {
        let start, end: Double
        let subject, detail, color, url: String
        let icon: String?
        let gradient: Paint?
        let kind: String?

        var isBreak: Bool { kind == "break" }

        var interval: ClosedRange<Date> {
            Date(timeIntervalSince1970: start / 1000)...Date(timeIntervalSince1970: end / 1000)
        }
    }
}

struct FocusAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let start, workEnd, end: Double
        let work, rest: String
        let finished: String?

        var startDate: Date { Date(timeIntervalSince1970: start / 1000) }
        var workDate: Date { Date(timeIntervalSince1970: workEnd / 1000) }
        var endDate: Date { Date(timeIntervalSince1970: end / 1000) }
    }
}
