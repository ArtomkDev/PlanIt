import { requireOptionalNativeModule } from "expo";

let swiftUI;

// Dev clients built before @expo/ui was linked still use the React Native controls.
export default function loadSwiftUI() {
  if (swiftUI !== undefined) return swiftUI;
  swiftUI = null;
  if (!requireOptionalNativeModule("ExpoUI")) return null;
  try {
    swiftUI = { ...require("@expo/ui/swift-ui"), modifiers: require("@expo/ui/swift-ui/modifiers") };
  } catch {
    // An older native module may not register every view imported by the JS package.
    return null;
  }
  return swiftUI;
}
