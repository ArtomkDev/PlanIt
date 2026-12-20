import ExpoModulesCore
import QuartzCore
import UIKit

public final class PlanItEdgeBlurModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlanItEdgeBlur")
    Constant("supportsContourMask") { true }
    Constant("supportsBlurStartY") { true }
    Constant("supportsBlurEndY") { true }
    Constant("supportsGlassInset") { true }

    View(EdgeBlurView.self) {
      Prop("edge") { (view: EdgeBlurView, edge: String) in
        view.fromTop = edge == "top"
      }
      Prop("radius") { (view: EdgeBlurView, radius: Double) in
        view.radius = CGFloat(max(radius, 0))
      }
      Prop("blurStartY") { (view: EdgeBlurView, start: Double) in
        view.start = CGFloat(start)
      }
      Prop("blurEndY") { (view: EdgeBlurView, end: Double) in
        view.end = CGFloat(end)
      }
      Prop("glassInset") { (view: EdgeBlurView, inset: Double) in
        view.glassInset = CGFloat(max(inset, 0))
      }
      Prop("holes") { (view: EdgeBlurView, holes: [BlurHole]) in
        view.holes = holes.map {
          Hole(rect: CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height), radius: CGFloat($0.radius))
        }
      }
      Prop("layers") { (view: EdgeBlurView, layers: Int) in
        view.layerCount = min(max(layers, 1), 8)
      }
      Prop("detectGlass") { (view: EdgeBlurView, detectGlass: Bool) in
        view.detectGlass = detectGlass
      }
      // Outlines the cutouts (red: passed from JavaScript, blue: found on screen) and the line where the blur starts.
      Prop("debug") { (view: EdgeBlurView, debug: Bool) in
        view.debug = debug
      }
      OnViewDidUpdateProps { view in
        view.invalidateGeometry()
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

  // Only inset the final path, after matching the full control frame against UIKit.
  func path(inset distance: CGFloat) -> CGPath {
    let amount = min(distance, rect.width / 2, rect.height / 2)
    let corner = min(radius, rect.width / 2, rect.height / 2)
    return UIBezierPath(roundedRect: rect.insetBy(dx: amount, dy: amount), cornerRadius: max(0, corner - amount)).cgPath
  }
}

private struct Geometry: Equatable {
  var size: CGSize
  var start: CGFloat
  var end: CGFloat
  var estimated: [Hole]
  var detected: [Hole]
  var layers: Int
  var radius: CGFloat
  var fromTop: Bool
  var debug: Bool
}

private extension CGRect {
  var area: CGFloat { isNull ? 0 : width * height }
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

// All blur layers share the full transition and the same glass cutouts. Ending a layer
// partway through the transition makes fine detail disappear at a visible horizontal seam.
private final class EdgeBlurView: ExpoView {
  var fromTop = false
  var radius: CGFloat = 20
  var start: CGFloat = 0
  var end: CGFloat?
  var holes: [Hole] = []
  var glassInset: CGFloat = 0
  var layerCount = 3
  var detectGlass = true
  var debug = false

  private var bands: [BlurBand] = []
  private let estimatedOutline = CAShapeLayer()
  private let detectedOutline = CAShapeLayer()
  private var applied: Geometry?
  private var displayLink: CADisplayLink?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    for (outline, color) in [(estimatedOutline, UIColor.systemRed), (detectedOutline, UIColor.systemBlue)] {
      outline.fillColor = nil
      outline.strokeColor = color.cgColor
      outline.lineWidth = 1.5
      outline.zPosition = 1
      outline.isHidden = true
      layer.addSublayer(outline)
    }
  }

  func invalidateGeometry() {
    applied = nil
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    refresh()
  }

  // Glass above this view moves without laying it out, so its frames are polled while on screen.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    displayLink?.invalidate()
    displayLink = nil
    guard window != nil else { return }
    let link = CADisplayLink(target: DisplayLinkTarget(self), selector: #selector(DisplayLinkTarget.tick))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 10, maximum: 30, preferred: 20)
    link.add(to: .main, forMode: .common)
    displayLink = link
  }

  func refresh() {
    guard bounds.width > 0, bounds.height > 0 else { return }
    bands.forEach { $0.keepFilter() }
    if !detectGlass && applied?.size == bounds.size { return }
    let candidates = detectGlass ? glassAbove() : []
    var detected = fromTop ? candidates : []
    var estimated: [Hole] = []
    for hole in holes {
      // UIKit can expose a single backdrop spanning both tabs and action. Never cut a
      // container or a selection indicator out of the gap between separate controls.
      if let match = candidates.first(where: { candidate in
        let frame = candidate.rect
        return abs(frame.width - hole.rect.width) <= 12
          && abs(frame.height - hole.rect.height) <= 12
          && frame.intersection(hole.rect).area > 0.6 * hole.rect.area
      }) {
        let capsule = hole.radius == hole.rect.height / 2
        detected.append(Hole(rect: match.rect, radius: capsule ? match.rect.height / 2 : hole.radius))
      } else {
        estimated.append(hole)
      }
    }
    var rampStart = start
    var rampEnd = end ?? (fromTop ? 0 : bounds.height)
    // Only matched tab controls can refine the bar edges. Header bounds include plain titles too.
    if !fromTop && !detected.isEmpty {
      let controls = estimated + detected
      rampStart = controls.map { $0.rect.minY }.min() ?? start
      rampEnd = controls.map { $0.rect.maxY }.max() ?? rampEnd
    }
    let geometry = Geometry(size: bounds.size, start: min(max(rampStart, 0), bounds.height),
      end: min(max(rampEnd, 0), bounds.height), estimated: estimated,
      detected: detected, layers: layerCount, radius: radius, fromTop: fromTop, debug: debug)
    guard geometry != applied else { return }
    applied = geometry
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layoutBands(geometry)
    drawOutlines(geometry)
    CATransaction.commit()
  }

  private func layoutBands(_ geometry: Geometry) {
    let size = geometry.size
    let extent = geometry.fromTop ? geometry.start : size.height - geometry.start
    let count = extent >= 1 && geometry.radius > 0 ? geometry.layers : 0
    while bands.count < count {
      let band = BlurBand()
      insertSubview(band, at: bands.count)
      bands.append(band)
    }
    while bands.count > count {
      bands.removeLast().removeFromSuperview()
    }
    let cutouts = CGMutablePath()
    (geometry.estimated + geometry.detected).forEach { cutouts.addPath($0.path(inset: glassInset)) }
    guard count > 0 else { return }
    let frame = CGRect(x: 0, y: geometry.fromTop ? 0 : geometry.start, width: size.width, height: extent)
    let endFraction = (geometry.end - frame.minY) / extent
    for (index, band) in bands.enumerated() {
      let bandRadius = geometry.radius * sqrt(CGFloat(2 * index + 1)) / CGFloat(count)
      band.update(frame: frame, fromTop: geometry.fromTop, endFraction: endFraction, cutouts: cutouts, radius: bandRadius)
    }
  }

  private func drawOutlines(_ geometry: Geometry) {
    estimatedOutline.isHidden = !geometry.debug
    detectedOutline.isHidden = !geometry.debug
    guard geometry.debug else { return }
    let estimated = CGMutablePath()
    geometry.estimated.forEach { estimated.addPath($0.path(inset: glassInset)) }
    estimated.move(to: CGPoint(x: 0, y: geometry.start))
    estimated.addLine(to: CGPoint(x: geometry.size.width, y: geometry.start))
    let detected = CGMutablePath()
    geometry.detected.forEach { detected.addPath($0.path(inset: glassInset)) }
    estimatedOutline.frame = bounds
    detectedOutline.frame = bounds
    estimatedOutline.path = estimated
    detectedOutline.path = detected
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
    if view.clipsToBounds && !view.convert(view.bounds, to: self).intersects(bounds) { return }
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
}

// UIKit's public blur has a tint. Replace the backdrop filters and hide the tint layers.
private final class BlurBand: UIVisualEffectView {
  // Gaussian variances add. Weighting each by t² gives a combined radius of t × radius.
  private static let rampColors = (0...32).map { index -> CGColor in
    let t = CGFloat(index) / 32
    return UIColor.black.withAlphaComponent(t * t).cgColor
  }

  private static func makeFilter() -> NSObject? {
    guard let type = NSClassFromString("CAFilter") as? NSObject.Type else { return nil }
    let make = NSSelectorFromString("filterWithType:")
    guard type.responds(to: make) else { return nil }
    return type.perform(make, with: "gaussianBlur")?.takeUnretainedValue() as? NSObject
  }

  private let filter: NSObject?
  private var radius: CGFloat = 0
  private weak var filtered: UIView?
  private var filteredRadius: CGFloat = -1

  init() {
    let filter = BlurBand.makeFilter()
    self.filter = filter
    super.init(effect: filter == nil ? nil : UIBlurEffect(style: .regular))
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    return nil
  }

  func update(frame: CGRect, fromTop: Bool, endFraction: CGFloat, cutouts: CGPath, radius: CGFloat) {
    self.frame = frame
    self.radius = radius
    let bounds = CGRect(origin: .zero, size: frame.size)
    var shift = CGAffineTransform(translationX: -frame.minX, y: -frame.minY)
    let holes = cutouts.copy(using: &shift) ?? cutouts
    let visible = CAShapeLayer()
    visible.frame = bounds
    visible.path = CGPath(rect: bounds, transform: nil).subtracting(holes, using: .winding)
    visible.fillColor = UIColor.black.cgColor
    let ramp = CAGradientLayer()
    ramp.frame = bounds
    ramp.colors = Self.rampColors
    ramp.startPoint = CGPoint(x: 0.5, y: fromTop ? 1 : 0)
    // The last stop stays opaque through the safe area, still clipped by the same glass mask.
    ramp.endPoint = CGPoint(x: 0.5, y: endFraction)
    ramp.mask = visible
    // A visual effect view is masked through `mask`; UIKit passes it on to the backdrop.
    let mask = UIView(frame: bounds)
    mask.isUserInteractionEnabled = false
    mask.layer.addSublayer(ramp)
    self.mask = mask
    filteredRadius = -1
    keepFilter()
  }

  // UIKit restores the material when it reconfigures the effect, so the filter is checked on every refresh.
  func keepFilter() {
    guard let filter else { return }
    guard let backdrop = subviews.first(where: { NSStringFromClass(type(of: $0)).contains("Backdrop") }) else {
      isHidden = true
      return
    }
    isHidden = false
    for view in subviews where view !== backdrop && view.alpha != 0 {
      view.alpha = 0
    }
    if backdrop === filtered && filteredRadius == radius,
       let filters = backdrop.layer.filters, filters.count == 1,
       let current = filters.first as? NSObject, current === filter { return }
    filter.setValue(radius, forKey: "inputRadius")
    filter.setValue(true, forKey: "inputNormalizeEdges")
    backdrop.layer.filters = [filter]
    if let window {
      // Samples at the screen scale; the default leaves the faint first steps pixelated.
      backdrop.layer.setValue(window.traitCollection.displayScale, forKey: "scale")
    }
    filtered = backdrop
    filteredRadius = radius
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    filteredRadius = -1
    keepFilter()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    // UIKit would reapply the blur effect with its tint.
  }
}
