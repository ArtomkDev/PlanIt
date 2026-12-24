import React, { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path } from 'react-native-svg';
import { AmbientView } from '../../ambientMotion';
import { steps, track } from '../../useAmbientClocks';
import {
  ClosedEyes, cream, fur, gold, mint, OpenPaw, OrbitMoon, Paw, pink, PlanetBand, PlanetDisk, PlanetFront,
  Plum, PlumPupils, Spark, Star, StarEyes, Tail,
} from './OrbitIllustrations';

// Every motion below repeats a whole number of times in one loop.
export const FLIGHT_CLOCKS = Object.freeze({ flight: 9600 });

const TURN = 2 * Math.PI;
const METEORS = [
  { start: .12, x: 4, y: 6, color: mint },
  { start: .65, x: 217, y: 6, color: gold },
];
const BLINKS = [.09, .4, .435, .83];
const GLANCES = [.13, .65];
const HEAD_DELAY = .02;
const ANSWER_DELAY = .04;

function phases(...details) {
  const all = [...steps(96), ...details.flat()].map(phase => Math.round(phase * 1e4) / 1e4);
  return [...new Set(all)].sort((a, b) => a - b);
}

// Hold the gaze on the star briefly after each meteor, then look back at the planet.
function glanceUp(phase) {
  const t = phase < .5 ? phase - .13 : phase - .65;
  const amount = Math.max(0, Math.min(1, t / .025, (.13 - t) / .04));
  return amount * amount * (3 - 2 * amount);
}

function blink(phase) {
  const distance = Math.min(...BLINKS.map(at => Math.abs(phase - at)));
  return Math.max(0, Math.min(1, (.012 - distance) / .008));
}

const blinkPhases = BLINKS.flatMap(at => [-.012, -.008, -.004, .004, .008, .012].map(offset => at + offset));
const glancePhases = delay => GLANCES.flatMap(start => steps(6).flatMap(t => [
  start + delay + .025 * t, start + delay + .09 + .04 * t,
]));
const SMOOTH = phases();
const HEAD = phases(glancePhases(HEAD_DELAY), blinkPhases);
const EYES = phases(glancePhases(0), blinkPhases);
const ANSWER = phases(glancePhases(ANSWER_DELAY));

// Swap two drawings within a few milliseconds instead of blending them.
function during(clock, windows, inside, outside) {
  const inputRange = [0];
  const outputRange = [outside];
  for (const [start, end] of windows) {
    inputRange.push(start - .0005, start, end, end + .0005);
    outputRange.push(outside, inside, inside, outside);
  }
  return clock.interpolate({ inputRange: [...inputRange, 1], outputRange: [...outputRange, outside] });
}

const SHUT = BLINKS.map(at => [at - .006, at + .006]);
const JOY = GLANCES.map(start => [start + ANSWER_DELAY + .0125, start + ANSWER_DELAY + .11]);

function meteorMotion(clock, start, unit) {
  const flight = [0, ...steps(12).map(t => start + .1 * t), 1];
  const along = phase => Math.max(0, Math.min(1, (phase - start) / .1));
  return {
    opacity: track(clock, flight, p => Math.sin(along(p) * Math.PI)),
    transform: [
      { translateX: track(clock, flight, p => 110 * unit * along(p)) },
      { translateY: track(clock, flight, p => 44 * unit * along(p)) },
    ],
  };
}

function flightMotion(clock, { stage, planet, plum }) {
  const move = (sample, points = SMOOTH) => track(clock, points, p => sample(p * 2 * TURN, p));
  const turn = (sample, points = SMOOTH) => ({ rotate: move((t, p) => sample(t, p) + 'deg', points) });
  const lift = p => glanceUp((p + 1 - HEAD_DELAY) % 1);
  const answer = p => glanceUp((p + 1 - ANSWER_DELAY) % 1);
  const gaze = p => -12 - 5 * glanceUp(p) - 1.5 * Math.sin(2 * TURN * p);
  const moon = t => -4 + 48 * Math.sin(t);
  return {
    meteors: METEORS.map(({ start }) => meteorMotion(clock, start, stage)),
    glints: { opacity: move((t, p) => .68 + .32 * Math.cos(4 * TURN * p)) },
    rays: { opacity: move((t, p) => .65 + .35 * Math.cos(6 * TURN * p)) },
    planet: { transform: [
      { translateX: move(t => 3 * stage * Math.sin(t / 2)) },
      { translateY: move(t => -7 * stage * Math.sin(t)) },
      turn(t => -21 + 6 * Math.sin(t)),
    ] },
    band: { transform: [turn(t => 9 * Math.sin(t)), { scaleY: move(t => .84 + .16 * Math.cos(2 * t)) }] },
    glint: { transform: [
      { translateX: move(t => 6 * planet * Math.sin(t)) },
      turn(t => 12 * Math.sin(2 * t)),
      { scale: move(t => .8 + .2 * Math.cos(3 * t)) },
    ] },
    reflection: { transform: [
      { translateY: move(t => 2 * planet * Math.sin(t)) },
      { scale: move(t => (.75 - .5 * Math.cos(3 * t)) / 1.25) },
    ] },
    // Keep the whole moon on the visible half of the 60 × 13 ellipse.
    moon: { transform: [
      { translateX: move(t => planet * moon(t)) },
      { translateY: move(t => 13 * planet * Math.sqrt(1 - (moon(t) / 60) ** 2)) },
    ] },
    plum: { transform: [
      { translateX: move(t => 2 * stage * Math.sin(t)) },
      { translateY: move(t => stage * (2 * Math.cos(t) - 3 * Math.sin(t))) },
      turn(t => -8 - 1.5 * Math.sin(t)),
    ] },
    tail: { transform: [turn((t, p) => 6 * Math.sin(3 * TURN * p))] },
    head: { transform: [
      { translateX: move((t, p) => plum * lift(p), HEAD) },
      { translateY: move((t, p) => plum * (-2 * lift(p) + 1.4 * blink(p)), HEAD) },
      turn((t, p) => -5 * lift(p), HEAD),
    ] },
    // Both pupils move towards the lid line before the eyes close.
    pupils: {
      opacity: during(clock, SHUT, 0, 1),
      transform: [
        { translateX: move((t, p) => plum * (8 - 5 * glanceUp(p)) * (1 - blink(p)), EYES) },
        { translateY: move((t, p) => plum * (gaze(p) + (-5 - gaze(p)) * blink(p)), EYES) },
        { scaleY: move((t, p) => 1 - .93 * blink(p), EYES) },
      ],
    },
    lids: { opacity: during(clock, SHUT, 1, 0) },
    companion: { transform: [
      { translateX: move(t => 3 * stage * Math.sin(t)) },
      { translateY: move((t, p) => 4 * stage * Math.sin(3 * TURN * p)) },
      turn((t, p) => 11 + 12 * Math.sin(3 * TURN * p)),
    ] },
    // Blym answers Plum’s glance without changing the silhouette.
    halo: {
      opacity: move((t, p) => .14 + .22 * answer(p), ANSWER),
      transform: [{ scale: move((t, p) => (1 + .1 * answer(p)) / 1.1, ANSWER) }],
    },
    open: { opacity: during(clock, JOY, 0, 1) },
    joy: { opacity: during(clock, JOY, 1, 0) },
  };
}

// The drawings never change. Only the views around them move, so no frame redraws a vector.
function Art({ box: [left, top, width, height], unit, children }) {
  return <Svg width={width * unit} height={height * unit} viewBox={`${left} ${top} ${width} ${height}`}
    style={{ position: 'absolute', left: left * unit, top: top * unit }}>{children}</Svg>;
}

// Views turn around their centre, so it stays on the pivot of the drawing.
function Mover({ x = 0, y = 0, reach, unit, motion, children }) {
  const half = reach * unit;
  return <AmbientView style={[{
    position: 'absolute', left: x * unit - half, top: y * unit - half, width: 2 * half, height: 2 * half,
  }, motion]}>
    <View style={{ position: 'absolute', left: half, top: half }}>{children}</View>
  </AmbientView>;
}

function Twinkle({ x, y, size, color, unit, motion }) {
  return <Mover x={x} y={y} reach={size} unit={unit} motion={motion}>
    <Art box={[-size, -size, 2 * size, 2 * size]} unit={unit}><Spark x={0} y={0} size={size} color={color} /></Art>
  </Mover>;
}

const Stage = memo(function Stage({ wide, clock, unit }) {
  const sizes = useMemo(() => ({ stage: unit, planet: unit * .98, plum: unit * 1.045, star: unit * .84 }), [unit]);
  const motion = useMemo(() => flightMotion(clock, sizes), [clock, sizes]);
  const { planet, plum, star } = sizes;
  return <>
    {METEORS.map(({ x, y, color }, i) => (
      <Mover key={x} x={x} y={y} reach={56} unit={unit} motion={motion.meteors[i]}>
        <Art box={[-55, -23, 60, 30]} unit={unit}>
          <Path d="M-54-21.6L0-1.3V1.3Z" fill={color} opacity={.65} />
          <Path d="M-24-9.6L0-.9V.9Z" fill={cream} />
          <Spark x={0} y={0} size={5} color={cream} />
        </Art>
      </Mover>
    ))}
    <Art box={wide ? [0, -14, 360, 218] : [0, 0, 360, 190]} unit={unit}>
      <G transform="translate(178 98) rotate(-17)">
        <Ellipse rx={174} ry={58} fill="none" stroke="#E7D9FF" strokeWidth={1.4} opacity={.6} />
        <Circle cx={-174} r={4.5} fill={pink} />
        <Circle cy={58} r={3} fill={gold} />
      </G>
      <Path d="M7 99L25 92M10 107L19 103M296 153L344 135M321 153L338 147"
        stroke="#DAC8FF" strokeLinecap="round" strokeWidth={2} opacity={.55} />
      <Path d="M64 36L98 24M73 40L88 35" stroke={gold} strokeWidth={2.5} strokeLinecap="round" />
      {!wide && <Spark x={341} y={111} size={6} color={gold} />}
      <Circle cx={313} cy={134} r={2} fill={mint} />
      <Circle cx={234} cy={172} r={1.8} fill={cream} />
    </Art>
    <Twinkle x={38} y={43} size={9} color={cream} unit={unit} motion={motion.glints} />
    <Twinkle x={278} y={155} size={9} color={cream} unit={unit} motion={motion.glints} />
    <Mover x={123} y={22} reach={3} unit={unit} motion={motion.glints}>
      <Art box={[-3, -3, 6, 6]} unit={unit}><Circle r={2} fill={cream} /></Art>
    </Mover>
    <Mover x={281} y={79} reach={66} unit={unit} motion={motion.planet}>
      <Art box={[-65, -61, 130, 122]} unit={planet}><PlanetDisk /></Art>
      <Mover reach={38} unit={planet} motion={motion.band}>
        <Art box={[-38, -13, 76, 18]} unit={planet}><PlanetBand /></Art>
      </Mover>
      <Art box={[-65, -35, 130, 53]} unit={planet}><PlanetFront /></Art>
      <Twinkle x={-4} y={-12} size={15} color="#FFFCE6" unit={planet} motion={motion.glint} />
      <Twinkle x={15} y={-21} size={6.25} color="#FFFCE6" unit={planet} motion={motion.reflection} />
      <Mover reach={7} unit={planet} motion={motion.moon}>
        <Art box={[-7, -7, 14, 14]} unit={planet}><OrbitMoon /></Art>
      </Mover>
    </Mover>
    <Mover x={121} y={99} reach={104} unit={unit} motion={motion.plum}>
      <Mover x={-23} y={30} reach={80} unit={plum} motion={motion.tail}>
        <Art box={[-80, -64, 90, 94]} unit={plum}>
          <Tail d="M0 0C-38 38-60 6-59-24" tip="translate(-59 -24) rotate(2)" />
        </Art>
      </Mover>
      <Art box={[-50, -12, 134, 92]} unit={plum}>
        <Path fill={fur} d="M-30 28C-30 47-53 63-39 70Q-21 80-9 34M9 34C6 59 0 77 15 74Q31 71 29 28" />
        <Path d="M32 24Q53 29 71 2" fill="none" stroke={fur} strokeWidth={20} strokeLinecap="round" />
      </Art>
      <Mover reach={62} unit={plum} motion={motion.head}>
        <Art box={[-62, -60, 124, 116]} unit={plum}><Plum expression="chasing" mirrored /></Art>
        <Mover reach={22} unit={plum} motion={motion.pupils}>
          <Art box={[-21, -11, 42, 22]} unit={plum}><PlumPupils /></Art>
        </Mover>
        <Mover reach={27} unit={plum} motion={motion.lids}>
          <Art box={[-27, -11, 54, 14]} unit={plum}><ClosedEyes /></Art>
        </Mover>
      </Mover>
      <Art box={[-56, -26, 154, 86]} unit={plum}>
        <Paw transform="translate(-32 34) rotate(24) scale(1.13)" />
        <G transform="translate(71 2) rotate(57) scale(1.06)">
          <OpenPaw />
        </G>
      </Art>
    </Mover>
    <Mover x={190} y={27} reach={28} unit={unit} motion={motion.companion}>
      <Mover reach={28} unit={star} motion={motion.halo}>
        <Art box={[-28, -28, 56, 56]} unit={star}><Circle r={27.5} fill="#FFE9AF" /></Art>
      </Mover>
      <Art box={[-25, -25, 50, 50]} unit={star}><Star>{false}</Star></Art>
      {[['open', motion.open], ['joy', motion.joy]].map(([expression, shown]) => (
        <Mover key={expression} reach={11} unit={star} motion={shown}>
          <Art box={[-11, -11, 22, 22]} unit={star}><StarEyes expression={expression} /></Art>
        </Mover>
      ))}
    </Mover>
    <Mover x={205.5} y={62.5} reach={10} unit={unit} motion={motion.rays}>
      <Art box={[-10, -10, 20, 20]} unit={unit}>
        <Path d="M-6.5 3.5L-3.5-6.5M.5 6.5L6.5.5" stroke={cream} strokeWidth={3} strokeLinecap="round" />
      </Art>
    </Mover>
    <Twinkle x={35} y={178} size={6} color={mint} unit={unit} motion={motion.rays} />
    <Twinkle x={227} y={12} size={7} color={mint} unit={unit} motion={motion.rays} />
  </>;
});

export default memo(function OrbitFlight({ wide, clock }) {
  const root = useRef(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const measure = next => next?.width > 0 && setSize(current => (
    Math.abs(current.width - next.width) < .5 && Math.abs(current.height - next.height) < .5
      ? current : { width: next.width, height: next.height }
  ));
  // Measure before the first paint, so the scene does not appear a frame late.
  useLayoutEffect(() => { measure(root.current?.getBoundingClientRect?.()); }, []);

  const stageHeight = wide ? 218 : 190;
  const unit = Math.min(width / 360, height / stageHeight);
  // The scene is drawn with the planet on the right and mirrored as a whole.
  return <View ref={root} style={styles.flight} onLayout={event => measure(event.nativeEvent.layout)}>
    {unit > 0 && <View style={[styles.stage, {
      left: (width - 360 * unit) / 2, top: (height - stageHeight * unit) / 2, width: 360 * unit, height: stageHeight * unit,
    }]}>
      <View style={[styles.origin, { top: wide ? 14 * unit : 0 }]}>
        <Stage wide={wide} clock={clock} unit={unit} />
      </View>
    </View>}
  </View>;
});

const styles = StyleSheet.create({
  flight: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  stage: { position: 'absolute', transform: [{ scaleX: -1 }] },
  origin: { position: 'absolute', left: 0 },
});
