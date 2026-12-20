import React from 'react';
import { Platform } from 'react-native';
import { createAnimatedComponent } from 'react-native-reanimated';
import { G } from 'react-native-svg';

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
