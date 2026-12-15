import ActivityKit
import Foundation

struct ClassActivityAttributes: ActivityAttributes {
    var scope: String? = nil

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

        var interval: ClosedRange<Date> {
            Date(timeIntervalSince1970: start / 1000)...Date(timeIntervalSince1970: end / 1000)
        }
    }
}
