import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  CompassTool,
  FlowerLotus,
  Palette,
  Planet,
  Snowflake,
  Sparkle,
  StarFour,
} from 'phosphor-react-native';
import Svg, { Circle, G, Line, Path } from 'react-native-svg';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';

const CONTINUOUS_CURVE = Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null;
const DEFAULT_CARD_SIZE = Object.freeze({ width: 356, height: 220 });
const DEFAULT_HERO_SIZE = Object.freeze({ width: 356, height: 148 });

export const CLOCK_DURATIONS = Object.freeze({
  slow: 15600,
  mid: 10400,
  fast: 6800,
});

export function useAmbientClocks(shouldAnimate) {
  const [clocks] = useState(() => Object.fromEntries(
    Object.keys(CLOCK_DURATIONS).map(speed => [speed, new Animated.Value(0)]),
  ));

  useEffect(() => {
    if (!shouldAnimate) return undefined;

    let running = null;
    const update = (state) => {
      if (state !== 'active') {
        running?.forEach(animation => animation.stop());
        running = null;
        return;
      }
      if (running) return;

      const animations = new Map();
      running = animations;
      for (const [speed, duration] of Object.entries(CLOCK_DURATIONS)) {
        const value = clocks[speed];
        const timing = ms => Animated.timing(value, {
          toValue: 1,
          duration: ms,
          easing: Easing.linear,
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        });
        const repeat = () => {
          if (running !== animations) return;
          value.setValue(0);
          const loop = Animated.loop(timing(duration));
          animations.set(speed, loop);
          loop.start();
        };

        // Complete the interrupted pass at the original speed before looping again.
        value.stopAnimation(phase => {
          if (running !== animations) return;
          if (phase <= 0 || phase >= 1) {
            repeat();
            return;
          }
          const remainder = timing((1 - phase) * duration);
          animations.set(speed, remainder);
          remainder.start(({ finished }) => {
            if (finished) repeat();
          });
        });
      }
    };

    update(AppState.currentState);
    const subscription = AppState.addEventListener('change', update);
    return () => {
      subscription?.remove();
      update('background');
    };
  }, [clocks, shouldAnimate]);

  return clocks;
}

// Sample once when building the animation graph. The native driver only interpolates.
const CYCLE = Array.from({ length: 25 }, (_, i) => i / 24);
export function cycle(clock, sample) {
  return clock.interpolate({
    inputRange: CYCLE,
    outputRange: CYCLE.map(t => sample(t === 1 ? 0 : t * 2 * Math.PI)),
  });
}

const PACK_PARTICLES = Object.freeze({
  standard: {
    back: [
      { id: 'st-b1', left: '5%', top: 0.59, size: 4, speed: 'slow', opacity: 0.48 },
      { id: 'st-b2', left: '24%', top: 0.27, size: 11, kind: 'star', speed: 'mid', opacity: 0.52 },
      { id: 'st-b3', left: '46%', top: 0.06, size: 3.5, speed: 'fast', opacity: 0.52 },
      { id: 'st-b4', left: '73%', top: 0.91, size: 4.5, speed: 'slow', opacity: 0.46 },
      { id: 'st-b5', left: '95%', top: 0.52, size: 10, kind: 'star', speed: 'fast', opacity: 0.44 },
    ],
    front: [
      { id: 'st-f1', left: '48%', top: 0.62, size: 12, kind: 'star', speed: 'fast', opacity: 0.64 },
      { id: 'st-f2', left: '26%', top: 0.76, size: 4, speed: 'mid', opacity: 0.54 },
      { id: 'st-f3', left: '73%', top: 0.38, size: 4, speed: 'mid', opacity: 0.58 },
    ],
    heroBack: [
      { id: 'st-hb1', left: '6%', top: 0.82, size: 3.5, speed: 'slow', opacity: 0.45 },
      { id: 'st-hb2', left: '56%', top: 0.04, size: 10, kind: 'star', speed: 'mid', opacity: 0.42 },
      { id: 'st-hb3', left: '84%', top: 0.85, size: 4, speed: 'slow', opacity: 0.46 },
    ],
    heroFront: [
      { id: 'st-hf1', left: '32%', top: 0.18, size: 4.5, speed: 'mid', opacity: 0.55 },
      { id: 'st-hf2', left: '94%', top: 0.62, size: 11, kind: 'star', speed: 'fast', opacity: 0.58 },
    ],
  },
  craft: {
    back: [
      { id: 'cr-b1', left: '7%', top: 0.31, size: 8, kind: 'plus', speed: 'mid', opacity: 0.5 },
      { id: 'cr-b2', left: '32%', top: 0.12, size: 6, kind: 'ring', speed: 'fast', opacity: 0.35 },
      { id: 'cr-b3', left: '54%', top: 0.38, size: 3.5, speed: 'slow', opacity: 0.46 },
      { id: 'cr-b4', left: '74%', top: 0.72, size: 8, kind: 'plus', speed: 'mid', opacity: 0.48 },
      { id: 'cr-b5', left: '94%', top: 0.38, size: 6.5, kind: 'ring', speed: 'slow', opacity: 0.46 },
    ],
    front: [
      { id: 'cr-f1', left: '24%', top: 0.56, size: 9, kind: 'plus', speed: 'slow', opacity: 0.56 },
      { id: 'cr-f2', left: '49%', top: 0.68, size: 7, kind: 'ring', speed: 'fast', opacity: 0.54 },
      { id: 'cr-f3', left: '74%', top: 0.48, size: 4, speed: 'mid', opacity: 0.52 },
    ],
    heroBack: [
      { id: 'cr-hb1', left: '4%', top: 0.1, size: 8, kind: 'plus', speed: 'slow', opacity: 0.38 },
      { id: 'cr-hb2', left: '62%', top: 0.08, size: 6, kind: 'ring', speed: 'mid', opacity: 0.36 },
      { id: 'cr-hb3', left: '86%', top: 0.85, size: 3.5, speed: 'slow', opacity: 0.42 },
    ],
    heroFront: [
      { id: 'cr-hf1', left: '32%', top: 0.75, size: 4, speed: 'mid', opacity: 0.52 },
      { id: 'cr-hf2', left: '95%', top: 0.66, size: 8, kind: 'plus', speed: 'fast', opacity: 0.52 },
    ],
  },
  worlds: {
    back: [
      { id: 'wo-b1', left: '8%', size: 8, kind: 'petal', speed: 'slow', phase: 0.22, sway: 16, opacity: 0.52, spin: 240 },
      { id: 'wo-b2', left: '24%', top: 0.68, size: 4, speed: 'mid', opacity: 0.6 },
      { id: 'wo-b3', left: '40%', size: 8.5, kind: 'petal', speed: 'slow', phase: 0.56, sway: -18, opacity: 0.54, spin: -220 },
      { id: 'wo-b4', left: '60%', top: 0.16, size: 4, speed: 'fast', opacity: 0.56 },
      { id: 'wo-b5', left: '79%', size: 9.5, kind: 'petal', speed: 'slow', phase: 0.8, sway: 16, opacity: 0.54, spin: 260 },
    ],
    front: [
      { id: 'wo-f1', left: '24%', size: 9, kind: 'petal', speed: 'mid', phase: 0.44, sway: 10, opacity: 0.68, spin: 300 },
      { id: 'wo-f2', left: '49%', top: 0.52, size: 4, speed: 'fast', opacity: 0.7 },
      { id: 'wo-f3', left: '72%', size: 10, kind: 'petal', speed: 'mid', phase: 0.2, sway: -12, opacity: 0.74, spin: -280 },
    ],
    heroBack: [
      { id: 'wo-hb1', left: '16%', size: 8.5, kind: 'petal', speed: 'slow', phase: 0.26, sway: 10, opacity: 0.54, spin: 220 },
      { id: 'wo-hb2', left: '54%', top: 0.07, size: 4, speed: 'mid', opacity: 0.48 },
      { id: 'wo-hb3', left: '84%', size: 9, kind: 'petal', speed: 'slow', phase: 0.46, sway: 10, opacity: 0.52, spin: -220 },
    ],
    heroFront: [
      { id: 'wo-hf1', left: '92%', size: 9.5, kind: 'petal', speed: 'mid', phase: 0.58, sway: 12, opacity: 0.7, spin: 260 },
      { id: 'wo-hf2', left: '30%', top: 0.78, size: 4, speed: 'fast', opacity: 0.62 },
    ],
  },
  art: {
    back: [
      { id: 'ar-b1', left: '8%', top: 0.35, size: 7, kind: 'diamond', speed: 'slow', opacity: 0.5 },
      { id: 'ar-b2', left: '28%', top: 0.07, size: 4, speed: 'mid', opacity: 0.48, tone: 'secondary' },
      { id: 'ar-b3', left: '47%', top: 0.3, size: 8, kind: 'diamond', speed: 'mid', opacity: 0.46, tone: 'secondary' },
      { id: 'ar-b4', left: '68%', top: 0.85, size: 4.5, speed: 'fast', opacity: 0.5 },
      { id: 'ar-b5', left: '94%', top: 0.7, size: 7.5, kind: 'diamond', speed: 'slow', opacity: 0.48, tone: 'tertiary' },
    ],
    front: [
      { id: 'ar-f1', left: '24%', top: 0.63, size: 8.5, kind: 'diamond', speed: 'mid', opacity: 0.62 },
      { id: 'ar-f2', left: '49%', top: 0.48, size: 5, speed: 'fast', opacity: 0.58, tone: 'secondary' },
      { id: 'ar-f3', left: '73%', top: 0.58, size: 8, kind: 'diamond', speed: 'slow', opacity: 0.58, tone: 'tertiary' },
    ],
    heroBack: [
      { id: 'ar-hb1', left: '6%', top: 0.8, size: 7, kind: 'diamond', speed: 'slow', opacity: 0.48 },
      { id: 'ar-hb2', left: '58%', top: 0.08, size: 4, speed: 'mid', opacity: 0.46, tone: 'secondary' },
      { id: 'ar-hb3', left: '86%', top: 0.72, size: 7.5, kind: 'diamond', speed: 'slow', opacity: 0.46, tone: 'tertiary' },
    ],
    heroFront: [
      { id: 'ar-hf1', left: '31%', top: 0.3, size: 8, kind: 'diamond', speed: 'mid', opacity: 0.5 },
      { id: 'ar-hf2', left: '95%', top: 0.83, size: 4.5, speed: 'fast', opacity: 0.58, tone: 'secondary' },
    ],
  },
  winter: {
    heroBack: [
      { id: 'wi-hb1', left: '10%', size: 4, kind: 'dot', speed: 'slow', phase: 0.2, sway: 7, opacity: 0.52 },
      { id: 'wi-hb2', left: '26%', size: 3.5, kind: 'dot', speed: 'mid', phase: 0.62, sway: -6, opacity: 0.44 },
      { id: 'wi-hb3', left: '44%', size: 11, kind: 'crystal', speed: 'slow', phase: 0.36, sway: 8, opacity: 0.44, spin: 180 },
      { id: 'wi-hb4', left: '62%', size: 4.5, kind: 'dot', speed: 'mid', phase: 0.78, sway: -7, opacity: 0.5 },
      { id: 'wi-hb5', left: '78%', size: 3.5, kind: 'dot', speed: 'slow', phase: 0.48, sway: 6, opacity: 0.46 },
      { id: 'wi-hb6', left: '92%', size: 10, kind: 'crystal', speed: 'mid', phase: 0.28, sway: -6, opacity: 0.38, spin: -180 },
    ],
    heroFront: [
      { id: 'wi-hf1', left: '16%', size: 5.5, kind: 'dot', speed: 'mid', phase: 0.42, sway: 10, opacity: 0.8 },
      { id: 'wi-hf2', left: '38%', size: 5, kind: 'dot', speed: 'fast', phase: 0.72, sway: -9, opacity: 0.74 },
      { id: 'wi-hf3', left: '66%', size: 12.5, kind: 'crystal', speed: 'mid', phase: 0.22, sway: 11, opacity: 0.68, spin: 260 },
      { id: 'wi-hf4', left: '86%', size: 5, kind: 'dot', speed: 'fast', phase: 0.56, sway: -9, opacity: 0.76 },
    ],
  },
});

const PACK_HEADER_ICONS = Object.freeze({
  standard: Planet,
  craft: CompassTool,
  worlds: FlowerLotus,
  art: Palette,
  winter: Snowflake,
});

export function getPackHeaderIcon(packId) {
  return PACK_HEADER_ICONS[packId] || Sparkle;
}

export function getPackTheme(packId, isDark) {
  switch (packId) {
    // Pure neutral obsidian & satin silver — zero purple/blue neon tint.
    case 'standard':
      return isDark
        ? {
          fallback: '#18181B',
          gradient: ['#1D1D21', '#17171A', '#131316'],
          aurora: ['rgba(255, 255, 255, 0.08)', 'rgba(228, 228, 231, 0.03)', 'rgba(24, 24, 27, 0)', 'rgba(19, 19, 22, 0)'],
          border: 'rgba(255, 255, 255, 0.12)',
          divider: 'rgba(255, 255, 255, 0.08)',
          title: '#FAFAFA',
          subtitle: '#A1A1AA',
          badgeBg: 'rgba(255, 255, 255, 0.08)',
          badgeBorder: 'rgba(255, 255, 255, 0.14)',
          badgeText: '#E4E4E7',
          accent: '#E4E4E7',
          textOnAccent: '#18181B',
          label: '#FAFAFA',
          mutedLabel: '#A1A1AA',
          ringBorderBg: '#18181B',
          particlePrimary: '#E4E4E7',
          particleSecondary: '#A1A1AA',
          particleTertiary: '#FFFFFF',
          sceneryStroke: 'rgba(255, 255, 255, 0.1)',
          sceneryAccent: 'rgba(228, 228, 231, 0.24)',
        }
        : {
          fallback: '#F8F8FA',
          gradient: ['#FFFFFF', '#F7F7F9', '#F0F1F4'],
          aurora: ['rgba(255, 255, 255, 0.9)', 'rgba(228, 228, 231, 0.25)', 'rgba(244, 244, 245, 0)', 'rgba(240, 241, 244, 0)'],
          border: 'rgba(24, 24, 27, 0.1)',
          divider: 'rgba(24, 24, 27, 0.08)',
          title: '#18181B',
          subtitle: '#52525B',
          badgeBg: 'rgba(24, 24, 27, 0.05)',
          badgeBorder: 'rgba(24, 24, 27, 0.1)',
          badgeText: '#27272A',
          accent: '#18181B',
          textOnAccent: '#FFFFFF',
          label: '#18181B',
          mutedLabel: '#52525B',
          ringBorderBg: '#F4F4F6',
          particlePrimary: '#52525B',
          particleSecondary: '#71717A',
          particleTertiary: '#27272A',
          sceneryStroke: 'rgba(24, 24, 27, 0.09)',
          sceneryAccent: 'rgba(24, 24, 27, 0.18)',
        };

    // Tactile chalkboard pine-olive & warm brass (dark) / warm cream drafting paper (light).
    case 'craft':
      return isDark
        ? {
          fallback: '#14221B',
          gradient: ['#182B21', '#13211A', '#0D1712'],
          aurora: ['rgba(226, 207, 160, 0.14)', 'rgba(116, 178, 142, 0.1)', 'rgba(19, 33, 26, 0)', 'rgba(13, 23, 18, 0)'],
          border: 'rgba(182, 214, 192, 0.24)',
          divider: 'rgba(226, 207, 160, 0.13)',
          title: '#F5F2E8',
          subtitle: '#D6C69B',
          badgeBg: 'rgba(226, 207, 160, 0.12)',
          badgeBorder: 'rgba(226, 207, 160, 0.28)',
          badgeText: '#EBE0C0',
          accent: '#DFC992',
          textOnAccent: '#131D16',
          label: '#F5F2E8',
          mutedLabel: '#ABC7B5',
          ringBorderBg: '#13211A',
          particlePrimary: '#EBE0C0',
          particleSecondary: '#8AC5A2',
          particleTertiary: '#DFC992',
          sceneryStroke: 'rgba(235, 224, 192, 0.11)',
          sceneryAccent: 'rgba(223, 201, 146, 0.34)',
        }
        : {
          fallback: '#F8F3E8',
          gradient: ['#FCF8EE', '#F4ECDC', '#ECE2CE'],
          aurora: ['rgba(255, 255, 255, 0.85)', 'rgba(217, 198, 152, 0.2)', 'rgba(244, 236, 220, 0)', 'rgba(236, 226, 206, 0)'],
          border: 'rgba(120, 102, 68, 0.22)',
          divider: 'rgba(120, 102, 68, 0.12)',
          title: '#242117',
          subtitle: '#5C5440',
          badgeBg: 'rgba(255, 255, 255, 0.78)',
          badgeBorder: 'rgba(120, 102, 68, 0.22)',
          badgeText: '#4A4331',
          accent: '#3F6212',
          textOnAccent: '#FFFFFF',
          label: '#242117',
          mutedLabel: '#5E5849',
          ringBorderBg: '#F4ECDC',
          particlePrimary: '#6B5E3F',
          particleSecondary: '#4D7C0F',
          particleTertiary: '#856F44',
          sceneryStroke: 'rgba(107, 94, 63, 0.11)',
          sceneryAccent: 'rgba(77, 124, 15, 0.26)',
        };

    // Deep mulberry wine & soft sakura blossom dusk (distinct from olive craft & blue winter).
    case 'worlds':
      return isDark
        ? {
          fallback: '#21131B',
          gradient: ['#2A1621', '#20121A', '#180E15'],
          aurora: ['rgba(244, 154, 186, 0.2)', 'rgba(245, 208, 146, 0.1)', 'rgba(32, 18, 26, 0)', 'rgba(24, 14, 21, 0)'],
          border: 'rgba(244, 172, 198, 0.26)',
          divider: 'rgba(244, 172, 198, 0.13)',
          title: '#FDF2F7',
          subtitle: '#F5B4CA',
          badgeBg: 'rgba(244, 154, 186, 0.15)',
          badgeBorder: 'rgba(244, 172, 198, 0.3)',
          badgeText: '#FCE4EE',
          accent: '#F4A2BF',
          textOnAccent: '#2B0D1B',
          label: '#FDF2F7',
          mutedLabel: '#D2A8B9',
          ringBorderBg: '#20121A',
          particlePrimary: '#F7B4CC',
          particleSecondary: '#F5D092',
          particleTertiary: '#FDE4EE',
          sceneryStroke: 'rgba(247, 180, 204, 0.22)',
          sceneryAccent: 'rgba(245, 208, 146, 0.2)',
        }
        : {
          fallback: '#FCF2F6',
          gradient: ['#FEF5F8', '#FAECF1', '#F5E2EA'],
          aurora: ['rgba(249, 180, 204, 0.24)', 'rgba(245, 208, 146, 0.14)', 'rgba(250, 236, 241, 0)', 'rgba(245, 226, 234, 0)'],
          border: 'rgba(157, 23, 77, 0.18)',
          divider: 'rgba(157, 23, 77, 0.1)',
          title: '#3B1224',
          subtitle: '#9D174D',
          badgeBg: 'rgba(255, 255, 255, 0.86)',
          badgeBorder: 'rgba(190, 24, 93, 0.22)',
          badgeText: '#9D174D',
          accent: '#BE185D',
          textOnAccent: '#FFFFFF',
          label: '#3B1224',
          mutedLabel: '#7A455C',
          ringBorderBg: '#FAECF1',
          particlePrimary: '#EC4899',
          particleSecondary: '#D97706',
          particleTertiary: '#FB7185',
          sceneryStroke: 'rgba(157, 23, 77, 0.15)',
          sceneryAccent: 'rgba(217, 119, 6, 0.15)',
        };

    // Warm kiln espresso & sunbaked terracotta clay studio (zero purple).
    case 'art':
      return isDark
        ? {
          fallback: '#231610',
          gradient: ['#2B1B13', '#22150F', '#1A100B'],
          aurora: ['rgba(234, 126, 55, 0.2)', 'rgba(245, 176, 98, 0.1)', 'rgba(34, 21, 15, 0)', 'rgba(26, 16, 11, 0)'],
          border: 'rgba(234, 154, 98, 0.28)',
          divider: 'rgba(253, 186, 116, 0.14)',
          title: '#FDF6EE',
          subtitle: '#F2B880',
          badgeBg: 'rgba(234, 126, 55, 0.16)',
          badgeBorder: 'rgba(242, 184, 128, 0.3)',
          badgeText: '#FDE5C8',
          accent: '#F59E56',
          textOnAccent: '#2C1406',
          label: '#FDF6EE',
          mutedLabel: '#D8B49A',
          ringBorderBg: '#241610',
          particlePrimary: '#F5B57D',
          particleSecondary: '#E77C5B',
          particleTertiary: '#FDE0B6',
          sceneryStroke: 'rgba(245, 181, 125, 0.2)',
          sceneryAccent: 'rgba(231, 124, 91, 0.2)',
        }
        : {
          fallback: '#FDF4EA',
          gradient: ['#FFF7EE', '#FCEEE0', '#F7E3D0'],
          aurora: ['rgba(245, 158, 86, 0.18)', 'rgba(231, 124, 91, 0.1)', 'rgba(252, 238, 224, 0)', 'rgba(247, 227, 208, 0)'],
          border: 'rgba(180, 83, 32, 0.22)',
          divider: 'rgba(180, 83, 32, 0.12)',
          title: '#3B1E10',
          subtitle: '#B45320',
          badgeBg: 'rgba(255, 255, 255, 0.86)',
          badgeBorder: 'rgba(180, 83, 32, 0.24)',
          badgeText: '#9A3412',
          accent: '#C2410C',
          textOnAccent: '#FFFFFF',
          label: '#3B1E10',
          mutedLabel: '#784A32',
          ringBorderBg: '#FAF0E5',
          particlePrimary: '#D97736',
          particleSecondary: '#C2410C',
          particleTertiary: '#EAB308',
          sceneryStroke: 'rgba(180, 83, 32, 0.14)',
          sceneryAccent: 'rgba(217, 119, 54, 0.16)',
        };

    case 'winter':
    default:
      return isDark
        ? {
          fallback: '#071429',
          gradient: ['#061326', '#0D2546', '#12355F', '#0A1E3B'],
          aurora: ['rgba(56, 189, 248, 0.28)', 'rgba(167, 243, 208, 0.16)', 'rgba(129, 140, 248, 0.1)', 'rgba(6, 19, 38, 0)'],
          border: 'rgba(147, 197, 253, 0.34)',
          frostRim: 'rgba(224, 242, 254, 0.52)',
          divider: 'rgba(186, 230, 253, 0.18)',
          title: '#F0F9FF',
          subtitle: '#BAE6FD',
          badgeBg: 'rgba(125, 211, 252, 0.18)',
          badgeBorder: 'rgba(186, 230, 253, 0.36)',
          badgeText: '#E0F2FE',
          accent: '#7DD3FC',
          textOnAccent: '#082F49',
          label: '#F8FAFC',
          mutedLabel: '#BAE6FD',
          ringBorderBg: '#0E2647',
          snowDot: '#FFFFFF',
          snowCrystal: '#E0F2FE',
          particlePrimary: '#FFFFFF',
          particleSecondary: '#E0F2FE',
          particleTertiary: '#BAE6FD',
          star: '#E0F2FE',
          driftBackTop: '#93C5FD',
          driftBackOpacity: 0.15,
          driftFrontTop: '#E0F2FE',
          driftFrontBottom: '#BAE6FD',
          driftFrontOpacity: 0.24,
          driftEdge: 'rgba(240, 249, 255, 0.42)',
          pineBack: '#0F2E52',
          pineFront: '#1A4573',
          pineSnowTip: 'rgba(224, 242, 254, 0.32)',
          capTop: '#FFFFFF',
          capBottom: '#DCEEFF',
          capShade: 'rgba(96, 165, 250, 0.45)',
          capStroke: 'rgba(255, 255, 255, 0.85)',
          capIcicle: '#D8F1FF',
          capAccent: '#7DD3FC',
        }
        : {
          fallback: '#D7ECFF',
          gradient: ['#C8E6FF', '#DDF0FF', '#ECF7FF', '#F4FAFF'],
          aurora: ['rgba(255, 255, 255, 0.88)', 'rgba(186, 230, 253, 0.45)', 'rgba(125, 211, 252, 0.18)', 'rgba(244, 250, 255, 0)'],
          border: 'rgba(56, 189, 248, 0.42)',
          frostRim: 'rgba(255, 255, 255, 0.94)',
          divider: 'rgba(14, 165, 233, 0.18)',
          title: '#0C2D57',
          subtitle: '#1D5B99',
          badgeBg: 'rgba(255, 255, 255, 0.85)',
          badgeBorder: 'rgba(56, 189, 248, 0.38)',
          badgeText: '#0369A1',
          accent: '#0284C7',
          textOnAccent: '#FFFFFF',
          label: '#0C2D57',
          mutedLabel: '#2B5B8A',
          ringBorderBg: '#E2F2FF',
          snowDot: '#FFFFFF',
          snowCrystal: '#0284C7',
          particlePrimary: '#FFFFFF',
          particleSecondary: '#0284C7',
          particleTertiary: '#38BDF8',
          star: '#38BDF8',
          driftBackTop: '#93C5FD',
          driftBackOpacity: 0.34,
          driftFrontTop: '#FFFFFF',
          driftFrontBottom: '#E0F2FE',
          driftFrontOpacity: 0.9,
          driftEdge: 'rgba(255, 255, 255, 0.98)',
          pineBack: '#7EB8DC',
          pineFront: '#5399C6',
          pineSnowTip: 'rgba(255, 255, 255, 0.72)',
          capTop: '#FFFFFF',
          capBottom: '#E4F3FF',
          capShade: 'rgba(56, 189, 248, 0.35)',
          capStroke: 'rgba(14, 165, 233, 0.22)',
          capIcicle: '#BAE6FD',
          capAccent: '#0284C7',
        };
  }
}

const resolveParticleColor = (particle, palette) => {
  if (particle.tone === 'secondary') return palette.particleSecondary;
  if (particle.tone === 'tertiary') return palette.particleTertiary;
  if (particle.kind === 'crystal') return palette.snowCrystal;
  if (!particle.kind && particle.top != null) return palette.particleSecondary;
  return palette.particlePrimary;
};

const AmbientParticle = React.memo(function AmbientParticle({
  particle,
  clock,
  travelHeight,
  palette,
  isDark,
}) {
  const animatedStyle = useMemo(() => {
    const { kind, top, phase, sway, spin, opacity } = particle;
    if (top != null) {
      const pulse = t => Math.sin(t + top * 2 * Math.PI);
      const style = {
        top: top * travelHeight,
        opacity: cycle(clock, t => opacity * (0.62 + 0.38 * pulse(t))),
      };
      if (kind === 'diamond') {
        style.transform = [
          { translateY: cycle(clock, t => 5 * pulse(t)) },
          { rotate: cycle(clock, t => `${45 + 40 * pulse(t)}deg`) },
        ];
      } else if (kind) {
        style.transform = [{ scale: cycle(clock, t => 0.95 + 0.24 * pulse(t)) }];
      }
      return style;
    }

    // Reset both height and angle while invisible, never at a visible clock boundary.
    const wrap = 1 - phase;
    const inputRange = [0, wrap - 0.002, wrap + 0.002, 1];
    const fall = [phase, 1, 0, phase];
    const translateY = clock.interpolate({
      inputRange,
      outputRange: fall.map(progress => progress * (travelHeight + 24) - 12),
    });
    const translateX = cycle(clock, t => sway * Math.sin(t + phase * 2 * Math.PI));
    const transform = [{ translateX }, { translateY }];
    if (spin) {
      transform.push({
        rotate: clock.interpolate({
          inputRange,
          outputRange: fall.map(progress => `${progress * spin}deg`),
        }),
      });
    }

    return {
      transform,
      opacity: clock.interpolate({
        inputRange: [0, wrap - 0.12, wrap - 0.01, wrap + 0.01, wrap + 0.12, 1],
        outputRange: [opacity, opacity, 0, 0, opacity, opacity],
      }),
    };
  }, [clock, particle, travelHeight]);

  const color = resolveParticleColor(particle, palette);

  if (particle.kind === 'crystal') {
    return (
      <Animated.View pointerEvents="none" style={[styles.particleAnchor, { left: particle.left }, animatedStyle]}>
        <Snowflake size={particle.size} color={color} weight="bold" />
      </Animated.View>
    );
  }

  if (particle.kind === 'star') {
    return (
      <Animated.View pointerEvents="none" style={[styles.particleAnchor, { left: particle.left }, animatedStyle]}>
        <StarFour size={particle.size} color={color} weight="fill" />
      </Animated.View>
    );
  }

  if (particle.kind === 'plus') {
    const arm = particle.size;
    return (
      <Animated.View
        pointerEvents="none"
        style={[styles.particleAnchor, styles.plusBox, { left: particle.left, width: arm, height: arm }, animatedStyle]}
      >
        <View style={[styles.plusH, { width: arm, backgroundColor: color }]} />
        <View style={[styles.plusV, { height: arm, backgroundColor: color }]} />
      </Animated.View>
    );
  }

  if (particle.kind === 'ring') {
    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.particleAnchor,
          {
            left: particle.left,
            width: particle.size,
            height: particle.size,
            borderRadius: particle.size / 2,
            borderWidth: 1.2,
            borderColor: color,
          },
          animatedStyle,
        ]}
      />
    );
  }

  if (particle.kind === 'petal') {
    const w = particle.size;
    const h = Math.round(particle.size * 0.62 * 10) / 10;
    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.particleAnchor,
          {
            left: particle.left,
            width: w,
            height: h,
            borderTopLeftRadius: w,
            borderBottomRightRadius: w,
            borderTopRightRadius: 2,
            borderBottomLeftRadius: 2,
            backgroundColor: color,
          },
          animatedStyle,
        ]}
      />
    );
  }

  if (particle.kind === 'diamond') {
    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.particleAnchor,
          {
            left: particle.left,
            width: particle.size,
            height: particle.size,
            borderRadius: 1.5,
            backgroundColor: color,
          },
          animatedStyle,
        ]}
      />
    );
  }

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.particleAnchor,
        {
          left: particle.left,
          width: particle.size,
          height: particle.size,
          borderRadius: particle.size / 2,
          backgroundColor: color,
          borderWidth: isDark ? 0 : StyleSheet.hairlineWidth,
          borderColor: isDark ? 'transparent' : 'rgba(15, 23, 42, 0.14)',
        },
        animatedStyle,
      ]}
    />
  );
});

export const AmbientParticleLayer = React.memo(function AmbientParticleLayer({
  particles,
  clocks,
  travelHeight,
  palette,
  isDark,
  style,
  testID,
}) {
  const layer = useRef(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!layer.current || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(entries => {
      setVisible(entries[entries.length - 1].isIntersecting);
    }, { rootMargin: '96px 0px' });
    observer.observe(layer.current);
    return () => observer.disconnect();
  }, []);

  return (
    <View
      ref={layer}
      testID={testID}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.particleLayer, style]}
    >
      {visible && particles.map(particle => (
        <AmbientParticle
          key={particle.id}
          particle={particle}
          clock={clocks[particle.speed]}
          travelHeight={travelHeight}
          palette={palette}
          isDark={isDark}
        />
      ))}
    </View>
  );
});

const PackVectorScenery = React.memo(function PackVectorScenery({
  packId,
  width,
  height,
  palette,
  clocks,
  compact = false,
}) {
  const w = Math.max(180, width);
  const h = Math.max(compact ? 110 : 180, height);

  const motion = useMemo(() => {
    const { slow, mid } = clocks;
    if (packId === 'standard') {
      return {
        spinCW: { transform: [{ rotate: slow.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] },
        spinCCW: { transform: [{ rotate: mid.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-360deg'] }) }] },
      };
    }
    if (packId === 'craft') {
      return {
        compassSweep: {
          transform: [{ rotate: cycle(mid, t => `${32 * Math.sin(t) + 8 * Math.sin(2 * t)}deg`) }],
        },
      };
    }
    if (packId === 'worlds') {
      return {
        branchSway: {
          transform: [{ rotate: cycle(mid, t => `${3.8 * Math.sin(t) + 1.4 * Math.sin(2 * t + 0.5)}deg`) }],
        },
      };
    }
    if (packId === 'art') {
      return {
        prismShimmer: {
          transform: [{ rotate: cycle(mid, t => `${15 + 22 * Math.sin(t)}deg`) }],
        },
        facets: {
          opacity: cycle(mid, t => 0.78 + 0.22 * Math.cos(t)),
          transform: [
            { rotate: cycle(mid, t => `${15 - 22 * Math.sin(t)}deg`) },
            { scale: cycle(mid, t => 0.92 + 0.12 * Math.sin(t)) },
          ],
        },
      };
    }
    return null;
  }, [clocks, packId]);

  if (packId === 'standard') {
    const cy = 14;
    const outerR = compact ? 72 : 94;
    const innerR = compact ? 44 : 58;
    const outerBox = outerR * 2 + 16;
    const innerBox = innerR * 2 + 16;
    const oc = outerBox / 2;
    const ic = innerBox / 2;

    return (
      <>
        <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={styles.scenerySvg}>
          <Path
            d={`M -16 ${h - 10} Q ${w * 0.28} ${h - 54}, ${w * 0.62} ${h + 8}`}
            fill="none"
            stroke={palette.sceneryStroke}
            strokeWidth={1}
          />
        </Svg>

        <Animated.View
          testID="scenery-orbit-standard"
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            {
              right: 18 - oc,
              top: cy - oc,
              width: outerBox,
              height: outerBox,
            },
            motion.spinCW,
          ]}
        >
          <Svg width={outerBox} height={outerBox} viewBox={`0 0 ${outerBox} ${outerBox}`}>
            <Circle
              cx={oc}
              cy={oc}
              r={outerR}
              fill="none"
              stroke={palette.sceneryStroke}
              strokeWidth={0.95}
              strokeDasharray="4 6"
            />
            {[0, 90, 180, 270].map(angle => (
              <G key={angle} transform={`rotate(${angle + 36} ${oc} ${oc})`}>
                <Circle cx={oc} cy={oc + outerR} r={6.5} fill={palette.particlePrimary} opacity={0.12} />
                <Circle cx={oc} cy={oc + outerR} r={3} fill={palette.particlePrimary} opacity={0.75} />
                <Circle cx={oc + 9} cy={oc + outerR - 0.5} r={1.5} fill={palette.particlePrimary} opacity={0.46} />
                <Circle cx={oc + 15} cy={oc + outerR - 1.3} r={1} fill={palette.particlePrimary} opacity={0.26} />
              </G>
            ))}
          </Svg>
        </Animated.View>

        <Animated.View
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            {
              right: 18 - ic,
              top: cy - ic,
              width: innerBox,
              height: innerBox,
            },
            motion.spinCCW,
          ]}
        >
          <Svg width={innerBox} height={innerBox} viewBox={`0 0 ${innerBox} ${innerBox}`}>
            <Circle cx={ic} cy={ic} r={innerR} fill="none" stroke={palette.sceneryStroke} strokeWidth={1.15} />
            {[0, 120, 240].map(angle => (
              <Circle
                key={angle}
                transform={`rotate(${angle} ${ic} ${ic})`}
                cx={ic - innerR}
                cy={ic}
                r={2.8}
                fill={palette.particlePrimary}
                opacity={0.62}
              />
            ))}
          </Svg>
        </Animated.View>
      </>
    );
  }

  if (packId === 'craft') {
    const step = 28;
    const vLines = [];
    for (let x = step; x < w; x += step) vLines.push(x);
    const hLines = [];
    for (let y = step; y < h; y += step) hLines.push(y);
    const dialSize = compact ? 44 : Math.min(56, Math.max(28, w - 278));
    const dial = { right: compact ? 4 : 44, top: 31 - dialSize / 2, width: dialSize, height: dialSize };

    return (
      <>
        <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={styles.scenerySvg}>
          {vLines.map(x => (
            <Line key={`v-${x}`} x1={x} y1={0} x2={x} y2={h} stroke={palette.sceneryStroke} strokeWidth={0.75} />
          ))}
          {hLines.map(y => (
            <Line key={`h-${y}`} x1={0} y1={y} x2={w} y2={y} stroke={palette.sceneryStroke} strokeWidth={0.75} />
          ))}
          <Path d="M 12 22 L 12 12 L 22 12" fill="none" stroke={palette.sceneryAccent} strokeWidth={1.3} />
          <Path d={`M ${w - 22} ${h - 12} L ${w - 12} ${h - 12} L ${w - 12} ${h - 22}`} fill="none" stroke={palette.sceneryAccent} strokeWidth={1.3} />
        </Svg>

        <Svg width={dialSize} height={dialSize} viewBox="0 0 60 60" style={[styles.sceneryAnchor, dial]}>
          <Circle cx={30} cy={30} r={25} fill="none" stroke={palette.sceneryAccent} />
          <Circle cx={30} cy={30} r={18} fill="none" stroke={palette.sceneryStroke} strokeDasharray="2 3" />
          {Array.from({ length: 24 }, (_, i) => (
            <Path
              key={i}
              transform={`rotate(${15 * i} 30 30)`}
              d={i % 3 === 0 ? 'M30 5 V11' : 'M30 5 V8'}
              stroke={palette.sceneryAccent}
              strokeWidth={i % 3 === 0 ? 1.5 : 1}
            />
          ))}
        </Svg>
        <Animated.View
          testID="scenery-compass-craft"
          pointerEvents="none"
          style={[styles.sceneryAnchor, dial, motion.compassSweep]}
        >
          <Svg width={dialSize} height={dialSize} viewBox="0 0 60 60">
            <Path d="M30 7 L34 30 L30 28 L26 30 Z" fill={palette.particleTertiary} opacity={0.78} />
            <Path d="M30 53 L34 30 L30 32 L26 30 Z" fill={palette.particleSecondary} opacity={0.54} />
            <Circle cx={30} cy={30} r={2.5} fill={palette.particlePrimary} />
          </Svg>
        </Animated.View>
      </>
    );
  }

  if (packId === 'worlds') {
    const reach = compact ? 80 : Math.min(114, Math.max(80, w - 214));
    const branchHeight = reach * 60 / 114;

    return (
      <>
        <Svg width={w} height={32} viewBox="0 0 360 32" preserveAspectRatio="none" style={styles.bottomEdge}>
          <Path d="M0 16 Q108 -6 223 14 T360 6 V32 H0Z" fill={palette.sceneryAccent} opacity={0.4} />
          <Path d="M0 24 Q130 6 260 22 T360 18 V32 H0Z" fill={palette.sceneryStroke} opacity={0.45} />
        </Svg>
        <Animated.View
          testID="scenery-branch-worlds"
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            { right: -4, top: 0, width: reach, height: branchHeight, transformOrigin: 'right center' },
            motion.branchSway,
          ]}
        >
          <Svg width={reach} height={branchHeight} viewBox="0 0 114 60">
            <Path
              d="M114 30 C82 24 64 4 12 22 M67 17 Q52 32 25 43 M49 15 Q37 6 29 7"
              fill="none"
              stroke={palette.particlePrimary}
              opacity={0.42}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
            <Path
              d="M39 15 Q43 5 55 6 Q52 14 39 15 M44 34 Q54 34 58 44 Q46 43 44 34 M20 19 Q12 9 6 13 Q9 20 20 19"
              fill={palette.particleSecondary}
              opacity={0.58}
            />
            {[[12, 22, 1], [29, 8, 0.55], [25, 43, 0.86], [55, 26, 0.68]].map(([x, y, size]) => (
              <G key={x} transform={`translate(${x} ${y}) scale(${size})`}>
                {[0, 72, 144, 216, 288].map(angle => (
                  <Path
                    key={angle}
                    transform={`rotate(${angle})`}
                    d="M0 0 C-6 -4 -3 -10 0 -7 C3 -10 6 -4 0 0Z"
                    fill={angle < 144 ? palette.particleTertiary : palette.particlePrimary}
                    opacity={0.84}
                  />
                ))}
                <Circle r={1.8} fill={palette.particleSecondary} />
              </G>
            ))}
          </Svg>
        </Animated.View>
      </>
    );
  }

  if (packId === 'art') {
    const size = compact ? 48 : 58;
    const prism = { right: compact ? 4 : 48, top: 2, width: size, height: size };

    return (
      <>
        <Svg width={w} height={48} viewBox={`0 0 ${w} 48`} style={styles.bottomEdge}>
          <Path d="M0 4 L54 48 H0Z" fill={palette.particleSecondary} opacity={0.12} />
          <Path d="M0 4 L84 34 L54 48Z" fill={palette.particlePrimary} opacity={0.1} />
          <Path d={`M${w - 88} 48 L${w - 30} 8 L${w} 38 V48Z`} fill={palette.particleTertiary} opacity={0.14} />
        </Svg>
        <Animated.View
          testID="scenery-prism-art"
          pointerEvents="none"
          style={[styles.sceneryAnchor, prism, motion.prismShimmer]}
        >
          <Svg width={size} height={size} viewBox="0 0 64 64">
            {[0, 60, 120, 180, 240, 300].map(angle => (
              <G key={angle} transform={`rotate(${angle} 32 32)`}>
                <Path d="M32 32 L20 13 L32 2Z" fill={palette.particleSecondary} opacity={0.48} />
                <Path d="M32 32 V2 L44 13Z" fill={palette.particlePrimary} opacity={0.36} />
              </G>
            ))}
          </Svg>
        </Animated.View>
        <Animated.View pointerEvents="none" style={[styles.sceneryAnchor, prism, motion.facets]}>
          <Svg width={size} height={size} viewBox="0 0 64 64">
            <Path
              d="M32 4 L56 18 V46 L32 60 L8 46 V18Z M32 10 L51 43 H13Z"
              fill="none"
              stroke={palette.particleTertiary}
              opacity={0.82}
              strokeLinejoin="round"
            />
            <Path d="M32 18 L44 25 V39 L32 46 L20 39 V25Z" fill={palette.particleTertiary} opacity={0.32} />
          </Svg>
        </Animated.View>
      </>
    );
  }

  return null;
});

export const HeroPackBackdrop = React.memo(function HeroPackBackdrop({
  packId,
  width,
  height,
  isDark,
  palette,
  clocks,
}) {
  const recipe = PACK_PARTICLES[packId] || PACK_PARTICLES.standard;
  const winterSpinStyle = useMemo(() => {
    if (!clocks || packId !== 'winter') return null;
    return {
      transform: [{
        rotate: clocks.slow.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
      }],
    };
  }, [clocks, packId]);

  return (
    <>
      <View
        testID={`hero-pack-backdrop-${packId}`}
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.backdropClip}
      >
        <LinearGradient
          pointerEvents="none"
          colors={palette.aurora}
          locations={[0, 0.3, 0.62, 1]}
          start={{ x: 0.12, y: 0 }}
          end={{ x: 0.42, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {packId === 'winter' ? (
          <Animated.View style={[styles.heroWatermark, { opacity: isDark ? 0.14 : 0.16 }, winterSpinStyle]}>
            <Snowflake size={64} color={palette.snowCrystal} weight="thin" />
          </Animated.View>
        ) : (
          <PackVectorScenery packId={packId} width={width} height={height} palette={palette} clocks={clocks} compact />
        )}
      </View>

      <AmbientParticleLayer
        testID="hero-particles-back"
        particles={recipe.heroBack}
        clocks={clocks}
        travelHeight={height}
        palette={palette}
        isDark={isDark}
        style={styles.layerBack}
      />
    </>
  );
});

export const HeroPackForeground = React.memo(function HeroPackForeground({
  packId,
  height,
  isDark,
  palette,
  clocks,
}) {
  const recipe = PACK_PARTICLES[packId] || PACK_PARTICLES.standard;

  return (
    <AmbientParticleLayer
      testID="hero-particles-front"
      particles={recipe.heroFront}
      clocks={clocks}
      travelHeight={height}
      palette={palette}
      isDark={isDark}
      style={styles.layerFront}
    />
  );
});

export default function PackShowcaseCard({
  packId,
  title,
  count,
  isDark,
  palette,
  clocks,
  children,
}) {
  const [cardSize, setCardSize] = useState(DEFAULT_CARD_SIZE);
  const HeaderIcon = getPackHeaderIcon(packId);
  const recipe = PACK_PARTICLES[packId] || PACK_PARTICLES.standard;

  const handleLayout = useCallback((event) => {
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
        testID={`app-icon-pack-card-${packId}`}
        onLayout={handleLayout}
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
            locations={[0, 0.25, 0.55, 0.85]}
            start={{ x: 0.12, y: 0 }}
            end={{ x: 0.42, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <PackVectorScenery
            packId={packId}
            width={cardSize.width}
            height={cardSize.height}
            palette={palette}
            clocks={clocks}
          />
        </View>

        <AmbientParticleLayer
          testID={`pack-particles-back-${packId}`}
          particles={recipe.back}
          clocks={clocks}
          travelHeight={cardSize.height}
          palette={palette}
          isDark={isDark}
          style={styles.layerBack}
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
                <HeaderIcon size={16} color={palette.badgeText} weight="bold" />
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
                styles.countPill,
                {
                  backgroundColor: palette.badgeBg,
                  borderColor: palette.badgeBorder,
                },
              ]}
            >
              <Text style={[styles.countText, { color: palette.badgeText }]}>
                {count}
              </Text>
            </View>
          </View>

          <View style={[styles.divider, { backgroundColor: palette.divider }]} />

          {children}
        </View>

        <AmbientParticleLayer
          testID={`pack-particles-front-${packId}`}
          particles={recipe.front}
          clocks={clocks}
          travelHeight={cardSize.height}
          palette={palette}
          isDark={isDark}
          style={styles.layerFront}
        />
      </View>
    </View>
  );
}

export { DEFAULT_HERO_SIZE };

const styles = StyleSheet.create({
  section: {
    marginBottom: Platform.OS === 'android' ? 16 : 22,
  },
  card: {
    position: 'relative',
    borderRadius: RADIUS.surface,
    ...CONTINUOUS_CURVE,
    borderWidth: 1,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.sm,
    overflow: 'hidden',
  },
  backdropClip: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  scenerySvg: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  bottomEdge: {
    position: 'absolute',
    bottom: 0,
    left: 0,
  },
  sceneryAnchor: {
    position: 'absolute',
  },
  heroWatermark: {
    position: 'absolute',
    top: -12,
    right: -10,
  },
  particleLayer: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  layerBack: {
    zIndex: 0,
  },
  layerFront: {
    zIndex: 3,
  },
  particleAnchor: {
    position: 'absolute',
    top: 0,
  },
  plusBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusH: {
    position: 'absolute',
    height: 1.4,
    borderRadius: 1,
  },
  plusV: {
    position: 'absolute',
    width: 1.4,
    borderRadius: 1,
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
    width: 30,
    height: 30,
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
  countPill: {
    minWidth: 26,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: {
    fontSize: 12,
    fontWeight: '700',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: SPACE.lg,
    marginBottom: SPACE.xs,
  },
});
