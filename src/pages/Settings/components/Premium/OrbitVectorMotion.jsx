import React from 'react';
import { Platform } from 'react-native';
import Animated, { createAnimatedComponent, useAnimatedProps, useAnimatedStyle } from 'react-native-reanimated';
import Svg, { G } from 'react-native-svg';

const WEB = Platform.OS === 'web';

// SVG accepts transform at mount. Fabric updates the underlying six-value matrix directly.
export const MovingGroup = createAnimatedComponent(React.forwardRef(function VectorGroup({ matrix, ...props }, ref) {
  return <G ref={ref} transform={matrix} {...props} />;
}));

export function pose(x, y, angle, sx = 1, sy = sx) {
  'worklet';
  const radians = angle * Math.PI / 180;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const matrix = [c * sx, s * sx, -s * sy, c * sy, x, y];
  return WEB ? { transform: 'matrix(' + matrix.join(' ') + ')' } : { matrix };
}

// Android rebuilds an SvgView bitmap whenever a descendant changes. Move small
// static drawings as native views instead, with a shared origin for nested poses.
export const layeredFlight = Platform.OS === 'android';
export const useFlightMotion = layeredFlight ? useAnimatedStyle : useAnimatedProps;

export function flightPose(x, y, angle, sx = 1, sy = sx) {
  'worklet';
  if (!layeredFlight) return pose(x, y, angle, sx, sy);
  return { transform: [{ translateX: x }, { translateY: y }, { rotate: angle + 'deg' }, { scaleX: sx }, { scaleY: sy }] };
}

export function FlightArt({ radius, centered = true, children }) {
  if (!layeredFlight) return children;
  const size = radius * 2;
  return <Svg width={size} height={size} viewBox={`-${radius} -${radius} ${size} ${size}`}
    style={centered ? { position: 'absolute', left: -radius, top: -radius } : undefined}>{children}</Svg>;
}

const origin = { position: 'absolute', left: 0, top: 0, width: 360, height: 360, transformOrigin: 'left top' };

export function FlightLayer({ motion, radius, children }) {
  if (!layeredFlight) return <MovingGroup animatedProps={motion}>{children}</MovingGroup>;
  if (!radius) return <Animated.View style={[origin, motion]}>{children}</Animated.View>;
  return <Animated.View style={[{ position: 'absolute', left: -radius, top: -radius }, motion]}>
    <FlightArt radius={radius} centered={false}>{children}</FlightArt>
  </Animated.View>;
}
