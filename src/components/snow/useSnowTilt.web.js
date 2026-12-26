import { useEffect } from 'react';
import { useSharedValue } from 'react-native-reanimated';

export default function useSnowTilt() {
  const tilt = useSharedValue(0);
  useEffect(() => {
    const onOrientation = ({ beta, gamma }) => {
      if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
      const radians = Math.PI / 180;
      const angle = (window.screen.orientation?.angle ?? window.orientation ?? 0) * radians;
      const x = Math.sin(gamma * radians) * Math.cos(beta * radians);
      const y = Math.sin(beta * radians);
      tilt.value = (x * Math.cos(angle) + y * Math.sin(angle)) * 1.65;
    };
    // Browsers that require explicit permission keep the natural breeze.
    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, [tilt]);
  return tilt;
}
