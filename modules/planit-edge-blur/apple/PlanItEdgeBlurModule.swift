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
        view.radius = CGFloat(max(radius, 0))
      }
      Prop("start") { (view: EdgeBlurView, start: Double) in
        view.start = CGFloat(start)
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

  var path: CGPath {
    UIBezierPath(roundedRect: rect, cornerRadius: min(radius, rect.width / 2, rect.height / 2)).cgPath
  }
}

private struct Geometry: Equatable {
  var size: CGSize
  var start: CGFloat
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

// Progressive blur from `start` toward the edge, with no blur under the glass. The blur is a stack of
// layers with a fixed radius each; every layer covers the view from its own threshold to the edge, so
// the blur adds up toward the edge. The layers are cut by ordinary view masks in points, so the result
// follows the real layout on every screen size. Besides the holes passed from JavaScript, every glass
// surface drawn above this view is cut out, so each screen's header controls stay sharp underneath.
private final class EdgeBlurView: ExpoView {
  var fromTop = false
  var radius: CGFloat = 20
  var start: CGFloat = 0
  var holes: [Hole] = []
  var layerCount = 4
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
    let detected = detectGlass ? glassAbove() : []
    // A glass surface found on screen has its exact frame. A hole from JavaScript only estimates it.
    let estimated = holes.filter { hole in
      !detected.contains { found in
        let shared = found.rect.intersection(hole.rect).area
        return shared > 0.6 * (found.rect.area + hole.rect.area - shared)
      }
    }
    let geometry = Geometry(size: bounds.size, start: blurStart(estimated + detected), estimated: estimated,
      detected: detected, layers: layerCount, radius: radius, fromTop: fromTop, debug: debug)
    guard geometry != applied else { return }
    applied = geometry
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layoutBands(geometry)
    drawOutlines(geometry)
    CATransaction.commit()
  }

  private func blurStart(_ cutouts: [Hole]) -> CGFloat {
    let limit = min(max(start, 0), bounds.height)
    let rows = cutouts.map { $0.rect.midY }
    if fromTop {
      // At the top the blur starts at the middle of the lowest glass row inside the header.
      return rows.filter { $0 > 0 && $0 <= limit }.max() ?? limit
    }
    // At the bottom it starts at the middle of the highest glass row.
    return min(rows.filter { $0 >= 0 && $0 < bounds.height }.min() ?? limit, limit)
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
    (geometry.estimated + geometry.detected).forEach { cutouts.addPath($0.path) }
    let steps = CGFloat(count)
    for (index, band) in bands.enumerated() {
      let near = CGFloat(index) / steps * extent
      let far = CGFloat(index + 1) / steps * extent
      let frame: CGRect
      let rampStart: CGFloat
      let rampEnd: CGFloat
      if geometry.fromTop {
        frame = CGRect(x: 0, y: 0, width: size.width, height: geometry.start - near)
        rampStart = frame.height
        rampEnd = frame.height - (far - near)
      } else {
        frame = CGRect(x: 0, y: geometry.start + near, width: size.width, height: extent - near)
        rampStart = 0
        rampEnd = far - near
      }
      // Gaussian variances add up, so equal steps of variance make the radius grow evenly toward the edge.
      let bandRadius = geometry.radius * sqrt(CGFloat(2 * index + 1)) / steps
      band.update(frame: frame, rampStart: rampStart, rampEnd: rampEnd, cutouts: cutouts, radius: bandRadius)
    }
  }

  private func drawOutlines(_ geometry: Geometry) {
    estimatedOutline.isHidden = !geometry.debug
    detectedOutline.isHidden = !geometry.debug
    guard geometry.debug else { return }
    let estimated = CGMutablePath()
    geometry.estimated.forEach { estimated.addPath($0.path) }
    estimated.move(to: CGPoint(x: 0, y: geometry.start))
    estimated.addLine(to: CGPoint(x: geometry.size.width, y: geometry.start))
    let detected = CGMutablePath()
    geometry.detected.forEach { detected.addPath($0.path) }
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

// One layer of the stack: a uniform blur with no tint, faded in from `rampStart` to `rampEnd` and cut
// around the glass. UIKit's public blur has a fixed radius and a tint, so the private `gaussianBlur`
// filter replaces the filters of the backdrop layer and the tint layers are hidden. Without the
// private filter the layer keeps UIKit's regular material under the same mask.
private final class BlurBand: UIVisualEffectView {
  private static func makeFilter() -> NSObject? {
    guard let type = NSClassFromString("CAFilter") as? NSObject.Type else { return nil }
    let make = NSSelectorFromString("filterWithType:")
    guard type.responds(to: make) else { return nil }
    return type.perform(make, with: "gaussianBlur")?.takeUnretainedValue() as? NSObject
  }

  private let filter: NSObject? = BlurBand.makeFilter()
  private var radius: CGFloat = 0
  private weak var filtered: UIView?
  private var filteredRadius: CGFloat = -1

  init() {
    super.init(effect: UIBlurEffect(style: .regular))
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    return nil
  }

  func update(frame: CGRect, rampStart: CGFloat, rampEnd: CGFloat, cutouts: CGPath, radius: CGFloat) {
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
    ramp.colors = [UIColor.black.withAlphaComponent(0).cgColor, UIColor.black.cgColor]
    let height = max(frame.height, 1)
    ramp.startPoint = CGPoint(x: 0.5, y: rampStart / height)
    ramp.endPoint = CGPoint(x: 0.5, y: rampEnd / height)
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
    let backdrop = subviews.first(where: { NSStringFromClass(type(of: $0)).contains("Backdrop") }) ?? subviews.first
    guard let backdrop else { return }
    for view in subviews where view !== backdrop && view.alpha != 0 {
      view.alpha = 0
    }
    if backdrop === filtered && filteredRadius == radius && backdrop.layer.filters?.count == 1 { return }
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
