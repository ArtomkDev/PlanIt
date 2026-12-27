import React, { memo } from 'react';
import { useIsFocused } from '@react-navigation/native';
import Svg, { Circle, Path } from 'react-native-svg';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import { AmbientView } from '../pages/Settings/ambientMotion';
import { steps, track, useAmbientClocks } from '../pages/Settings/useAmbientClocks';

const DURATION = { landscape: 10000 };
const PHASES = steps(60);
const TURN = 2 * Math.PI;

// Leave a hidden frame on each side of the return to the starting position.
const fade = phase => Math.max(0, Math.min(1, (Math.min(phase, 1 - phase) - 0.06) * 5));

// Positions use the same bottom-aligned 160-unit canvas as ThemeLandscapeArt.
// Only these small overlays move, leaving the landscape itself untouched.
function Detail({ x, y, w, h, unit, opacity, transform, children }) {
  return <AmbientView style={{
    position: 'absolute', left: (x - w / 2) * unit, bottom: (160 - y - h / 2) * unit,
    width: w * unit, height: h * unit, opacity, transform,
  }}>
    <Svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`}>{children}</Svg>
  </AmbientView>;
}

function Petals({ width, unit, curve }) {
  return [0.18, 0.77, 0.45].map((anchor, i) => {
    const fall = p => (p * 2 + i / 3) % 1;
    const sway = p => Math.sin(TURN * fall(p) + i);
    return <Detail key={i} x={width * anchor} y={16} w={14} h={10} unit={unit}
      opacity={curve(p => fade(fall(p)) * Math.sin(Math.PI * fall(p)))}
      transform={[
        { translateX: curve(p => unit * (22 * sway(p) + 26 * fall(p))) },
        { translateY: curve(p => unit * 109 * fall(p)) },
        { rotate: curve(p => (50 * sway(p) + 140 * fall(p)) + 'deg') },
      ]}>
      <Path fill={i === 1 ? '#E3558D' : '#F781AC'} d="M1 8Q2 0 11 1L10 3L13 3Q10 11 1 8Z" />
      <Path fill="#FFCCD6" d="M1 8Q6 7 10 3Q8 8 1 8Z" />
    </Detail>;
  });
}

function Swallows({ width, unit, curve }) {
  return [0, 1].map(i => <Detail key={i} x={width * 0.54 - i * 22} y={27 + i * 10}
    w={19 - i * 5} h={8} unit={unit} opacity={curve(fade)}
    transform={[
      { translateX: curve(p => (p - 0.5) * 130 * unit) },
      { translateY: curve(p => 5 * unit * Math.sin(TURN * p + i * 0.5)) },
      { rotate: curve(p => (7 * Math.cos(TURN * p + i * 0.5)) + 'deg') },
      { scaleY: curve(p => 0.76 + 0.24 * Math.cos(TURN * 6 * p + i)) },
    ]}>
    <Path d={`M1 2Q${6 - i} 1 ${9 - 2 * i} 6Q${12 - 3 * i} 1 ${18 - 5 * i} 2`}
      fill="none" stroke="#92462E" strokeWidth={1.8} strokeLinecap="round" />
  </Detail>);
}

function Glint({ x, y, unit, curve, delay, color }) {
  const shine = p => (0.5 + 0.5 * Math.cos(TURN * (p * 3 + delay))) ** 3;
  return <Detail x={x} y={y} w={12} h={14} unit={unit}
    opacity={curve(shine)} transform={[{ scale: curve(p => 0.4 + 0.6 * shine(p)) }]}>
    <Path d="M6 0Q6.7 6 12 7Q6.7 8 6 14Q5.3 8 0 7Q5.3 6 6 0Z" fill={color} />
  </Detail>;
}

function Ripples({ width, unit, curve }) {
  return <>
    {[0.32, 0.67, 0.49].map((anchor, i) => {
      const wave = p => TURN * (p * 2 + i / 3);
      return <Detail key={i} x={anchor * width} y={89 + 14 * i} w={37} h={6} unit={unit}
        opacity={curve(p => 0.5 + 0.5 * Math.sin(wave(p)))}
        transform={[
          { translateX: curve(p => 8 * unit * Math.sin(wave(p))) },
          { scaleX: curve(p => 0.7 + 0.3 * Math.cos(wave(p))) },
        ]}>
        <Path d="M2 2H23M29 4H35" stroke="#DCFFFF" strokeLinecap="round" strokeWidth={2.6} />
      </Detail>;
    })}
    <Glint x={width * 0.57} y={77} unit={unit} curve={curve} delay={0.3} color="#FFFFFF" />
  </>;
}

function Fireflies({ width, unit, curve }) {
  return [0.17, 0.79, 0.54, 0.35].map((anchor, i) => {
    const drift = p => TURN * p + i * 2;
    return <Detail key={i} x={width * anchor} y={94 - (i % 3) * 13} w={19} h={19} unit={unit}
      opacity={curve(p => 0.55 + 0.45 * Math.cos(3 * TURN * p + i * 1.7))}
      transform={[
        { translateX: curve(p => unit * 11 * Math.sin(drift(p))) },
        { translateY: curve(p => unit * 8 * Math.cos(2 * drift(p) + i)) },
      ]}>
      <Circle cx={9.5} cy={9.5} r={9} fill="#C4FF86" opacity={0.13} />
      <Circle cx={9.5} cy={9.5} r={5} fill="#C4FF86" opacity={0.32} />
      <Circle cx={9.5} cy={9.5} r={2.4} fill="#F1FFAA" />
    </Detail>;
  });
}

function Sunset({ width, unit, curve }) {
  const sun = 46 + (width - 320) * 0.24;
  return <>
    <Detail x={sun} y={54} w={78} h={40} unit={unit}
      opacity={curve(p => 0.42 + 0.34 * Math.cos(2 * TURN * p))}
      transform={[{ scale: curve(p => 1 + 0.06 * Math.sin(2 * TURN * p)) }]}>
      <Path d="M3 39A36 36 0 0 1 75 39H69A30 30 0 0 0 9 39Z" fill="#FFBC77" />
    </Detail>
    {[0, 1].map(i => {
      const ripple = p => (p * 3 + i * 0.5) % 1;
      return <Detail key={i} x={sun + 3} y={80} w={43} h={4} unit={unit}
        opacity={curve(p => fade(ripple(p)) * Math.sin(Math.PI * ripple(p)))}
        transform={[
          { translateY: curve(p => 24 * unit * ripple(p)) },
          { scaleX: curve(p => 1 - 0.72 * ripple(p)) },
        ]}>
        <Path d="M2 2H41" stroke="#FFF0AF" strokeWidth={2.6} strokeLinecap="round" />
      </Detail>;
    })}
  </>;
}

function ShootingStar({ width, unit, curve }) {
  const flight = p => Math.min(1, Math.max(0, (p - 0.1) / 0.14));
  return <>
    <Detail x={width * 0.68 + 19} y={-2} w={54} h={32} unit={unit}
      opacity={curve(p => Math.sin(Math.PI * flight(p)))}
      transform={[
        { translateX: curve(p => -107 * unit * flight(p)) },
        { translateY: curve(p => 53.5 * unit * flight(p)) },
      ]}>
      <Path d="M5 24L54 0L7 28Z" fill="#8CCEFF" />
      <Path d="M5 25L36 10L8 27Z" fill="#FFF6CB" />
      <Path d="M6 19L8 24L13 26L8 28L6 32L4 28L0 26L4 24Z" fill="#FFFBE3" />
    </Detail>
    <Glint x={width * 0.32} y={36} unit={unit} curve={curve} delay={0} color="#FFF4C9" />
    <Glint x={width * 0.73} y={50} unit={unit} curve={curve} delay={0.45} color="#C7ECFF" />
  </>;
}

function Snowfall({ width, unit, curve }) {
  const count = Math.min(9, Math.ceil(width / 70));
  return Array.from({ length: count }, (_, i) => {
    const fall = p => (p * (i % 2 ? 1 : 2) + i * 0.38) % 1;
    return <Detail key={i} x={width * (i + 0.5) / count} y={5} w={38} h={29} unit={unit}
      opacity={curve(p => fade(fall(p)) * 0.95)}
      transform={[
        { translateX: curve(p => unit * 13 * Math.sin(TURN * fall(p) + i)) },
        { translateY: curve(p => unit * 138 * fall(p)) },
      ]}>
      <Circle cx={3} cy={4} r={1.8} fill="#86AFD2" />
      <Circle cx={34} cy={13} r={2.1} fill="#FFFFFF" />
      <Circle cx={16} cy={23} r={1.4} fill="#6097C9" />
    </Detail>;
  });
}

function NorthernLights({ width, unit, curve }) {
  const pulse = p => Math.sin(TURN * p);
  return <>
    <Detail x={99} y={51} w={166} h={52} unit={unit}
      opacity={curve(p => 0.35 + 0.29 * pulse(p))}
      transform={[
        { translateX: curve(p => 9 * unit * Math.cos(TURN * p)) },
        { translateY: curve(p => 3 * unit * pulse(p)) },
      ]}>
      <Path d="M0 42C64 49 126 0 166 4C114 6 67 59 0 42Z" fill="#99F5D9" />
    </Detail>
    <Glint x={width - 38} y={24} unit={unit} curve={curve} delay={0.65} color="#BEFFF8" />
    <Detail x={width * 0.46} y={110} w={104} h={12} unit={unit}
      opacity={curve(p => 0.45 + 0.36 * Math.cos(TURN * 2 * p))}
      transform={[{ scaleX: curve(p => 0.66 + 0.32 * pulse(p)) }]}>
      <Path d="M1 4H59L43 6H14ZM34 9H102L88 11H51Z" fill="#A8F5E1" />
    </Detail>
  </>;
}

function FairyLights({ width, unit, curve }) {
  return <>
    <Detail x={53} y={50} w={46} h={46} unit={unit}
      opacity={curve(p => 0.34 + 0.33 * Math.sin(TURN * p * 2))}
      transform={[{ scale: curve(p => 0.8 + 0.2 * Math.sin(TURN * p * 2)) }]}>
      <Path d="M23 0L27 13L39 7L33 19L46 23L33 27L39 39L27 33L23 46L19 33L7 39L13 27L0 23L13 19L7 7L19 13Z" fill="#FFF2AB" />
    </Detail>
    <Glint x={86} y={22} unit={unit} curve={curve} delay={0.2} color="#FFF5CB" />
    <Glint x={width - 76} y={21} unit={unit} curve={curve} delay={0.55} color="#FFDC87" />
  </>;
}

const effects = {
  sakura: Petals, linen: Swallows, lagoon: Ripples, pine: Fireflies, dusk: Sunset, midnight: ShootingStar,
  frost: Snowfall, aurora: NorthernLights, festive: FairyLights,
};

export default memo(function ThemeLandscapeMotion({ name, width, unit }) {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotionPreference();
  const active = focused && !reduceMotion;
  const { landscape } = useAmbientClocks(DURATION, active);
  const Effect = effects[name];
  if (!active || !Effect) return null;
  return <Effect width={width} unit={unit} curve={sample => track(landscape, PHASES, sample)} />;
});
