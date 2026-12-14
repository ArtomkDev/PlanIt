import SwiftUI

extension WidgetSchedule.Lesson {
    var startLabel: String { String(format: "%02d:%02d", start / 60, start % 60) }
    var endLabel: String { String(format: "%02d:%02d", end / 60, end % 60) }
    var timeRange: String { startLabel + "–" + endLabel }
}

private struct LinearRGB {
    let red, green, blue: Double

    init(hex: String) {
        func channel(_ byte: UInt32) -> Double {
            let c = Double(byte & 255) / 255
            return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        let value = UInt32(hex.dropFirst(), radix: 16) ?? 0x0A84FF
        red = channel(value >> 16)
        green = channel(value >> 8)
        blue = channel(value)
    }

    var luminance: Double { 0.2126 * red + 0.7152 * green + 0.0722 * blue }

    func color(scale: Double = 1, lift: Double = 0) -> Color {
        Color(.sRGBLinear, red: red * scale + lift, green: green * scale + lift, blue: blue * scale + lift)
    }

    var behindWhiteText: Color {
        // Adjust only the bright stops. Scaling linear RGB keeps the hue and bounds contrast at 4.5:1.
        let limit = 1.05 / 4.5 - 0.05
        return color(scale: luminance > limit ? limit / luminance : 1)
    }
}

extension ScheduledClass {
    fileprivate var paintStops: [WidgetSchedule.LessonGradient.Stop] {
        if let stops = gradient?.stops, stops.count >= 2 { return stops }
        return [.init(color: lesson.color, position: 0)]
    }

    func accent(in scheme: ColorScheme) -> Color {
        let base = LinearRGB(hex: paintStops[0].color)
        if scheme == .dark {
            let lift = max(0, 0.44 - base.luminance) / max(0.01, 1 - base.luminance)
            return base.color(scale: 1 - lift, lift: lift)
        }
        return base.color(scale: base.luminance > 0.15 ? 0.15 / base.luminance : 1)
    }

    func wash(in scheme: ColorScheme) -> LinearGradient {
        let color = LinearRGB(hex: paintStops[0].color).color()
        return LinearGradient(colors: [color.opacity(scheme == .dark ? 0.14 : 0.08), .clear],
                              startPoint: .topLeading, endPoint: .bottom)
    }

    var stripeGradient: Gradient {
        let stops = paintStops
        let first = stops[0].color
        if stops.allSatisfy({ $0.color == first }) {
            let base = LinearRGB(hex: first)
            return Gradient(colors: [base.color(scale: 0.86, lift: 0.14), base.color(scale: 0.72)])
        }
        return Gradient(stops: stops.map {
            Gradient.Stop(color: LinearRGB(hex: $0.color).color(), location: CGFloat($0.position))
        })
    }
}

struct LessonFill: View {
    let foreground: Color
    private let stops: [Gradient.Stop]
    private let radial: Bool
    private let radians: CGFloat

    init(_ item: ScheduledClass) {
        let source = item.paintStops
        let colors = source.map { LinearRGB(hex: $0.color) }
        // Reserve dark ink for uniformly light backgrounds, including pastels.
        let lightBackground = colors.allSatisfy { $0.luminance >= 0.30 }
        foreground = lightBackground ? LinearRGB(hex: "#121214").color() : .white
        stops = zip(source, colors).map { stop, rgb in
            Gradient.Stop(color: lightBackground ? rgb.color() : rgb.behindWhiteText,
                          location: CGFloat(stop.position))
        }
        radial = item.gradient?.radial == true
        radians = CGFloat(item.gradient?.angle ?? 0) * .pi / 180
    }

    var body: some View {
        GeometryReader { proxy in
            let w = max(proxy.size.width, 1)
            let h = max(proxy.size.height, 1)
            if stops.count == 1 {
                stops[0].color
            } else if radial {
                RadialGradient(gradient: Gradient(stops: stops), center: .center,
                               startRadius: 0, endRadius: hypot(w, h) / 2)
            } else {
                // Project in points to preserve the angle across widget sizes.
                let x = cos(radians), y = sin(radians)
                let radius = (abs(w * x) + abs(h * y)) / 2
                let dx = radius * x / w, dy = radius * y / h
                LinearGradient(gradient: Gradient(stops: stops),
                               startPoint: UnitPoint(x: 0.5 - dx, y: 0.5 - dy),
                               endPoint: UnitPoint(x: 0.5 + dx, y: 0.5 + dy))
            }
        }
    }
}
