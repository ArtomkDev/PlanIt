import { useEffect, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";

export default function useReduceTransparencyPreference() {
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "ios") return undefined;

    let active = true;
    const updatePreference = (value) => {
      if (active) setReduceTransparency(Boolean(value));
    };

    AccessibilityInfo.isReduceTransparencyEnabled?.()
      .then(updatePreference)
      .catch(() => {});

    const subscription = AccessibilityInfo.addEventListener?.(
      "reduceTransparencyChanged",
      updatePreference,
    );

    return () => {
      active = false;
      subscription?.remove?.();
    };
  }, []);

  return reduceTransparency;
}
