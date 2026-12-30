import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform } from "react-native";
import { CURVES, motionDuration } from "../config/motion";

// hidden → open → closing → hidden; showing again while closing goes straight back to open.
export const getPresencePhase = (phase, event) => {
  if (event === "show") return "open";
  if (event === "hide") return phase === "hidden" ? "hidden" : "closing";
  return phase === "closing" ? "hidden" : phase;
};

// Keeps an overlay mounted until its exit animation ends. `progress` runs 0 → 1 as it enters and back to 0 as it leaves.
export default function usePresence(shown, { enterDuration, exitDuration, reduceMotion = false }) {
  const [phase, setPhase] = useState(shown ? "open" : "hidden");
  const progress = useRef(new Animated.Value(0)).current;
  const options = useRef(null);
  options.current = { enterDuration, exitDuration, reduceMotion };

  const nextPhase = getPresencePhase(phase, shown ? "show" : "hide");
  if (nextPhase !== phase) setPhase(nextPhase);

  useEffect(() => {
    if (phase === "hidden") return undefined;
    const entering = phase === "open";
    const finishExit = () => setPhase((current) => getPresencePhase(current, "exited"));
    const duration = motionDuration(
      entering ? options.current.enterDuration : options.current.exitDuration,
      options.current.reduceMotion,
    );
    if (!duration) {
      progress.setValue(entering ? 1 : 0);
      if (!entering) finishExit();
      return undefined;
    }
    const animation = Animated.timing(progress, {
      toValue: entering ? 1 : 0,
      duration,
      easing: Easing.bezier(...(entering ? CURVES.enter : CURVES.exit)),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start(({ finished }) => {
      if (finished && !entering) finishExit();
    });
    return () => animation.stop();
  }, [phase, progress]);

  return { mounted: phase !== "hidden", closing: phase === "closing", progress };
}
