import ExpoModulesCore
import QuartzCore
import UIKit

public final class PlanItIconMotionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlanItIconMotion")

    Function("now") { CACurrentMediaTime() * 1000 }

    View(IconMotionView.self) {
      Prop("tracks") { (view: IconMotionView, tracks: [MotionTrack]) in
        view.setTracks(tracks)
      }
      Prop("playback") { (view: IconMotionView, playback: Playback) in
        view.playback = playback
      }
      OnViewDidUpdateProps { view in
        view.applyMotion()
      }
    }
  }
}

private struct Playback: Record {
  @Field var running = false
  @Field var time = 0.0
}

private struct MotionTrack: Record {
  @Field var property = ""
  @Field var duration = 0.0
  @Field var inputRange: [Double] = []
  @Field var outputRange: [Double] = []

  var keyPath: String? {
    switch property {
    case "opacity": return "opacity"
    case "translateX": return "transform.translation.x"
    case "translateY": return "transform.translation.y"
    case "rotate": return "transform.rotation.z"
    case "scale": return "transform.scale"
    case "scaleX": return "transform.scale.x"
    case "scaleY": return "transform.scale.y"
    default: return nil
    }
  }
}

private final class IconMotionView: ExpoView {
  var playback = Playback() { didSet { needsUpdate = true } }
  private var needsUpdate = false
  private var animations: [String: CAKeyframeAnimation] = [:]

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    layer.allowsGroupOpacity = false
  }

  // Fading several overlapping children needs an offscreen pass on every frame. A single one does not.
  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    layer.allowsGroupOpacity = subviews.count > 1
  }

  override func willRemoveSubview(_ subview: UIView) {
    super.willRemoveSubview(subview)
    // The removed view is still in the list at this point.
    layer.allowsGroupOpacity = subviews.count > 2
  }

  func setTracks(_ tracks: [MotionTrack]) {
    for key in animations.keys { layer.removeAnimation(forKey: key) }
    animations.removeAll(keepingCapacity: true)
    for track in tracks {
      guard let path = track.keyPath else { continue }
      let animation = CAKeyframeAnimation(keyPath: path)
      animation.keyTimes = track.inputRange.map { NSNumber(value: $0) }
      let factor = track.property == "rotate" ? Double.pi / 180 : 1
      animation.values = track.outputRange.map { NSNumber(value: $0 * factor) }
      animation.duration = track.duration / 1000
      animation.calculationMode = .linear
      animation.repeatCount = .infinity
      // Slow decoration needs no more than 60 frames per second on a ProMotion display.
      animation.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
      animations["planit.icon." + path] = animation
    }
    needsUpdate = true
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      for key in animations.keys { layer.removeAnimation(forKey: key) }
    } else {
      needsUpdate = true
      applyMotion()
    }
  }

  func applyMotion() {
    guard needsUpdate, window != nil else { return }
    needsUpdate = false

    // Reuse the keyframes when a clipped card rejoins the screen's timeline.
    let time = playback.time / 1000
    let start = playback.running ? layer.convertTime(time, from: nil) : 0
    for (key, animation) in animations {
      animation.beginTime = start
      animation.speed = playback.running ? 1 : 0
      animation.timeOffset = playback.running ? 0 : time
      layer.add(animation, forKey: key)
    }
  }
}
