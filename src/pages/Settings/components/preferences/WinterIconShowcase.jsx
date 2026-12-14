import React, { useCallback, useMemo, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Snowflake, Sparkle } from 'phosphor-react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { AmbientParticleLayer, getPackTheme } from './IconPackShowcase';

const CONTINUOUS_CURVE = Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null;
const DEFAULT_CARD_SIZE = Object.freeze({ width: 356, height: 320 });
const ROOF_CAP_HEIGHT = 46;
const BOTTOM_LANDSCAPE_HEIGHT = 76;
const ICON_CAP_WIDTH = 70;
const ICON_CAP_HEIGHT = 24;

// Phases stay inside [0.16, 0.84] so every fade-out/wrap/fade-in interpolation inputRange is strictly monotonic.
const BACK_SNOW_FLAKES = [
  { id: 'b1', left: '5%', size: 4, speed: 'slow', phase: 0.18, sway: 8, opacity: 0.52 },
  { id: 'b2', left: '13%', size: 3.5, speed: 'mid', phase: 0.56, sway: -7, opacity: 0.44 },
  { id: 'b3', left: '22%', size: 12, kind: 'crystal', speed: 'slow', phase: 0.32, sway: 10, opacity: 0.42, spin: 180 },
  { id: 'b4', left: '31%', size: 4, speed: 'mid', phase: 0.78, sway: -9, opacity: 0.48 },
  { id: 'b5', left: '40%', size: 4.5, speed: 'slow', phase: 0.44, sway: 8, opacity: 0.5 },
  { id: 'b6', left: '49%', size: 3.5, speed: 'mid', phase: 0.22, sway: -7, opacity: 0.46 },
  { id: 'b7', left: '58%', size: 11, kind: 'crystal', speed: 'slow', phase: 0.68, sway: 9, opacity: 0.38, spin: -180 },
  { id: 'b8', left: '67%', size: 4.5, speed: 'mid', phase: 0.38, sway: -8, opacity: 0.5 },
  { id: 'b9', left: '76%', size: 3.5, speed: 'slow', phase: 0.82, sway: 7, opacity: 0.45 },
  { id: 'b10', left: '84%', size: 12, kind: 'crystal', speed: 'mid', phase: 0.5, sway: -9, opacity: 0.4, spin: 180 },
  { id: 'b11', left: '91%', size: 4, speed: 'slow', phase: 0.26, sway: 6, opacity: 0.48 },
  { id: 'b12', left: '96%', size: 3.5, speed: 'mid', phase: 0.72, sway: -6, opacity: 0.42 },
];

const FRONT_SNOW_FLAKES = [
  { id: 'f1', left: '9%', size: 5.5, speed: 'mid', phase: 0.24, sway: 13, opacity: 0.86 },
  { id: 'f2', left: '19%', size: 5, speed: 'fast', phase: 0.64, sway: -11, opacity: 0.78 },
  { id: 'f3', left: '30%', size: 14, kind: 'crystal', speed: 'mid', phase: 0.17, sway: 14, opacity: 0.72, spin: 360 },
  { id: 'f4', left: '42%', size: 6, speed: 'fast', phase: 0.82, sway: -13, opacity: 0.84 },
  { id: 'f5', left: '53%', size: 5, speed: 'mid', phase: 0.46, sway: 12, opacity: 0.76 },
  { id: 'f6', left: '63%', size: 13, kind: 'crystal', speed: 'fast', phase: 0.31, sway: -14, opacity: 0.68, spin: -360 },
  { id: 'f7', left: '74%', size: 6, speed: 'mid', phase: 0.74, sway: 12, opacity: 0.82 },
  { id: 'f8', left: '83%', size: 5, speed: 'fast', phase: 0.52, sway: -10, opacity: 0.74 },
  { id: 'f9', left: '92%', size: 12, kind: 'crystal', speed: 'mid', phase: 0.37, sway: 11, opacity: 0.66, spin: 360 },
  { id: 'f10', left: '25%', size: 4.5, speed: 'fast', phase: 0.41, sway: -9, opacity: 0.72 },
];

const SKY_STARS = [
  { id: 's1', top: 20, left: '14%', size: 2.5, opacity: 0.52 },
  { id: 's2', top: 28, left: '34%', size: 2, opacity: 0.4 },
  { id: 's3', top: 18, left: '54%', size: 3, opacity: 0.48 },
  { id: 's4', top: 32, left: '69%', size: 2, opacity: 0.42 },
  { id: 's5', top: 24, left: '84%', size: 2.5, opacity: 0.5 },
];

const buildPinePath = (cx, tipY, baseY, halfW) => {
  const h = baseY - tipY;
  const y1 = tipY + h * 0.34;
  const y2 = tipY + h * 0.64;
  const y1In = tipY + h * 0.28;
  const y2In = tipY + h * 0.55;
  return [
    `M ${cx} ${tipY}`,
    `L ${cx + halfW * 0.52} ${y1}`,
    `L ${cx + halfW * 0.26} ${y1In}`,
    `L ${cx + halfW * 0.8} ${y2}`,
    `L ${cx + halfW * 0.44} ${y2In}`,
    `L ${cx + halfW} ${baseY}`,
    `L ${cx - halfW} ${baseY}`,
    `L ${cx - halfW * 0.44} ${y2In}`,
    `L ${cx - halfW * 0.8} ${y2}`,
    `L ${cx - halfW * 0.26} ${y1In}`,
    `L ${cx - halfW * 0.52} ${y1}`,
    'Z',
  ].join(' ');
};

const buildIciclePath = (cx, topY, halfW, length) => (
  `M ${cx - halfW} ${topY} Q ${cx - halfW * 0.35} ${topY + length * 0.72} ${cx} ${topY + length} Q ${cx + halfW * 0.35} ${topY + length * 0.72} ${cx + halfW} ${topY} Z`
);

const buildRoofCapPath = (width) => {
  const w = Math.max(200, width);
  const right = w + 2;
  const p = ratio => Math.round(w * ratio * 10) / 10;

  return [
    'M 0 28',
    'C 0 13.5, 7.5 5.5, 20 5',
    `C ${p(0.14)} 4.5, ${p(0.22)} 1, ${p(0.35)} 3.2`,
    `C ${p(0.45)} 5, ${p(0.54)} 5.4, ${p(0.64)} 2.8`,
    `C ${p(0.75)} 0.6, ${p(0.85)} 4, ${w - 18} 5`,
    `C ${w - 5.5} 5.5, ${right} 13.5, ${right} 31`,
    `C ${right} 35.2, ${right - 5.4} 35.4, ${right - 6.2} 30.2`,
    `C ${right - 7.4} 21.2, ${w - 11} 14.5, ${w - 22} 14.2`,
    `C ${w - 34} 13.8, ${w - 46} 19, ${w - 60} 16.5`,
    `C ${p(0.72)} 14.2, ${p(0.64)} 11.4, ${p(0.54)} 14`,
    `C ${p(0.44)} 16.6, ${p(0.36)} 13.4, ${p(0.27)} 12.2`,
    `C ${p(0.18)} 11, 40 18.2, 26 15`,
    'C 13.5 12.4, 7.4 20.5, 6 28.4',
    'C 5.2 33.2, 0 32.8, 0 28 Z',
  ].join(' ');
};

export const getWinterPalette = (isDark) => getPackTheme('winter', isDark);

// Bespoke smooth Bézier snow-cap vectors tailored to each winter icon's composition (icon sits at 5..65, r=14).
export const WinterIconCap = React.memo(function WinterIconCap({ iconId, palette }) {
  const gradId = `icon-cap-grad-${iconId}`;
  const renderIconArt = () => {
    switch (iconId) {
      // Twin organic snow pillows flanking the central gold hanging thread + dainty icicles.
      case 'evergreen':
        return (
          <>
            <Path
              d="M 4.5 16 C 4.5 8.5, 9.5 4.2, 17 4.2 C 22 4.2, 26.5 4.6, 28.5 7 C 29.8 8.6, 28.2 10.6, 25.5 10.2 C 21 9.5, 16.5 12, 12 11.4 C 8.5 11, 7.6 14.5, 7 16.6 C 6.6 18.2, 4.5 18, 4.5 16 Z"
              fill={palette.capShade}
              transform="translate(0, 1.3)"
            />
            <Path
              d="M 4.5 16 C 4.5 8.5, 9.5 4.2, 17 4.2 C 22 4.2, 26.5 4.6, 28.5 7 C 29.8 8.6, 28.2 10.6, 25.5 10.2 C 21 9.5, 16.5 12, 12 11.4 C 8.5 11, 7.6 14.5, 7 16.6 C 6.6 18.2, 4.5 18, 4.5 16 Z"
              fill={`url(#${gradId})`}
            />
            <Path d={buildIciclePath(13.5, 10.6, 1.3, 4.8)} fill={palette.capIcicle} opacity={0.9} />
            <Path
              d="M 65.5 15.5 C 65.5 8.5, 60.5 4.2, 53 4.2 C 48 4.2, 43.5 4.6, 41.5 7 C 40.2 8.6, 41.8 10.6, 44.5 10.2 C 49 9.5, 53.5 11.8, 58 11.2 C 61.5 10.8, 62.4 14.2, 63 16.2 C 63.4 17.8, 65.5 17.6, 65.5 15.5 Z"
              fill={palette.capShade}
              transform="translate(0, 1.3)"
            />
            <Path
              d="M 65.5 15.5 C 65.5 8.5, 60.5 4.2, 53 4.2 C 48 4.2, 43.5 4.6, 41.5 7 C 40.2 8.6, 41.8 10.6, 44.5 10.2 C 49 9.5, 53.5 11.8, 58 11.2 C 61.5 10.8, 62.4 14.2, 63 16.2 C 63.4 17.8, 65.5 17.6, 65.5 15.5 Z"
              fill={`url(#${gradId})`}
            />
            <Path d={buildIciclePath(56, 10.4, 1.2, 4.2)} fill={palette.capIcicle} opacity={0.85} />
          </>
        );

      // Full silky undulating snow blanket wrapping both rounded corners + small frost crystal.
      case 'snowcap':
        return (
          <>
            <Path
              d="M 4.5 16.5 C 4.5 8.5, 9.5 3.8, 18.5 3.6 C 25.5 3.4, 30 1.4, 38.5 2.4 C 45.5 3.2, 50.5 2.6, 55.5 4 C 61.8 5.6, 65.5 9.8, 65.5 16.5 C 65.5 18.5, 63 18.6, 62.4 16.4 C 61.5 13.2, 59 10.8, 54.5 11.6 C 49.2 12.6, 45 9.6, 39 11.2 C 32.5 12.8, 28 9.6, 22 11.4 C 16.5 13, 11 10.4, 8 15.8 C 7.1 17.8, 4.5 18.2, 4.5 16.5 Z"
              fill={palette.capShade}
              transform="translate(0, 1.5)"
            />
            <Path
              d="M 4.5 16.5 C 4.5 8.5, 9.5 3.8, 18.5 3.6 C 25.5 3.4, 30 1.4, 38.5 2.4 C 45.5 3.2, 50.5 2.6, 55.5 4 C 61.8 5.6, 65.5 9.8, 65.5 16.5 C 65.5 18.5, 63 18.6, 62.4 16.4 C 61.5 13.2, 59 10.8, 54.5 11.6 C 49.2 12.6, 45 9.6, 39 11.2 C 32.5 12.8, 28 9.6, 22 11.4 C 16.5 13, 11 10.4, 8 15.8 C 7.1 17.8, 4.5 18.2, 4.5 16.5 Z"
              fill={`url(#${gradId})`}
            />
            <Path
              d="M 54 1.2 L 54.9 3.6 L 57.3 4.5 L 54.9 5.4 L 54 7.8 L 53.1 5.4 L 50.7 4.5 L 53.1 3.6 Z"
              fill={palette.capAccent}
            />
          </>
        );

      // Cozy asymmetric drift draping over the top-right corner, leaving the red Santa hat on the left open.
      case 'santa':
        return (
          <>
            <Path
              d="M 35 6.8 C 36.8 4.4, 42.5 3.4, 50.5 3.8 C 59.8 4.2, 65.6 9, 65.6 18.5 C 65.6 20.6, 62.8 20.6, 62.2 18.2 C 61.2 14, 58.2 11, 52.5 11.4 C 46.8 11.8, 43.2 10, 38.5 10.2 C 35.4 10.4, 33.8 8.4, 35 6.8 Z"
              fill={palette.capShade}
              transform="translate(0, 1.4)"
            />
            <Path
              d="M 35 6.8 C 36.8 4.4, 42.5 3.4, 50.5 3.8 C 59.8 4.2, 65.6 9, 65.6 18.5 C 65.6 20.6, 62.8 20.6, 62.2 18.2 C 61.2 14, 58.2 11, 52.5 11.4 C 46.8 11.8, 43.2 10, 38.5 10.2 C 35.4 10.4, 33.8 8.4, 35 6.8 Z"
              fill={`url(#${gradId})`}
            />
          </>
        );

      // Frosted shoulders flanking the ornament clasp with delicate tapered crystal icicles.
      case 'bauble':
        return (
          <>
            <Path
              d="M 4.8 15 C 4.8 8.6, 9.6 4.4, 17 4.4 C 21.6 4.4, 24.8 5, 26.2 6.8 C 27.2 8.2, 25.8 9.8, 23.4 9.6 C 18.6 9.2, 13.5 10.6, 9.8 11.8 C 7.6 12.6, 7.2 14.6, 6.8 15.8 C 6.4 17, 4.8 16.8, 4.8 15 Z"
              fill={palette.capShade}
              transform="translate(0, 1.2)"
            />
            <Path
              d="M 4.8 15 C 4.8 8.6, 9.6 4.4, 17 4.4 C 21.6 4.4, 24.8 5, 26.2 6.8 C 27.2 8.2, 25.8 9.8, 23.4 9.6 C 18.6 9.2, 13.5 10.6, 9.8 11.8 C 7.6 12.6, 7.2 14.6, 6.8 15.8 C 6.4 17, 4.8 16.8, 4.8 15 Z"
              fill={`url(#${gradId})`}
            />
            <Path d={buildIciclePath(12.2, 10.4, 1.3, 5.4)} fill={palette.capIcicle} opacity={0.92} />
            <Path d={buildIciclePath(17.8, 9.4, 1.0, 3.8)} fill={palette.capIcicle} opacity={0.8} />
            <Path
              d="M 65.2 15 C 65.2 8.6, 60.4 4.4, 53 4.4 C 48.4 4.4, 45.2 5, 43.8 6.8 C 42.8 8.2, 44.2 9.8, 46.6 9.6 C 51.4 9.2, 56.5 10.6, 60.2 11.8 C 62.4 12.6, 62.8 14.6, 63.2 15.8 C 63.6 17, 65.2 16.8, 65.2 15 Z"
              fill={palette.capShade}
              transform="translate(0, 1.2)"
            />
            <Path
              d="M 65.2 15 C 65.2 8.6, 60.4 4.4, 53 4.4 C 48.4 4.4, 45.2 5, 43.8 6.8 C 42.8 8.2, 44.2 9.8, 46.6 9.6 C 51.4 9.2, 56.5 10.6, 60.2 11.8 C 62.4 12.6, 62.8 14.6, 63.2 15.8 C 63.6 17, 65.2 16.8, 65.2 15 Z"
              fill={`url(#${gradId})`}
            />
            <Path d={buildIciclePath(57.2, 10.4, 1.3, 5)} fill={palette.capIcicle} opacity={0.9} />
          </>
        );

      // Piped royal-icing snow scallop with festive holly berry dot on the right.
      case 'gingerbread':
        return (
          <>
            <Path
              d="M 5 15 C 5 8.2, 10.5 4, 19.5 4.2 C 25.5 4.4, 29.5 2.4, 35 2.4 C 40.5 2.4, 44.5 4.4, 50.5 4.2 C 59.5 4, 65 8.2, 65 15 C 65 16.8, 62.6 17, 62 15.2 C 60.8 11.8, 57.5 11, 53.5 12 C 49.5 13, 45.5 9.8, 41 11.4 C 36.8 12.8, 33.2 12.8, 29 11.4 C 24.5 9.8, 20.5 13, 16.5 12 C 12.5 11, 9.2 11.8, 8 15.2 C 7.4 17, 5 16.8, 5 15 Z"
              fill={palette.capShade}
              transform="translate(0, 1.3)"
            />
            <Path
              d="M 5 15 C 5 8.2, 10.5 4, 19.5 4.2 C 25.5 4.4, 29.5 2.4, 35 2.4 C 40.5 2.4, 44.5 4.4, 50.5 4.2 C 59.5 4, 65 8.2, 65 15 C 65 16.8, 62.6 17, 62 15.2 C 60.8 11.8, 57.5 11, 53.5 12 C 49.5 13, 45.5 9.8, 41 11.4 C 36.8 12.8, 33.2 12.8, 29 11.4 C 24.5 9.8, 20.5 13, 16.5 12 C 12.5 11, 9.2 11.8, 8 15.2 C 7.4 17, 5 16.8, 5 15 Z"
              fill={`url(#${gradId})`}
            />
            <Path d="M 50.2 5.4 C 50.2 4.1, 52.2 4.1, 52.2 5.4 C 52.2 6.7, 50.2 6.7, 50.2 5.4 Z" fill="#EF4444" />
            <Path d="M 53.8 6.4 C 53.8 5.2, 55.6 5.2, 55.6 6.4 C 55.6 7.6, 53.8 7.6, 53.8 6.4 Z" fill="#22C55E" />
          </>
        );

      // Soft pillowy marshmallow-like snow clouds perched along the center-left and right rim.
      case 'cocoa':
        return (
          <>
            <Path
              d="M 10 10.8 C 9.4 7.4, 12.4 4.2, 17.5 4.2 C 20.8 4.2, 23 2.4, 27.5 2.6 C 32 2.8, 34.8 4.8, 36.2 7.2 C 37.2 9, 35.6 11, 32.8 10.8 C 28 10.4, 23.2 12.2, 17.5 11.6 C 13.4 11.2, 10.4 12.4, 10 10.8 Z"
              fill={palette.capShade}
              transform="translate(0, 1.3)"
            />
            <Path
              d="M 10 10.8 C 9.4 7.4, 12.4 4.2, 17.5 4.2 C 20.8 4.2, 23 2.4, 27.5 2.6 C 32 2.8, 34.8 4.8, 36.2 7.2 C 37.2 9, 35.6 11, 32.8 10.8 C 28 10.4, 23.2 12.2, 17.5 11.6 C 13.4 11.2, 10.4 12.4, 10 10.8 Z"
              fill={`url(#${gradId})`}
            />
            <Path
              d="M 42.5 7.4 C 44 4.4, 48.5 3.4, 54.5 4.2 C 61.2 5, 65.4 9.2, 65.4 16 C 65.4 17.8, 63 17.8, 62.4 15.8 C 61.4 12.4, 58.6 10.6, 53.5 10.8 C 48.4 11, 41.2 10, 42.5 7.4 Z"
              fill={palette.capShade}
              transform="translate(0, 1.3)"
            />
            <Path
              d="M 42.5 7.4 C 44 4.4, 48.5 3.4, 54.5 4.2 C 61.2 5, 65.4 9.2, 65.4 16 C 65.4 17.8, 63 17.8, 62.4 15.8 C 61.4 12.4, 58.6 10.6, 53.5 10.8 C 48.4 11, 41.2 10, 42.5 7.4 Z"
              fill={`url(#${gradId})`}
            />
          </>
        );

      // Sharp crystalline frost fringe wrapping both corners with multi-length icicles & ice diamond glint.
      case 'frost':
        return (
          <>
            <Path
              d="M 4.5 17 C 4.5 8.5, 9.8 4, 18.8 3.8 C 28.5 3.6, 41.5 3.6, 51.2 3.8 C 60.2 4, 65.5 8.5, 65.5 17 C 65.5 18.8, 63.2 18.8, 62.6 16.8 C 61.6 13, 58.6 9.8, 52.5 9.8 C 43 9.8, 27 9.8, 17.5 9.8 C 11.4 9.8, 8.4 13, 7.4 16.8 C 6.8 18.8, 4.5 18.8, 4.5 17 Z"
              fill={palette.capShade}
              transform="translate(0, 1.2)"
            />
            <Path
              d="M 4.5 17 C 4.5 8.5, 9.8 4, 18.8 3.8 C 28.5 3.6, 41.5 3.6, 51.2 3.8 C 60.2 4, 65.5 8.5, 65.5 17 C 65.5 18.8, 63.2 18.8, 62.6 16.8 C 61.6 13, 58.6 9.8, 52.5 9.8 C 43 9.8, 27 9.8, 17.5 9.8 C 11.4 9.8, 8.4 13, 7.4 16.8 C 6.8 18.8, 4.5 18.8, 4.5 17 Z"
              fill={`url(#${gradId})`}
            />
            <Path d={buildIciclePath(14, 9.4, 1.3, 6.2)} fill={palette.capIcicle} opacity={0.94} />
            <Path d={buildIciclePath(24, 9.2, 1.1, 4.4)} fill={palette.capIcicle} opacity={0.82} />
            <Path d={buildIciclePath(46, 9.2, 1.1, 4.6)} fill={palette.capIcicle} opacity={0.84} />
            <Path d={buildIciclePath(56, 9.4, 1.3, 6)} fill={palette.capIcicle} opacity={0.94} />
            <Path d="M 35 1 L 35.8 3.2 L 38 4 L 35.8 4.8 L 35 7 L 34.2 4.8 L 32 4 L 34.2 3.2 Z" fill={palette.capAccent} />
          </>
        );

      // Wind-swept snow crest hugging the top-left corner with a crisp polar star, keeping the right star clear.
      case 'polaris':
      default:
        return (
          <>
            <Path
              d="M 4.4 18 C 4.4 8.8, 10 3.8, 19.5 3.6 C 28 3.4, 36.5 4.2, 41.5 6.8 C 43 7.8, 41.8 10, 38.8 10 C 31.8 10, 26.2 11.6, 19.5 11.2 C 12.6 10.8, 8.8 13.6, 7.6 18.2 C 7 20.4, 4.4 20.2, 4.4 18 Z"
              fill={palette.capShade}
              transform="translate(0, 1.4)"
            />
            <Path
              d="M 4.4 18 C 4.4 8.8, 10 3.8, 19.5 3.6 C 28 3.4, 36.5 4.2, 41.5 6.8 C 43 7.8, 41.8 10, 38.8 10 C 31.8 10, 26.2 11.6, 19.5 11.2 C 12.6 10.8, 8.8 13.6, 7.6 18.2 C 7 20.4, 4.4 20.2, 4.4 18 Z"
              fill={`url(#${gradId})`}
            />
            <Path
              d="M 16 1.2 L 16.8 3.6 L 19.2 4.4 L 16.8 5.2 L 16 7.6 L 15.2 5.2 L 12.8 4.4 L 15.2 3.6 Z"
              fill={palette.capAccent}
            />
          </>
        );
    }
  };

  return (
    <View
      testID={`winter-cap-${iconId}`}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.capFrame}
    >
      <Svg width={ICON_CAP_WIDTH} height={ICON_CAP_HEIGHT} viewBox={`0 0 ${ICON_CAP_WIDTH} ${ICON_CAP_HEIGHT}`}>
        <Defs>
          <SvgLinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={palette.capTop} />
            <Stop offset="100%" stopColor={palette.capBottom} />
          </SvgLinearGradient>
        </Defs>
        {renderIconArt()}
      </Svg>
    </View>
  );
});

export const WinterCardRoofCap = React.memo(function WinterCardRoofCap({
  width,
  palette,
  testID = 'winter-card-roof-cap',
  gradId = 'winter-roof-grad',
}) {
  const svgWidth = Math.max(200, width) + 2;
  const roofPath = useMemo(() => buildRoofCapPath(width), [width]);

  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.roofCapFrame}
    >
      <Svg width={svgWidth} height={ROOF_CAP_HEIGHT} viewBox={`0 0 ${svgWidth} ${ROOF_CAP_HEIGHT}`}>
        <Defs>
          <SvgLinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={palette.capTop} />
            <Stop offset="100%" stopColor={palette.capBottom} />
          </SvgLinearGradient>
        </Defs>
        <Path d={roofPath} fill={palette.capShade} transform="translate(0, 2.2)" />
        <Path
          d={roofPath}
          fill={`url(#${gradId})`}
          stroke={palette.capStroke}
          strokeWidth={0.75}
        />
        <Path d={buildIciclePath(32, 15.5, 1.9, 8.5)} fill={palette.capIcicle} opacity={0.88} />
        <Path d={buildIciclePath(40, 15.8, 1.3, 5.5)} fill={palette.capIcicle} opacity={0.74} />
        <Path d={buildIciclePath(width - 42, 16.2, 1.9, 8)} fill={palette.capIcicle} opacity={0.86} />
        <Path d={buildIciclePath(width - 34, 15.6, 1.3, 5.2)} fill={palette.capIcicle} opacity={0.72} />
      </Svg>
    </View>
  );
});

export const WinterBottomLandscape = React.memo(function WinterBottomLandscape({
  width,
  palette,
  compact = false,
  testID = 'winter-bottom-landscape',
  gradId = 'winter-drift-front',
}) {
  const w = Math.max(200, width);
  const h = compact ? 48 : BOTTOM_LANDSCAPE_HEIGHT;
  const p = ratio => Math.round(w * ratio * 10) / 10;

  const backRidge = compact
    ? `M 0 34 C ${p(0.2)} 24, ${p(0.42)} 34, ${p(0.64)} 28 C ${p(0.82)} 22, ${p(0.92)} 24, ${w} 28 L ${w} ${h} L 0 ${h} Z`
    : `M 0 54 C ${p(0.18)} 36, ${p(0.34)} 48, ${p(0.52)} 44 C ${p(0.72)} 39, ${p(0.86)} 28, ${w} 38 L ${w} ${h} L 0 ${h} Z`;
  const frontDrift = compact
    ? `M 0 38 C ${p(0.22)} 30, ${p(0.45)} 40, ${p(0.7)} 34 C ${p(0.86)} 30, ${p(0.94)} 35, ${w} 32 L ${w} ${h} L 0 ${h} Z`
    : `M 0 60 C ${p(0.18)} 47, ${p(0.36)} 63, ${p(0.58)} 54 C ${p(0.76)} 46, ${p(0.90)} 55, ${w} 48 L ${w} ${h} L 0 ${h} Z`;
  const frontCrest = compact
    ? `M 0 38 C ${p(0.22)} 30, ${p(0.45)} 40, ${p(0.7)} 34 C ${p(0.86)} 30, ${p(0.94)} 35, ${w} 32`
    : `M 0 60 C ${p(0.18)} 47, ${p(0.36)} 63, ${p(0.58)} 54 C ${p(0.76)} 46, ${p(0.90)} 55, ${w} 48`;

  const trees = useMemo(() => (
    compact
      ? [
        { id: 'ht-tall', d: buildPinePath(w - 44, 12, h, 12), fill: palette.pineBack, opacity: 0.92 },
        { id: 'ht-front', d: buildPinePath(w - 22, 19, h, 10), fill: palette.pineFront, opacity: 0.92 },
      ]
      : [
        { id: 't-left', d: buildPinePath(24, 34, h, 11), fill: palette.pineBack, opacity: 0.72 },
        { id: 't-right-far', d: buildPinePath(w - 80, 34, h, 10.5), fill: palette.pineBack, opacity: 0.8 },
        { id: 't-right-tall', d: buildPinePath(w - 54, 15, h, 16), fill: palette.pineBack, opacity: 0.95 },
        { id: 't-right-front', d: buildPinePath(w - 27, 25, h, 13.5), fill: palette.pineFront, opacity: 0.95 },
      ]
  ), [compact, h, palette.pineBack, palette.pineFront, w]);

  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.bottomLandscape, { height: h }]}
    >
      <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <Defs>
          <SvgLinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={palette.driftFrontTop} stopOpacity={palette.driftFrontOpacity} />
            <Stop offset="100%" stopColor={palette.driftFrontBottom} stopOpacity={Math.min(1, palette.driftFrontOpacity + 0.14)} />
          </SvgLinearGradient>
        </Defs>
        <Path d={backRidge} fill={palette.driftBackTop} opacity={palette.driftBackOpacity} />
        {trees.map(tree => (
          <Path key={tree.id} d={tree.d} fill={tree.fill} opacity={tree.opacity} />
        ))}
        {!compact && (
          <>
            <Path d={`M ${w - 54} 15 L ${w - 49} 24 Q ${w - 54} 22 ${w - 59} 24 Z`} fill={palette.pineSnowTip} />
            <Path d={`M ${w - 27} 25 L ${w - 23} 32.5 Q ${w - 27} 31 ${w - 31} 32.5 Z`} fill={palette.pineSnowTip} />
          </>
        )}
        <Path d={frontDrift} fill={`url(#${gradId})`} />
        <Path d={frontCrest} fill="none" stroke={palette.driftEdge} strokeWidth={1.2} />
      </Svg>
    </View>
  );
});

const WinterScenery = React.memo(function WinterScenery({ width, isDark, palette, clocks }) {
  const motion = useMemo(() => {
    if (!clocks) return null;
    return {
      spinCW: {
        transform: [{
          rotate: clocks.slow.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
        }],
      },
      spinCCW: {
        transform: [{
          rotate: clocks.slow.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] }),
        }],
      },
      sparklePrimary: {
        opacity: clocks.mid.interpolate({
          inputRange: [0, 0.5, 1],
          outputRange: isDark ? [0.28, 0.72, 0.28] : [0.22, 0.55, 0.22],
        }),
        transform: [{
          scale: clocks.mid.interpolate({
            inputRange: [0, 0.5, 1],
            outputRange: [0.84, 1.18, 0.84],
          }),
        }],
      },
      sparkleSecondary: {
        opacity: clocks.fast.interpolate({
          inputRange: [0, 0.5, 1],
          outputRange: isDark ? [0.5, 0.18, 0.5] : [0.38, 0.14, 0.38],
        }),
        transform: [{
          scale: clocks.fast.interpolate({
            inputRange: [0, 0.5, 1],
            outputRange: [1.14, 0.82, 1.14],
          }),
        }],
      },
    };
  }, [clocks, isDark]);

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.backdropClip}
    >
      <LinearGradient
        pointerEvents="none"
        colors={palette.aurora}
        locations={[0, 0.22, 0.48, 0.78]}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.4, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {SKY_STARS.map(({ id, left, top, size, opacity }) => (
        <View
          key={id}
          style={[
            styles.absDot,
            {
              left,
              top,
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: palette.star,
              opacity: isDark ? opacity : opacity * 0.65,
            },
          ]}
        />
      ))}

      <Animated.View style={[styles.skySparklePrimary, motion?.sparklePrimary || { opacity: isDark ? 0.52 : 0.38 }]}>
        <Sparkle size={14} color={palette.star} weight="fill" />
      </Animated.View>
      <Animated.View style={[styles.skySparkleSecondary, motion?.sparkleSecondary || { opacity: isDark ? 0.34 : 0.24 }]}>
        <Sparkle size={10} color={palette.snowCrystal} weight="fill" />
      </Animated.View>

      <Animated.View
        testID="winter-watermark-spin"
        style={[styles.watermarkTopRight, { opacity: isDark ? 0.14 : 0.15 }, motion?.spinCW]}
      >
        <Snowflake size={84} color={palette.snowCrystal} weight="thin" />
      </Animated.View>
      <Animated.View style={[styles.watermarkBottomLeft, { opacity: isDark ? 0.1 : 0.12 }, motion?.spinCCW]}>
        <Snowflake size={44} color={palette.snowCrystal} weight="thin" />
      </Animated.View>

      <WinterBottomLandscape width={width} palette={palette} />
    </View>
  );
});

export default function WinterIconShowcase({
  title,
  badgeLabel,
  isDark,
  palette,
  clocks,
  children,
}) {
  const [cardSize, setCardSize] = useState(DEFAULT_CARD_SIZE);

  const handleCardLayout = useCallback((event) => {
    const measuredWidth = Math.round(event.nativeEvent.layout.width);
    const measuredHeight = Math.round(event.nativeEvent.layout.height);
    if (measuredWidth > 0 && measuredHeight > 0) {
      setCardSize(current => (
        Math.abs(current.width - measuredWidth) >= 2 || Math.abs(current.height - measuredHeight) >= 6
          ? { width: measuredWidth, height: measuredHeight }
          : current
      ));
    }
  }, []);

  return (
    <View style={styles.section}>
      <View
        testID="app-icon-winter-card"
        onLayout={handleCardLayout}
        style={[
          styles.card,
          {
            backgroundColor: palette.fallback,
            borderColor: palette.border,
          },
        ]}
      >
        <LinearGradient
          pointerEvents="none"
          colors={palette.gradient}
          start={{ x: 0.05, y: 0 }}
          end={{ x: 0.95, y: 1 }}
          style={StyleSheet.absoluteFill}
        />

        <WinterScenery width={cardSize.width} isDark={isDark} palette={palette} clocks={clocks} />

        <AmbientParticleLayer
          testID="winter-snow-back"
          particles={BACK_SNOW_FLAKES}
          clocks={clocks}
          travelHeight={cardSize.height}
          palette={palette}
          isDark={isDark}
          style={styles.snowBack}
        />

        <View style={styles.content}>
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <View
                style={[
                  styles.iconBubble,
                  {
                    backgroundColor: palette.badgeBg,
                    borderColor: palette.badgeBorder,
                  },
                ]}
              >
                <Snowflake size={16} color={palette.badgeText} weight="bold" />
              </View>
              <Text
                accessibilityRole="header"
                style={[styles.title, { color: palette.title }]}
              >
                {title}
              </Text>
            </View>
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: palette.badgeBg,
                  borderColor: palette.badgeBorder,
                },
              ]}
            >
              <Sparkle size={10} color={palette.badgeText} weight="fill" />
              <Text style={[styles.badgeText, { color: palette.badgeText }]}>
                {badgeLabel}
              </Text>
            </View>
          </View>

          <View style={[styles.frostDivider, { backgroundColor: palette.divider }]} />

          {children}
        </View>

        <AmbientParticleLayer
          testID="winter-snow-front"
          particles={FRONT_SNOW_FLAKES}
          clocks={clocks}
          travelHeight={cardSize.height}
          palette={palette}
          isDark={isDark}
          style={styles.snowFront}
        />
      </View>

      <WinterCardRoofCap width={cardSize.width} palette={palette} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    position: 'relative',
    paddingTop: 8,
    marginBottom: Platform.OS === 'android' ? 16 : 24,
  },
  card: {
    position: 'relative',
    borderRadius: RADIUS.surface,
    ...CONTINUOUS_CURVE,
    borderWidth: 1,
    paddingTop: SPACE.lg + 8,
    paddingBottom: SPACE.lg,
    overflow: 'hidden',
  },
  roofCapFrame: {
    position: 'absolute',
    top: 0,
    left: -1,
    height: ROOF_CAP_HEIGHT,
    zIndex: 4,
  },
  backdropClip: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  bottomLandscape: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: BOTTOM_LANDSCAPE_HEIGHT,
  },
  absDot: {
    position: 'absolute',
  },
  skySparklePrimary: {
    position: 'absolute',
    top: 22,
    right: 98,
  },
  skySparkleSecondary: {
    position: 'absolute',
    top: 50,
    left: 116,
  },
  watermarkTopRight: {
    position: 'absolute',
    top: -14,
    right: -16,
  },
  watermarkBottomLeft: {
    position: 'absolute',
    bottom: 24,
    left: -12,
  },
  snowBack: {
    zIndex: 0,
  },
  snowFront: {
    zIndex: 3,
  },
  capFrame: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: ICON_CAP_WIDTH,
    height: ICON_CAP_HEIGHT,
  },
  content: {
    position: 'relative',
    zIndex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    marginBottom: SPACE.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  iconBubble: {
    width: 32,
    height: 32,
    borderRadius: 10,
    ...CONTINUOUS_CURVE,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...TYPE.subtitle,
    flexShrink: 1,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  frostDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: SPACE.lg,
    marginBottom: SPACE.xs,
  },
});
