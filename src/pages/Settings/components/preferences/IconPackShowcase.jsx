import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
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
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';

const CONTINUOUS_CURVE = Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null;
const DEFAULT_CARD_SIZE = Object.freeze({ width: 356, height: 220 });
const DEFAULT_HERO_SIZE = Object.freeze({ width: 356, height: 148 });

export const CLOCK_DURATIONS = Object.freeze({
  slow: 9200,
  mid: 6600,
  fast: 4800,
});

// Single shared 3-speed native-driver animation clock for the entire screen (Hero + all 5 packs).
export function useAmbientClocks(shouldAnimate) {
  const clocksRef = useRef(null);
  if (!clocksRef.current) {
    clocksRef.current = {
      slow: new Animated.Value(0),
      mid: new Animated.Value(0),
      fast: new Animated.Value(0),
    };
  }
  const clocks = clocksRef.current;

  useEffect(() => {
    if (!shouldAnimate) {
      return undefined;
    }

    const useNativeDriver = Platform.OS !== 'web';
    const loops = Object.entries(CLOCK_DURATIONS).map(([speed, duration]) => {
      const value = clocks[speed];
      value.setValue(0);
      const loop = Animated.loop(
        Animated.timing(value, {
          toValue: 1,
          duration,
          easing: Easing.linear,
          useNativeDriver,
        }),
      );
      loop.start();
      return loop;
    });

    return () => {
      for (const loop of loops) loop.stop();
    };
  }, [clocks, shouldAnimate]);

  return clocks;
}

const PACK_PARTICLES = Object.freeze({
  standard: {
    back: [
      { id: 'st-b1', left: '9%', size: 4, kind: 'dot', speed: 'slow', phase: 0.2, sway: 7, opacity: 0.48, direction: 'up' },
      { id: 'st-b2', left: '26%', size: 11, kind: 'star', speed: 'slow', phase: 0.62, sway: -6, opacity: 0.36, spin: 180, direction: 'up' },
      { id: 'st-b3', left: '48%', size: 3.5, kind: 'dot', speed: 'mid', phase: 0.38, sway: 8, opacity: 0.44, direction: 'up' },
      { id: 'st-b4', left: '70%', size: 4.5, kind: 'dot', speed: 'slow', phase: 0.78, sway: -7, opacity: 0.46, direction: 'up' },
      { id: 'st-b5', left: '88%', size: 10, kind: 'star', speed: 'mid', phase: 0.45, sway: 6, opacity: 0.34, spin: -180, direction: 'up' },
    ],
    front: [
      { id: 'st-f1', left: '16%', size: 12, kind: 'star', speed: 'mid', phase: 0.31, sway: 9, opacity: 0.64, spin: 180, direction: 'up' },
      { id: 'st-f2', left: '58%', size: 5, kind: 'dot', speed: 'fast', phase: 0.72, sway: -9, opacity: 0.62, direction: 'up' },
      { id: 'st-f3', left: '82%', size: 4.5, kind: 'dot', speed: 'mid', phase: 0.24, sway: 8, opacity: 0.58, direction: 'up' },
    ],
    heroBack: [
      { id: 'st-hb1', left: '18%', size: 3.5, kind: 'dot', speed: 'slow', phase: 0.28, sway: 6, opacity: 0.45, direction: 'up' },
      { id: 'st-hb2', left: '56%', size: 10, kind: 'star', speed: 'mid', phase: 0.66, sway: -5, opacity: 0.42, spin: 180, direction: 'up' },
      { id: 'st-hb3', left: '84%', size: 4, kind: 'dot', speed: 'slow', phase: 0.42, sway: 6, opacity: 0.46, direction: 'up' },
    ],
    heroFront: [
      { id: 'st-hf1', left: '36%', size: 4.5, kind: 'dot', speed: 'mid', phase: 0.52, sway: 7, opacity: 0.55, direction: 'up' },
      { id: 'st-hf2', left: '76%', size: 11, kind: 'star', speed: 'fast', phase: 0.22, sway: -6, opacity: 0.58, spin: -180, direction: 'up' },
    ],
  },
  craft: {
    back: [
      { id: 'cr-b1', left: '11%', size: 8, kind: 'plus', speed: 'slow', phase: 0.24, sway: 6, opacity: 0.42, spin: 90, direction: 'up' },
      { id: 'cr-b2', left: '32%', size: 6, kind: 'ring', speed: 'mid', phase: 0.68, sway: -6, opacity: 0.4, direction: 'up' },
      { id: 'cr-b3', left: '54%', size: 3.5, kind: 'dot', speed: 'slow', phase: 0.4, sway: 7, opacity: 0.46, direction: 'up' },
      { id: 'cr-b4', left: '74%', size: 8, kind: 'plus', speed: 'mid', phase: 0.8, sway: -7, opacity: 0.38, spin: -90, direction: 'up' },
      { id: 'cr-b5', left: '90%', size: 6.5, kind: 'ring', speed: 'slow', phase: 0.32, sway: 5, opacity: 0.36, direction: 'up' },
    ],
    front: [
      { id: 'cr-f1', left: '20%', size: 9, kind: 'plus', speed: 'mid', phase: 0.52, sway: 8, opacity: 0.58, spin: 90, direction: 'up' },
      { id: 'cr-f2', left: '63%', size: 7, kind: 'ring', speed: 'fast', phase: 0.22, sway: -8, opacity: 0.54, direction: 'up' },
      { id: 'cr-f3', left: '84%', size: 4.5, kind: 'dot', speed: 'mid', phase: 0.74, sway: 7, opacity: 0.62, direction: 'up' },
    ],
    heroBack: [
      { id: 'cr-hb1', left: '22%', size: 8, kind: 'plus', speed: 'slow', phase: 0.3, sway: 5, opacity: 0.38, spin: 90, direction: 'up' },
      { id: 'cr-hb2', left: '62%', size: 6, kind: 'ring', speed: 'mid', phase: 0.7, sway: -5, opacity: 0.36, direction: 'up' },
      { id: 'cr-hb3', left: '86%', size: 3.5, kind: 'dot', speed: 'slow', phase: 0.48, sway: 5, opacity: 0.42, direction: 'up' },
    ],
    heroFront: [
      { id: 'cr-hf1', left: '42%', size: 4, kind: 'dot', speed: 'mid', phase: 0.6, sway: 6, opacity: 0.52, direction: 'up' },
      { id: 'cr-hf2', left: '78%', size: 8, kind: 'plus', speed: 'fast', phase: 0.25, sway: -6, opacity: 0.52, spin: -90, direction: 'up' },
    ],
  },
  worlds: {
    back: [
      { id: 'wo-b1', left: '8%', size: 9, kind: 'petal', speed: 'slow', phase: 0.22, sway: 12, opacity: 0.58, spin: 240 },
      { id: 'wo-b2', left: '24%', size: 4, kind: 'dot', speed: 'mid', phase: 0.64, sway: -9, opacity: 0.52, direction: 'up' },
      { id: 'wo-b3', left: '42%', size: 8.5, kind: 'petal', speed: 'slow', phase: 0.36, sway: 13, opacity: 0.54, spin: -220 },
      { id: 'wo-b4', left: '60%', size: 4.5, kind: 'dot', speed: 'mid', phase: 0.78, sway: -10, opacity: 0.5, direction: 'up' },
      { id: 'wo-b5', left: '76%', size: 9.5, kind: 'petal', speed: 'slow', phase: 0.5, sway: 11, opacity: 0.56, spin: 260 },
      { id: 'wo-b6', left: '91%', size: 3.5, kind: 'dot', speed: 'mid', phase: 0.28, sway: -8, opacity: 0.48, direction: 'up' },
    ],
    front: [
      { id: 'wo-f1', left: '15%', size: 10.5, kind: 'petal', speed: 'mid', phase: 0.44, sway: 15, opacity: 0.8, spin: 300 },
      { id: 'wo-f2', left: '49%', size: 5, kind: 'dot', speed: 'fast', phase: 0.2, sway: -11, opacity: 0.72, direction: 'up' },
      { id: 'wo-f3', left: '69%', size: 10, kind: 'petal', speed: 'mid', phase: 0.72, sway: 14, opacity: 0.76, spin: -280 },
      { id: 'wo-f4', left: '86%', size: 9.5, kind: 'petal', speed: 'fast', phase: 0.32, sway: -12, opacity: 0.72, spin: 260 },
    ],
    heroBack: [
      { id: 'wo-hb1', left: '16%', size: 8.5, kind: 'petal', speed: 'slow', phase: 0.26, sway: 10, opacity: 0.54, spin: 220 },
      { id: 'wo-hb2', left: '54%', size: 4, kind: 'dot', speed: 'mid', phase: 0.68, sway: -8, opacity: 0.48, direction: 'up' },
      { id: 'wo-hb3', left: '84%', size: 9, kind: 'petal', speed: 'slow', phase: 0.46, sway: 10, opacity: 0.52, spin: -220 },
    ],
    heroFront: [
      { id: 'wo-hf1', left: '34%', size: 9.5, kind: 'petal', speed: 'mid', phase: 0.58, sway: 12, opacity: 0.7, spin: 260 },
      { id: 'wo-hf2', left: '74%', size: 4.5, kind: 'dot', speed: 'fast', phase: 0.22, sway: -8, opacity: 0.62, direction: 'up' },
    ],
  },
  art: {
    back: [
      { id: 'ar-b1', left: '10%', size: 7, kind: 'diamond', speed: 'slow', phase: 0.2, sway: 9, opacity: 0.5, spin: 180, tone: 'primary' },
      { id: 'ar-b2', left: '28%', size: 4, kind: 'dot', speed: 'mid', phase: 0.58, sway: -8, opacity: 0.48, direction: 'up', tone: 'secondary' },
      { id: 'ar-b3', left: '47%', size: 8, kind: 'diamond', speed: 'slow', phase: 0.76, sway: 10, opacity: 0.46, spin: -180, tone: 'secondary' },
      { id: 'ar-b4', left: '68%', size: 4.5, kind: 'dot', speed: 'mid', phase: 0.34, sway: -7, opacity: 0.5, direction: 'up', tone: 'primary' },
      { id: 'ar-b5', left: '87%', size: 7.5, kind: 'diamond', speed: 'slow', phase: 0.5, sway: 8, opacity: 0.48, spin: 180, tone: 'tertiary' },
    ],
    front: [
      { id: 'ar-f1', left: '19%', size: 8.5, kind: 'diamond', speed: 'mid', phase: 0.42, sway: 12, opacity: 0.72, spin: 240, tone: 'primary' },
      { id: 'ar-f2', left: '56%', size: 5, kind: 'dot', speed: 'fast', phase: 0.24, sway: -10, opacity: 0.66, direction: 'up', tone: 'secondary' },
      { id: 'ar-f3', left: '80%', size: 8, kind: 'diamond', speed: 'mid', phase: 0.68, sway: 11, opacity: 0.68, spin: -240, tone: 'tertiary' },
    ],
    heroBack: [
      { id: 'ar-hb1', left: '20%', size: 7, kind: 'diamond', speed: 'slow', phase: 0.28, sway: 8, opacity: 0.48, spin: 180, tone: 'primary' },
      { id: 'ar-hb2', left: '58%', size: 4, kind: 'dot', speed: 'mid', phase: 0.66, sway: -7, opacity: 0.46, direction: 'up', tone: 'secondary' },
      { id: 'ar-hb3', left: '84%', size: 7.5, kind: 'diamond', speed: 'slow', phase: 0.44, sway: 8, opacity: 0.46, spin: -180, tone: 'tertiary' },
    ],
    heroFront: [
      { id: 'ar-hf1', left: '38%', size: 8, kind: 'diamond', speed: 'mid', phase: 0.54, sway: 10, opacity: 0.64, spin: 220, tone: 'primary' },
      { id: 'ar-hf2', left: '76%', size: 4.5, kind: 'dot', speed: 'fast', phase: 0.2, sway: -7, opacity: 0.58, direction: 'up', tone: 'secondary' },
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
  if (particle.kind === 'crystal') return palette.snowCrystal || palette.particleSecondary;
  if (particle.kind === 'petal') return palette.particlePrimary;
  return particle.direction === 'up' && particle.kind === 'dot'
    ? palette.particleSecondary
    : palette.particlePrimary;
};

const AmbientParticle = React.memo(function AmbientParticle({
  particle,
  clock,
  travelHeight,
  palette,
  isDark,
}) {
  const animatedStyle = useMemo(() => {
    const upward = particle.direction === 'up';
    const topY = -18;
    const bottomY = travelHeight + 18;
    const fromY = upward ? bottomY : topY;
    const toY = upward ? topY : bottomY;
    const startY = fromY + particle.phase * (toY - fromY);
    const wrap = 1 - particle.phase;

    const translateY = clock.interpolate({
      inputRange: [0, wrap - 0.002, wrap + 0.002, 1],
      outputRange: [startY, toY, fromY, startY],
    });
    const translateX = clock.interpolate({
      inputRange: [0, 0.25, 0.5, 0.75, 1],
      outputRange: [0, particle.sway, 0, -particle.sway, 0],
    });
    const opacity = clock.interpolate({
      inputRange: [0, wrap - 0.12, wrap - 0.01, wrap + 0.01, wrap + 0.12, 1],
      outputRange: [particle.opacity, particle.opacity, 0, 0, particle.opacity, particle.opacity],
    });

    const transform = [{ translateX }, { translateY }];
    if (particle.spin) {
      transform.push({
        rotate: clock.interpolate({
          inputRange: [0, 1],
          outputRange: ['0deg', `${particle.spin}deg`],
        }),
      });
    } else if (particle.kind === 'diamond') {
      transform.push({ rotate: '45deg' });
    }

    return { opacity, transform };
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
  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.particleLayer, style]}
    >
      {particles.map(particle => (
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
    if (!clocks) return null;
    const slow = clocks.slow;
    const mid = clocks.mid;
    return {
      spinCW: {
        transform: [{
          rotate: slow.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
        }],
      },
      spinCCW: {
        transform: [{
          rotate: slow.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] }),
        }],
      },
      compassSweep: {
        transform: [{
          rotate: slow.interpolate({
            inputRange: [0, 0.25, 0.5, 0.75, 1],
            outputRange: ['-14deg', '16deg', '-6deg', '10deg', '-14deg'],
          }),
        }],
      },
      branchSway: {
        transform: [
          {
            rotate: mid.interpolate({
              inputRange: [0, 0.24, 0.52, 0.78, 1],
              outputRange: ['0deg', '-6deg', '2deg', '-3.8deg', '0deg'],
            }),
          },
          {
            translateY: mid.interpolate({
              inputRange: [0, 0.24, 0.52, 0.78, 1],
              outputRange: [0, 2.4, -1, 1.4, 0],
            }),
          },
        ],
      },
      mistDrift: {
        transform: [{
          translateX: slow.interpolate({
            inputRange: [0, 0.5, 1],
            outputRange: [-6, 6, -6],
          }),
        }],
      },
      prismShimmer: {
        opacity: slow.interpolate({
          inputRange: [0, 0.5, 1],
          outputRange: [0.76, 1, 0.76],
        }),
        transform: [
          {
            rotate: slow.interpolate({
              inputRange: [0, 0.5, 1],
              outputRange: ['-3.2deg', '3.2deg', '-3.2deg'],
            }),
          },
          {
            scale: slow.interpolate({
              inputRange: [0, 0.5, 1],
              outputRange: [0.97, 1.04, 0.97],
            }),
          },
        ],
      },
      shardPulse: {
        opacity: mid.interpolate({
          inputRange: [0, 0.5, 1],
          outputRange: [0.72, 1, 0.72],
        }),
        transform: [{
          translateY: mid.interpolate({
            inputRange: [0, 0.5, 1],
            outputRange: [2, -2, 2],
          }),
        }],
      },
    };
  }, [clocks]);

  if (packId === 'standard') {
    const cx = w - 18;
    const cy = 14;
    const outerR = compact ? 84 : 112;
    const innerR = compact ? 58 : 78;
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

        {/* Slowly rotating outer dashed orbit + orbiting satellite */}
        <Animated.View
          testID="scenery-orbit-standard"
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            {
              left: cx - oc,
              top: cy - oc,
              width: outerBox,
              height: outerBox,
            },
            motion?.spinCW,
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
            <Circle cx={oc - outerR * 0.78} cy={oc + outerR * 0.62} r={3.2} fill={palette.sceneryAccent} />
            <Circle cx={oc + outerR * 0.62} cy={oc - outerR * 0.78} r={2} fill={palette.particlePrimary} opacity={0.65} />
          </Svg>
        </Animated.View>

        {/* Counter-rotating inner orbital ring + small moon */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            {
              left: cx - ic,
              top: cy - ic,
              width: innerBox,
              height: innerBox,
            },
            motion?.spinCCW,
          ]}
        >
          <Svg width={innerBox} height={innerBox} viewBox={`0 0 ${innerBox} ${innerBox}`}>
            <Circle cx={ic} cy={ic} r={innerR} fill="none" stroke={palette.sceneryStroke} strokeWidth={1.15} />
            <Circle cx={ic - innerR} cy={ic} r={2.6} fill={palette.particlePrimary} opacity={0.72} />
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
    const dialR = compact ? 48 : 68;
    const dialBox = dialR * 2 + 16;
    const dc = dialBox / 2;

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

        {/* Gently sweeping drafting compass & graduated protractor dial */}
        <Animated.View
          testID="scenery-compass-craft"
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            {
              left: w - 22 - dc,
              top: h - 14 - dc,
              width: dialBox,
              height: dialBox,
            },
            motion?.compassSweep,
          ]}
        >
          <Svg width={dialBox} height={dialBox} viewBox={`0 0 ${dialBox} ${dialBox}`}>
            <Circle
              cx={dc}
              cy={dc}
              r={dialR}
              fill="none"
              stroke={palette.sceneryAccent}
              strokeWidth={1.1}
              strokeDasharray="5 5"
            />
            <Circle
              cx={dc}
              cy={dc}
              r={dialR * 0.62}
              fill="none"
              stroke={palette.sceneryStroke}
              strokeWidth={0.85}
            />
            <Line x1={dc - dialR - 4} y1={dc} x2={dc - dialR + 7} y2={dc} stroke={palette.sceneryAccent} strokeWidth={1.2} />
            <Line x1={dc} y1={dc - dialR - 4} x2={dc} y2={dc - dialR + 7} stroke={palette.sceneryAccent} strokeWidth={1.2} />
            <Line
              x1={dc}
              y1={dc}
              x2={dc - dialR * 0.72}
              y2={dc - dialR * 0.52}
              stroke={palette.sceneryAccent}
              strokeWidth={1.15}
              strokeLinecap="round"
            />
            <Circle cx={dc - dialR * 0.72} cy={dc - dialR * 0.52} r={2.6} fill={palette.particlePrimary} opacity={0.75} />
          </Svg>
        </Animated.View>
      </>
    );
  }

  if (packId === 'worlds') {
    // Center a square box right on the right-edge stem root (w + 4, 24) so rotation pivots cleanly at the root.
    const branchBox = compact ? 196 : 236;
    const bc = branchBox / 2;
    const reach = compact ? 78 : 96;

    return (
      <>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            { left: -8, top: 0, width: w + 16, height: h },
            motion?.mistDrift,
          ]}
        >
          <Svg width={w + 16} height={h} viewBox={`0 0 ${w + 16} ${h}`}>
            <Path
              d={`M 0 ${h - 16} Q ${(w + 16) * 0.3} ${h - 38}, ${(w + 16) * 0.62} ${h - 18} T ${w + 16} ${h - 26} L ${w + 16} ${h} L 0 ${h} Z`}
              fill={palette.sceneryAccent}
              opacity={0.4}
            />
            <Path
              d={`M 0 ${h - 8} Q ${(w + 16) * 0.36} ${h - 26}, ${(w + 16) * 0.72} ${h - 10} T ${w + 16} ${h - 14} L ${w + 16} ${h} L 0 ${h} Z`}
              fill={palette.sceneryStroke}
              opacity={0.45}
            />
          </Svg>
        </Animated.View>

        {/* Delicate sakura bough rooted to the upper-right edge, gently swaying in the breeze */}
        <Animated.View
          testID="scenery-branch-worlds"
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            {
              left: w + 4 - bc,
              top: 24 - bc,
              width: branchBox,
              height: branchBox,
            },
            motion?.branchSway,
          ]}
        >
          <Svg width={branchBox} height={branchBox} viewBox={`0 0 ${branchBox} ${branchBox}`}>
            <Path
              d={`M ${bc} ${bc} Q ${bc - reach * 0.45} ${bc + 8}, ${bc - reach} ${bc - 12} M ${bc - reach * 0.38} ${bc + 3} Q ${bc - reach * 0.58} ${bc + 20}, ${bc - reach * 0.8} ${bc + 24} M ${bc - reach * 0.28} ${bc} Q ${bc - reach * 0.44} ${bc - 14}, ${bc - reach * 0.6} ${bc - 16}`}
              fill="none"
              stroke={palette.sceneryStroke}
              strokeWidth={1.6}
              strokeLinecap="round"
            />
            {/* Small botanical leaves */}
            <Path
              d={`M ${bc - reach * 0.5} ${bc - 1} Q ${bc - reach * 0.56} ${bc - 10}, ${bc - reach * 0.44} ${bc - 9} Q ${bc - reach * 0.42} ${bc - 2}, ${bc - reach * 0.5} ${bc - 1} Z`}
              fill={palette.particleSecondary}
              opacity={0.45}
            />
            <Path
              d={`M ${bc - reach * 0.62} ${bc + 14} Q ${bc - reach * 0.56} ${bc + 24}, ${bc - reach * 0.68} ${bc + 22} Q ${bc - reach * 0.7} ${bc + 15}, ${bc - reach * 0.62} ${bc + 14} Z`}
              fill={palette.particleSecondary}
              opacity={0.42}
            />
            {/* Sakura blossom clusters along the bough */}
            <Circle cx={bc - reach} cy={bc - 12} r={4.2} fill={palette.particlePrimary} opacity={0.58} />
            <Circle cx={bc - reach - 4} cy={bc - 9} r={2.6} fill={palette.particleTertiary} opacity={0.55} />
            <Circle cx={bc - reach + 3} cy={bc - 15} r={2.4} fill={palette.particleTertiary} opacity={0.52} />
            <Circle cx={bc - reach * 0.8} cy={bc + 24} r={3.6} fill={palette.particlePrimary} opacity={0.52} />
            <Circle cx={bc - reach * 0.8 + 3.5} cy={bc + 21} r={2.2} fill={palette.particleTertiary} opacity={0.48} />
            <Circle cx={bc - reach * 0.6} cy={bc - 16} r={3.1} fill={palette.particlePrimary} opacity={0.48} />
            <Circle cx={bc - reach * 0.34} cy={bc + 6} r={2.5} fill={palette.particlePrimary} opacity={0.42} />
          </Svg>
        </Animated.View>
      </>
    );
  }

  if (packId === 'art') {
    const prismW = compact ? 104 : 124;
    const prismH = compact ? 82 : 96;

    return (
      <>
        {/* Shimmering origami / stained-glass light prism in the upper-right corner */}
        <Animated.View
          testID="scenery-prism-art"
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            { right: -6, top: -6, width: prismW, height: prismH },
            motion?.prismShimmer,
          ]}
        >
          <Svg width={prismW} height={prismH} viewBox="0 0 124 96">
            <Path d="M 18 4 L 120 4 L 82 64 Z" fill={palette.particlePrimary} opacity={0.16} />
            <Path d="M 120 4 L 120 82 L 82 64 Z" fill={palette.particleSecondary} opacity={0.18} />
            <Path d="M 18 4 L 82 64 L 44 74 Z" fill={palette.particleTertiary} opacity={0.13} />
            <Path d="M 18 4 L 82 64 L 120 82" fill="none" stroke={palette.sceneryStroke} strokeWidth={1} />
          </Svg>
        </Animated.View>

        {/* Gently pulsing studio corner facets along the bottom */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sceneryAnchor,
            { left: 0, bottom: 0, width: w, height: 68 },
            motion?.shardPulse,
          ]}
        >
          <Svg width={w} height={68} viewBox={`0 0 ${w} 68`}>
            <Path d="M 0 16 L 54 68 L 0 68 Z" fill={palette.particleSecondary} opacity={0.12} />
            <Path d="M 0 16 L 84 50 L 54 68 Z" fill={palette.particlePrimary} opacity={0.1} />
            <Path d={`M ${w - 88} 68 L ${w - 30} 22 L ${w} 56 L ${w} 68 Z`} fill={palette.particleTertiary} opacity={0.14} />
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
