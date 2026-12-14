import { Platform } from "react-native";
import * as Device from "expo-device";

// iOS keeps the screen's corner radius private, so it comes from the model identifier.
const IPHONE_CORNER_RADII = [
  [39, ["iPhone10,3", "iPhone10,6", "iPhone11,2", "iPhone11,4", "iPhone11,6", "iPhone12,3", "iPhone12,5"]],
  [41.5, ["iPhone11,8", "iPhone12,1"]],
  [44, ["iPhone13,1", "iPhone14,4"]],
  [142 / 3, ["iPhone13,2", "iPhone13,3", "iPhone14,2", "iPhone14,5", "iPhone14,7", "iPhone17,5"]],
  [160 / 3, ["iPhone13,4", "iPhone14,3", "iPhone14,8"]],
  [55, ["iPhone15,2", "iPhone15,3", "iPhone15,4", "iPhone15,5", "iPhone16,1", "iPhone16,2", "iPhone17,3", "iPhone17,4"]],
  [62, ["iPhone17,1", "iPhone17,2", "iPhone18,1", "iPhone18,2", "iPhone18,3"]],
];

const RADIUS_BY_MODEL = new Map(
  IPHONE_CORNER_RADII.flatMap(([radius, models]) => models.map(model => [model, radius]))
);

// Null for Android, simulators, iPads and models newer than this list.
export const getDisplayCornerRadius = () => (
  Platform.OS === "ios" ? RADIUS_BY_MODEL.get(Device.modelId) ?? null : null
);
