import React, { useEffect, useId, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Ellipse, G, Path, RadialGradient, Stop } from 'react-native-svg';
import { WEBSITE_ACCENT_DARK, WEBSITE_ACCENT_LIGHT } from '../../../../components/ui/PlanItWordmark';
import { CURVES } from '../../../../config/motion';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';

// The back of the ring passes behind the planet, the front arc over it.
const R = 14.5;
const TILT = -16;
const RX = 22.5;
const RY = 6.2;
const RING_TILT = `rotate(${TILT} 24 24)`;
const BACK_ARC = `M${24 - RX} 24A${RX} ${RY} 0 0 1 ${24 + RX} 24`;
const FRONT_ARC = `M${24 - RX} 24A${RX} ${RY} 0 0 0 ${24 + RX} 24`;
const STAR = 'M5 0Q5.8 4.2 10 5Q5.8 5.8 5 10Q4.2 5.8 0 5Q4.2 4.2 5 0Z';
const CHECK = 'M18.2 23.8L22.4 28L30.2 20.2';
const TAU = Math.PI * 2;
const FLOW_MS = 37000;
const flowAngle = () => (performance.now() % FLOW_MS) / FLOW_MS * TAU;
const inOut = Easing.bezier(...CURVES.inOut);
const settle = Easing.bezier(...CURVES.settle);
const to = (value, duration, easing = inOut) => withTiming(value, { duration, easing });
const blinkAfter = delay => withDelay(delay, withSequence(to(1, 75), to(0, 140)));

function LightWave({ id, size, colors, style }) {
  const [light, middle, dark] = colors;
  return <Animated.View style={[styles.overlay, style]}>
    <Svg width={size} height={size} viewBox="-25 -25 150 150">
      <Defs>
        <RadialGradient id={id} gradientUnits="userSpaceOnUse" cx={58} cy={15} r={73}>
          <Stop offset="0" stopColor={light} />
          <Stop offset="0.42" stopColor={middle} />
          <Stop offset="0.75" stopColor={dark} stopOpacity={0.68} />
          <Stop offset="1" stopColor={dark} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={58} cy={15} r={73} fill={`url(#${id})`} />
      {size >= 64 && <Path d="M-12 52C31 80 34 7 79 26Q51 18 31 46Q10 71 -12 52Z" fill={light} opacity={0.16} />}
    </Svg>
  </Animated.View>;
}

function PlanetSurface({ diameter, running, errorStyle, dangerFill }) {
  const id = 'assistantPlanet' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  // The welcome and chat planets mount separately. Both join the same point in the colour cycle.
  const flow = useSharedValue(() => running ? flowAngle() : 0);
  useEffect(() => {
    if (!running) return;
    const start = flowAngle();
    flow.value = start;
    flow.value = withRepeat(to(start + TAU, FLOW_MS, Easing.linear), -1);
    return () => cancelAnimation(flow);
  }, [running, flow]);

  const warm = useAnimatedStyle(() => ({
    transform: [
      { rotate: flow.value * 3 + 'rad' },
      { scaleX: -1 },
      { scaleY: 1 + 0.22 * Math.sin(flow.value * 5) },
    ],
  }));
  const cool = useAnimatedStyle(() => ({
    opacity: 0.82 + 0.18 * Math.cos(flow.value * 4),
    transform: [
      { rotate: 3.5 - flow.value * 2 + 'rad' },
      { scaleY: 1 + 0.25 * Math.cos(flow.value * 7) },
    ],
  }));
  const gleam = useAnimatedStyle(() => ({
    opacity: 0.82 + 0.15 * Math.sin(flow.value * 6),
    transform: [{ rotate: 0.35 * Math.sin(flow.value * 4) + 'rad' }],
  }));

  // Oversize the rotating artwork so native SVG rounding never exposes a straight edge.
  const size = Math.ceil(diameter * 1.5);
  return <View style={[styles.surface, { width: diameter, height: diameter, borderRadius: diameter / 2 }]}>
    <LightWave id={id + 'warm'} size={size} style={warm} colors={['#FFDA84', WEBSITE_ACCENT_LIGHT, '#C22AF2']} />
    <LightWave id={id + 'cool'} size={size} style={cool} colors={['#CCFFF6', WEBSITE_ACCENT_DARK, '#185CFF']} />
    <Animated.View style={[StyleSheet.absoluteFill, styles.planet, { backgroundColor: dangerFill }, errorStyle]}>
      <LightWave id={id + 'red'} size={size} style={warm} colors={['#FFAC72', '#FF4422', '#A50920']} />
      <LightWave id={id + 'orange'} size={size} style={cool} colors={['#FFE09A', '#FF911B', '#F43B09']} />
    </Animated.View>
    <Animated.View style={[styles.overlay, gleam]}>
      <Svg width={size} height={size} viewBox="-25 -25 150 150">
        <Defs>
          <RadialGradient id={id} gradientUnits="userSpaceOnUse" cx={50} cy={50} r={50}>
            <Stop offset="0" stopColor="#25125F" stopOpacity={0.54} />
            <Stop offset="0.4" stopColor="#28136D" stopOpacity={0.35} />
            <Stop offset="0.84" stopColor="#28136D" stopOpacity={0} />
            <Stop offset="1" stopColor="#FFF8FF" stopOpacity={0.16} />
          </RadialGradient>
        </Defs>
        <Circle cx={50} cy={50} r={50} fill={`url(#${id})`} />
        {size >= 64 && <Path d="M11 37Q17 11 47 7Q24 14 18 30Q14 39 11 37Z" fill="#FFFFFF" opacity={0.2} />}
      </Svg>
    </Animated.View>
  </View>;
}

function OrbitStar({ angle, ring, thinking, front, unit, color }) {
  const style = useAnimatedStyle(() => {
    if (!thinking.value) return { opacity: 0 };
    const depth = Math.sin(angle.value);
    return {
      opacity: (depth >= 0) === front ? thinking.value : 0,
      transform: [
        { rotate: TILT + ring.value + 'deg' },
        { translateX: Math.cos(angle.value) * RX * unit },
        { translateY: depth * RY * unit },
        { rotate: angle.value + 'rad' },
        { scale: 0.82 + depth * 0.18 },
      ],
    };
  });
  return <Animated.View style={[styles.overlay, style]}>
    <Svg width={10 * unit} height={10 * unit} viewBox="0 0 10 10">
      <Path d={STAR} fill={color} />
    </Svg>
  </Animated.View>;
}

export default function AssistantMark({ state = 'idle', size = 24, themeColors }) {
  const reduceMotion = useReducedMotionPreference();
  const [active, setActive] = useState(() => AppState.currentState !== 'background');
  const previous = useRef(state);
  const failed = state === 'error';
  const moving = active && !reduceMotion && !failed && state !== 'queued';
  const phase = useSharedValue(0);
  const blink = useSharedValue(0);
  const peek = useSharedValue(0);
  const thinking = useSharedValue(state === 'thinking' ? 1 : 0);
  const listening = useSharedValue(state === 'listening' ? 1 : 0);
  const error = useSharedValue(failed ? 1 : 0);
  const recoil = useSharedValue(0);
  const hop = useSharedValue(0);
  const check = useSharedValue(0);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => setActive(next === 'active'));
    return () => subscription?.remove();
  }, []);

  // One continuous cycle spans four orbits and three gentle rises, even when the state changes.
  useEffect(() => {
    if (!moving) return;
    phase.value = withRepeat(to(phase.value + TAU, 12800, Easing.linear), -1);
    blink.value = withRepeat(withSequence(blinkAfter(2800), blinkAfter(4350), blinkAfter(3200), blinkAfter(160)), -1);
    peek.value = withRepeat(withSequence(
      withDelay(1750, to(1, 380)), withDelay(900, to(0, 540)),
      withDelay(4600, to(-1, 460)), withDelay(650, to(0, 540)),
    ), -1);
    return () => {
      cancelAnimation(phase);
      cancelAnimation(blink);
      cancelAnimation(peek);
      blink.value = 0;
      peek.value = 0;
    };
  }, [moving, phase, blink, peek]);

  useEffect(() => {
    const last = previous.current;
    previous.current = state;
    const still = reduceMotion || !active;
    const transition = value => still ? value : to(value, 300);
    thinking.value = transition(state === 'thinking' ? 1 : 0);
    listening.value = transition(state === 'listening' ? 1 : 0);
    error.value = transition(failed ? 1 : 0);

    // A restored error stays quiet. Only a new failure gets a single flinch.
    recoil.value = !still && failed && last !== 'error'
      ? withSequence(to(-1, 115), to(0.65, 145), to(0, 330, settle)) : transition(0);
    const answered = !still && last === 'thinking' && (state === 'idle' || state === 'listening');
    hop.value = answered ? withSequence(to(-0.32, 105), to(1, 230, Easing.out(Easing.quad)), to(0, 310)) : transition(0);
    check.value = answered ? withSequence(to(1, 220), withDelay(560, to(0, 230))) : transition(0);
  }, [state, active, reduceMotion, failed, thinking, listening, error, recoil, hop, check]);

  const unit = size / 48;
  const angle = useDerivedValue(() => {
    if (reduceMotion) return 0.5;
    const orbit = phase.value * 4 + 0.5;
    // Travel faster behind the planet, lingering in view along the front arc.
    return orbit + 0.35 * Math.cos(orbit);
  });
  const drift = useDerivedValue(() => Math.sin(phase.value * 3) * (1 - error.value));
  const glance = useDerivedValue(() => peek.value * (1 - thinking.value) * (1 - listening.value));
  const ring = useDerivedValue(() => 4 * drift.value - 10 * glance.value + 7 * listening.value
    + 10 * error.value - 15 * recoil.value - 14 * hop.value);
  const bodyStyle = useAnimatedStyle(() => {
    const squash = recoil.value * 0.1 + hop.value * 0.09;
    return { transform: [
      { translateX: (glance.value + 2.8 * recoil.value) * unit },
      { translateY: (1.5 * drift.value + 1.1 * listening.value + 2 * error.value - 4.8 * hop.value) * unit },
      { rotate: 7 * glance.value + 8 * recoil.value - 5 * error.value + 3 * thinking.value * Math.cos(angle.value) + 'deg' },
      { scaleX: 1 - squash }, { scaleY: 1 + squash },
    ] };
  });
  const ringStyle = useAnimatedStyle(() => ({ transform: [{ rotate: ring.value + 'deg' }] }));
  const eyesStyle = useAnimatedStyle(() => {
    const open = (1 - blink.value) * (1 - Math.abs(recoil.value)) * (1 - check.value);
    return {
      opacity: 1 - check.value,
      transform: [
        { translateX: (2 * glance.value + 2.6 * Math.cos(angle.value) * thinking.value) * unit },
        { translateY: (1.8 * listening.value - 1.9 * error.value - Math.abs(glance.value)
          + thinking.value * (Math.sin(angle.value - 0.7) - 0.6)) * unit },
        { scale: 1 + 0.12 * listening.value },
        { scaleY: Math.max(0.1, open) },
      ],
    };
  });
  const errorStyle = useAnimatedStyle(() => ({ opacity: error.value }));
  const checkStyle = useAnimatedStyle(() => ({
    opacity: check.value, transform: [{ scale: 0.8 + check.value * 0.2 }],
  }));

  const layer = { width: size, height: size };
  const stroke = { stroke: themeColors.textColor2, strokeOpacity: 0.55, strokeWidth: size <= 32 ? 3.2 : 2.6, fill: 'none' };
  const star = { angle, ring, thinking, unit, color: themeColors.textColor };
  return <View accessible={false} pointerEvents="none" style={layer}>
    <Animated.View style={[StyleSheet.absoluteFill, styles.planet, bodyStyle]}>
      <Animated.View style={[StyleSheet.absoluteFill, ringStyle]}>
        <Svg {...layer} viewBox="0 0 48 48">
          <G transform={RING_TILT}><Path d={BACK_ARC} {...stroke} /></G>
        </Svg>
      </Animated.View>
      <OrbitStar {...star} front={false} />
      <PlanetSurface diameter={2 * R * unit} running={active && !reduceMotion}
        errorStyle={errorStyle} dangerFill={themeColors.dangerFill} />
      <Animated.View style={[styles.eyes, { top: 16 * unit, height: 12 * unit }, eyesStyle]}>
        <Svg width={size} height={12 * unit} viewBox="0 16 48 12">
          <Ellipse cx={19.8} cy={22} rx={2} ry={3} fill="#FFFFFF" />
          <Ellipse cx={28.2} cy={22} rx={2} ry={3} fill="#FFFFFF" />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, errorStyle]}>
        <Svg {...layer} viewBox="0 0 48 48">
          <Path d="M20.8 26.8Q24 23.2 27.2 26.8" fill="none" stroke="#FFFFFF" strokeWidth={2.2} strokeLinecap="round" />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, checkStyle]}>
        <Svg {...layer} viewBox="0 0 48 48">
          <Path d={CHECK} fill="none" stroke="#FFFFFF" strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, ringStyle]}>
        <Svg {...layer} viewBox="0 0 48 48">
          <G transform={RING_TILT}><Path d={FRONT_ARC} {...stroke} /></G>
        </Svg>
      </Animated.View>
      <OrbitStar {...star} front />
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  planet: { alignItems: 'center', justifyContent: 'center' },
  surface: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#5636CE' },
  overlay: { position: 'absolute' },
  eyes: { position: 'absolute', left: 0, right: 0 },
});
