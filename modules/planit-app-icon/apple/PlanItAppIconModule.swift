import ExpoModulesCore
import UIKit

public final class PlanItAppIconModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlanItAppIcon")

    Constant("supportsAlternateIcons") {
      Self.readOnMain { UIApplication.shared.supportsAlternateIcons }
    }

    Function("getAppIconName") {
      Self.readOnMain { UIApplication.shared.alternateIconName }
    }

    AsyncFunction("setAlternateAppIcon") { (name: String?, promise: Promise) in
      MainActor.assumeIsolated {
        Self.setIcon(name, promise: promise)
      }
    }.runOnQueue(.main)
  }

  // Expo invokes synchronous getters on the JavaScript thread.
  private static func readOnMain<T: Sendable>(_ read: @MainActor () -> T) -> T {
    if Thread.isMainThread { return MainActor.assumeIsolated(read) }
    return DispatchQueue.main.sync(execute: read)
  }

  @MainActor
  private static func setIcon(_ name: String?, promise: Promise) {
    let app = UIApplication.shared
    guard app.applicationState == .active,
          let scene = SceneGeometry.foregroundActiveScene(),
          scene.keyWindow != nil else {
      promise.reject("ERR_ICON_INACTIVE", "No active window for the icon alert")
      return
    }
    if let name {
      let icons = Bundle.main.object(forInfoDictionaryKey: "CFBundleIcons") as? [String: Any]
      let alternates = icons?["CFBundleAlternateIcons"] as? [String: Any]
      guard alternates?[name] != nil else {
        promise.reject("ERR_ICON_MISSING", "Missing CFBundleAlternateIcons entry for \(name)")
        return
      }
    }
    app.setAlternateIconName(name) { error in
      if let error = error as NSError? {
        promise.reject("\(error.domain):\(error.code)", error.localizedDescription)
      } else {
        promise.resolve(name)
      }
    }
  }
}
