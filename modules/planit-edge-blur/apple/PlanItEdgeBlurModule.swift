import ExpoModulesCore
import QuartzCore
import UIKit

public final class PlanItEdgeBlurModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlanItEdgeBlur")

    View(EdgeBlurView.self) {
      Prop("edge") { (view: EdgeBlurView, edge: String) in
        view.fromTop = edge == "top"
      }
      Prop("radius") { (view: EdgeBlurView, radius: Double) in
        view.radius = CGFloat(radius)
      }
      Prop("start") { (view: EdgeBlurView, start: Double) in
        view.start = CGFloat(start)
      }
      Prop("holes") { (view: EdgeBlurView, holes: [BlurHole]) in
        view.holes = holes.map {
          Hole(rect: CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height), radius: CGFloat($0.radius))
        }
      }
      OnViewDidUpdateProps { view in
        view.invalidateMask()
      }
    }
  }
}

private struct BlurHole: Record {
  @Field var x = 0.0
  @Field var y = 0.0
  @Field var width = 0.0
  @Field var height = 0.0
  @Field var radius = 0.0
}

private struct Hole: Equatable {
  var rect: CGRect
  var radius: CGFloat
}

private struct BlurMask: Equatable {
  var size: CGSize
  var start: CGFloat
  var holes: [Hole]
}

// CADisplayLink retains its target.
private final class DisplayLinkTarget: NSObject {
  weak var view: EdgeBlurView?

  init(_ view: EdgeBlurView) {
    self.view = view
    super.init()
  }

  @objc func tick() {
    view?.refresh()
  }
}

// The blur radius grows from `start` toward the edge and is zero under the glass. Besides the holes
// passed from JavaScript, every glass surface drawn above this view is cut out, so each screen's own
// header controls stay sharp underneath without describing their layout here.
private final class EdgeBlurView: ExpoView {
  private static let locations: [CGFloat] = [0, 0.25, 0.5, 0.75, 1]
  private static let strength: [CGFloat] = [0, 0.18, 0.45, 0.74, 1]

  var fromTop = false
  var radius: CGFloat = 16
  var start: CGFloat = 0
  var holes: [Hole] = []
  private let blur = VariableBlurView()
  private var applied: BlurMask?
  private var displayLink: CADisplayLink?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    addSubview(blur)
  }

  func invalidateMask() {
    applied = nil
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    blur.frame = bounds
    refresh()
  }

  // Glass above this view moves without laying it out, so its frames are polled while on screen.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    displayLink?.invalidate()
    displayLink = nil
    guard window != nil else { return }
    let link = CADisplayLink(target: DisplayLinkTarget(self), selector: #selector(DisplayLinkTarget.tick))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 10, maximum: 30, preferred: 30)
    link.add(to: .main, forMode: .common)
    displayLink = link
  }

  func refresh() {
    guard bounds.width > 0, bounds.height > 0 else { return }
    let cutouts = holes + glassAbove()
    var edgeStart = min(max(start, 0), bounds.height)
    // At the top the blur starts at the middle of the lowest glass row inside the header.
    if fromTop, let row = cutouts.map({ $0.rect.midY }).filter({ $0 <= edgeStart }).max() {
      edgeStart = max(row, 0)
    }
    let mask = BlurMask(size: bounds.size, start: edgeStart, holes: cutouts)
    guard mask != applied else { return }
    applied = mask
    blur.apply(radius: radius, mask: draw(mask))
  }

  private func glassAbove() -> [Hole] {
    var found: [Hole] = []
    var child: UIView = self
    while let parent = child.superview {
      let index = parent.subviews.firstIndex(of: child) ?? 0
      for (position, sibling) in parent.subviews.enumerated() where sibling !== child {
        let z = sibling.layer.zPosition
        if z > child.layer.zPosition || (z == child.layer.zPosition && position > index) {
          collectGlass(in: sibling, into: &found)
        }
      }
      child = parent
    }
    return found
  }

  private func collectGlass(in view: UIView, into found: inout [Hole]) {
    if view.isHidden || view.alpha < 0.01 { return }
    if let glass = view as? UIVisualEffectView, let effect = glass.effect {
      let name = NSStringFromClass(type(of: effect))
      // A glass container only merges the shapes of its children. Its frame includes the gaps between them.
      if name.contains("Glass") && !name.contains("Container") {
        let rect = glass.convert(glass.bounds, to: self)
        if rect.intersects(bounds) {
          let corner = max(glass.layer.cornerRadius, glass.superview?.layer.cornerRadius ?? 0)
          found.append(Hole(rect: rect, radius: min(corner, rect.width / 2, rect.height / 2)))
        }
        return
      }
    }
    view.subviews.forEach { collectGlass(in: $0, into: &found) }
  }

  // An 8-bit RGBA bitmap at the screen scale. UIGraphicsImageRenderer would produce a 16-bit
  // extended-range image on wide-colour screens, which the filter does not read correctly.
  private func draw(_ mask: BlurMask) -> CGImage? {
    let scale = window?.traitCollection.displayScale ?? traitCollection.displayScale
    let width = Int((mask.size.width * scale).rounded(.up))
    let height = Int((mask.size.height * scale).rounded(.up))
    let space = CGColorSpaceCreateDeviceRGB()
    guard width > 0, height > 0, let context = CGContext(data: nil, width: width, height: height,
      bitsPerComponent: 8, bytesPerRow: 0, space: space,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    // Draw in view points with the origin at the top, so the first image row is the top of the view.
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: scale, y: -scale)
    let colors = Self.strength.map { CGColor(red: 0, green: 0, blue: 0, alpha: $0) } as CFArray
    if let ramp = CGGradient(colorsSpace: space, colors: colors, locations: Self.locations) {
      context.drawLinearGradient(ramp, start: CGPoint(x: 0, y: mask.start),
        end: CGPoint(x: 0, y: fromTop ? 0 : mask.size.height), options: [])
    }
    // Hard edges: content under the glass stays sharp and blurs as soon as it leaves it.
    context.setBlendMode(.clear)
    for hole in mask.holes {
      context.addPath(UIBezierPath(roundedRect: hole.rect, cornerRadius: hole.radius).cgPath)
    }
    context.fillPath()
    return context.makeImage()
  }
}

// UIKit's public blur has a fixed radius and a tint. The private `variableBlur` filter on the backdrop
// layer reads the radius from the alpha of a mask image, and the tint layers are hidden.
private final class VariableBlurView: UIVisualEffectView {
  private let filter: NSObject? = {
    guard let type = NSClassFromString("CAFilter") as? NSObject.Type else { return nil }
    let make = NSSelectorFromString("filterWithType:")
    guard type.responds(to: make) else { return nil }
    return type.perform(make, with: "variableBlur")?.takeUnretainedValue() as? NSObject
  }()

  init() {
    super.init(effect: UIBlurEffect(style: .regular))
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    return nil
  }

  func apply(radius: CGFloat, mask: CGImage?) {
    guard let filter, let mask, let backdrop = subviews.first?.layer else { return }
    filter.setValue(radius, forKey: "inputRadius")
    filter.setValue(mask, forKey: "inputMaskImage")
    filter.setValue(true, forKey: "inputNormalizeEdges")
    backdrop.filters = [filter]
    subviews.dropFirst().forEach { $0.alpha = 0 }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard let window, let backdrop = subviews.first?.layer else { return }
    // Samples at the screen scale; the default leaves the unblurred part pixelated.
    backdrop.setValue(window.traitCollection.displayScale, forKey: "scale")
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    // UIKit would reapply the blur effect with its tint and replace the variable blur.
  }
}
