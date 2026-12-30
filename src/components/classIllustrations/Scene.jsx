import React from 'react';
import { G, Path } from 'react-native-svg';

// Anchor the different artwork widths to the same lower-right corner of a 352 × 100 card.
export function Scene({ hasTimeBadge, width = 180, children }) {
  const scale = hasTimeBadge ? 2 / 3 : 1;
  return <G transform={`translate(${352 - width * scale} ${100 - 100 * scale}) scale(${scale})`} fill="none">
    {children}
  </G>;
}

export function Spark({ x, y, size, color = '#FFF9EA' }) {
  return <Path transform={`translate(${x} ${y}) scale(${size / 10})`} fill={color}
    d="M0 -10Q1 -1 8 0Q1 1 0 10Q-1 1 -8 0Q-1 -1 0 -10Z" />;
}

export function Leaf({ transform, color }) {
  return <G transform={transform}>
    <Path d="M0 0Q-16 -11 0 -28Q16 -11 0 0" fill={color} />
    <Path d="M0 0V-15" fill="none" stroke="#FFF3AE" strokeWidth={1.2} opacity={0.45} />
  </G>;
}
