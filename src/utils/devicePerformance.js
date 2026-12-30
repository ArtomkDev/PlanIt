import { Platform } from "react-native";
import * as Device from "expo-device";

// Android phones with 4 GB of RAM or less pair it with CPUs and GPUs that cannot
// rasterize decorative SVG layers within a frame budget.
const LOW_END_MEMORY_BYTES = 5 * 1024 ** 3;

export const isLowEndDevice = Platform.OS === "android"
  && Number.isFinite(Device.totalMemory)
  && Device.totalMemory < LOW_END_MEMORY_BYTES;

export function prefersLightweightSnow() {
  if (Platform.OS === "web") {
    const { hardwareConcurrency, deviceMemory } = globalThis.navigator ?? {};
    return hardwareConcurrency <= 2 || deviceMemory <= 2;
  }
  return isLowEndDevice || (Platform.OS === "ios" && Number.isFinite(Device.totalMemory)
    && Device.totalMemory <= 3 * 1024 ** 3);
}
