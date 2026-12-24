import React, { useId } from 'react';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { blymBody, blymEdge, blymEyes } from '../../../../components/ui/blymShape';
import { FlightArt, FlightLayer, flightPose, useFlightMotion } from './OrbitVectorMotion';

export const fur = '#332236';
export const paw = '#503450';
export const mint = '#6AE2C1';
export const pink = '#F55182';
export const cream = '#FFF9E9';
export const gold = '#FFCE50';

export function Spark({ x, y, size, color }) {
  return <Path fill={color} transform={`translate(${x} ${y}) scale(${size / 12})`}
    d="M0-12Q1-2 8 0Q1 2 0 12Q-1 2-8 0Q-1-2 0-12Z" />;
}

export function StarEyes({ expression }) {
  return <Path d={blymEyes[expression]} fill="none" stroke={fur} strokeLinecap="round" strokeWidth={3} />;
}

export function Star({ transform, sleeping = false, children }) {
  return <G transform={transform}>
    <Path fill="#EE9047" d={blymEdge} />
    <Path fill={gold} d={blymBody} />
    {children ?? <StarEyes expression={sleeping ? 'sleeping' : 'open'} />}
    <Path d="M-12 4H-9M9 4H12" stroke="#F58159" strokeLinecap="round" strokeWidth={3} />
  </G>;
}

export function PlumSmile({ open, toothTransform }) {
  if (!open) return <>
    <Path d="M-10 17Q0 25 10 17" stroke={cream} strokeLinecap="round" strokeWidth={3} fill="none" />
    <Path d="M2 20L9 17L8 23Q7 26 5 24Z" fill={cream} transform={toothTransform} />
  </>;
  return <>
    <Path d="M-12 16Q0 20 12 16C11 25 6 31 0 31S-11 25-12 16Z" fill="#100A1B" />
    <Path d="M-7 27Q-1 22 7 27Q0 34-7 27Z" fill={pink} />
    <Path d="M2 18L9 17Q8 26 2 18Z" fill={cream} transform={toothTransform} />
  </>;
}

function SnorkelFace() {
  return <>
    <Path d="M-50-11H50" stroke="#247D86" strokeWidth={10} />
    <Path d="M-22-25H22Q39-25 39-9V-6Q39 12 23 12H13Q6 12 0 7Q-6 12-13 12H-23Q-39 12-39-6V-9Q-39-25-22-25Z"
      fill="#BFFBFA" stroke="#247D86" strokeWidth={5} />
    <G transform="translate(3 -8)"><PlumPupils /></G>
    <Path d="M-31-9Q-30-17-22-17M26 4L31-1" stroke={cream} strokeLinecap="round" strokeWidth={4} fill="none" />
    <Path d="M-48 1L-43 3M-46 10L-41 9M43 3L48 1M41 9L46 10" stroke="#FFC6D9" strokeLinecap="round" strokeWidth={2.5} />
    <Path d="M5 25H39Q66 25 66 1V-47" fill="none" stroke="#FF994B" strokeWidth={9} />
    <Rect x={59} y={-53} width={14} height={14} rx={3} fill={pink} />
    <Path d="M-15 17Q-11 22-7 22M7 22Q11 22 15 17" fill="none" stroke={cream} strokeWidth={3} strokeLinecap="round" />
    <Rect x={-9} y={18} width={18} height={12} rx={5} fill={gold} />
    <Path d="M-4 21H3" stroke={cream} strokeWidth={2} strokeLinecap="round" />
  </>;
}

export function PlumPupils() {
  return <>
    <Ellipse cx={-14} cy={0} rx={5.5} ry={9} fill={fur} />
    <Ellipse cx={14} cy={0} rx={5.5} ry={9} fill={fur} />
    <Circle cx={-15} cy={-4} r={1.85} fill="white" />
    <Circle cx={13} cy={-4} r={1.85} fill="white" />
  </>;
}

const closedEyes = 'M-23-7Q-15 3-7-7M7-7Q15 3 23-7';
export function lidsVisible(closed) {
  'worklet';
  return closed >= .75;
}

// Move both pupils towards the lid line before switching to closed eyes.
export function pupilPose(x, y, closed) {
  'worklet';
  return {
    ...flightPose(x * (1 - closed), y + (-5 - y) * closed, 0, 1, 1 - .93 * closed),
    opacity: Number(!lidsVisible(closed)),
  };
}

export function ClosedEyes() {
  return <Path d={closedEyes} fill="none" stroke={fur} strokeWidth={4} strokeLinecap="round" />;
}

const gazeByExpression = {
  presenting: 'translate(6 -12)',
  happy: 'translate(5 -9)',
  reading: 'translate(5 -4)',
  focused: 'translate(-5 -3)',
};

export function PlumMarkings() {
  return <>
    <Path d="M-44 1L-36 3M-43 9L-36 8M36 3L44 1M36 8L43 9" stroke="#FFC6D9" strokeLinecap="round" strokeWidth={2.5} />
    <Path d="M-31 13L-25 14M25 14L31 13" stroke="#E16E89" strokeWidth={4} strokeLinecap="round" />
  </>;
}

function PlumFace({ expression, toothTransform, markings, children }) {
  const gaze = gazeByExpression[expression];
  const resting = expression === 'resting';
  return <>
    <Ellipse cx={-14} cy={-9} rx={16} ry={21} fill={cream} transform="rotate(-8 -14 -9)" />
    <Ellipse cx={14} cy={-9} rx={16} ry={21} fill={cream} transform="rotate(8 14 -9)" />
    {markings && <PlumMarkings />}
    {gaze && <G transform={gaze}><PlumPupils /></G>}
    {resting && <ClosedEyes />}
    {expression === 'joy' && <Path d="M-23-6Q-15-19-8-6M8-6Q15-19 23-6"
      stroke={fur} strokeWidth={4} strokeLinecap="round" fill="none" />}
    {children ?? <PlumSmile open={!resting && expression !== 'focused'} toothTransform={toothTransform} />}
  </>;
}

export function Plum({ expression, mirrored = false, markings = true, children }) {
  const detailTransform = mirrored ? 'scale(-1 1)' : undefined;
  return <>
    <Path fill={fur} d="M-48-11Q-61-56-48-54Q-39-55-23-41Q-4-49 20-42Q40-58 47-55Q56-53 48-15C66 24 39 53 0 53S-63 26-48-11Z" />
    <Path fill="#271C30" d="M-50 5C-49 28-30 45 0 45S49 28 50 5C51 31 33 53 0 53S-51 31-50 5Z" />
    <Path d="M-50-35Q-54-61-34-44M32-45Q52-59 49-39" fill="none" stroke={paw} strokeWidth={2} strokeLinecap="round" />
    <Path fill={pink} d="M-44-25Q-48-45-44-45Q-40-45-32-37ZM31-37Q44-49 44-44L42-26Z" />
    <Path fill="#FF92A8" d="M-44-25Q-42-35-36-41L-32-37Q-40-33-44-25M31-37L36-41Q42-35 42-26Q37-34 31-37" />
    <Path fill={cream} transform={detailTransform}
      d="M-10-38Q-6-38-2-35Q4-40 11-41Q13-41 11-39Q5-35 0-30Q-2-28-4-30L-10-36Q-11-38-10-38Z" />
    {expression === 'diving' ? <SnorkelFace /> : <PlumFace expression={expression} toothTransform={detailTransform} markings={markings}>{children}</PlumFace>}
  </>;
}

export function Paw({ transform }) {
  return <G transform={transform}>
    <Path fill="#271C30" d="M-15-1C-17 10-9 13-5 11Q1 15 7 10Q15 11 15-1Z" />
    <Path fill={paw} d="M-15-1C-14-18 15-18 15-1Q14 10 7 8Q1 13-5 9Q-15 11-15-1Z" />
    <Path d="M-6 9V6M6 8V5" stroke={fur} strokeWidth={1.5} strokeLinecap="round" />
    <Path d="M-10-5Q-8-8-4-8" stroke="#735472" strokeWidth={2} strokeLinecap="round" fill="none" />
  </G>;
}

export function Tail({ d, tip }) {
  return <>
    <Path d={d} stroke="#31B8A3" strokeWidth={14} strokeLinecap="round" fill="none" />
    <Path d={d} transform="translate(0 -2)" stroke={mint} strokeWidth={10} strokeLinecap="round" fill="none" />
    <G transform={tip}>
      <Path fill="#D93975" d="M-12-9C-12 0-9 6-3 8Q1 10 6 7Q14 3 16-9Z" />
      <Path fill={pink} d="M-6 4C-19-4-15-19-5-28C-7-21-2-17 3-20C10-23 13-29 12-36C26-20 22-6 12 1Q9 4 4 5L5 2Q0 7-6 4Z" />
      <Path fill="#FF91AC" d="M-5-1Q-16-7-8-20Q-11-10-5-1" />
    </G>
  </>;
}

export const orbitSkyTop = '#38277F';

export function OrbitSky({ wide }) {
  const id = 'orbitSky-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  if (wide) return <Svg width="100%" height="100%" viewBox="0 0 1000 320" preserveAspectRatio="none">
    <Defs>
      <LinearGradient id={id} x1="30%" y1="30%" x2="96%" y2="62%">
        <Stop offset="0" stopColor="#292061" />
        <Stop offset={0.38} stopColor="#483294" />
        <Stop offset={0.75} stopColor="#8153DD" />
        <Stop offset="1" stopColor="#C586F4" />
      </LinearGradient>
    </Defs>
    <Path fill="#292250" d="M0 303C164 330 314 279 495 300S811 330 1000 282V0H0Z" />
    <Path fill="#46347F" d="M0 288C215 332 353 249 565 292S874 267 1000 258V0H0Z" />
    <Path fill={`url(#${id})`} d="M0 267C188 325 360 249 495 263S744 320 871 261Q943 229 1000 224V0H0Z" />
    <Path d="M498 263Q665 129 737 0H794Q693 138 498 263Z" fill="#BBA2FF" opacity={0.14} />
    <Path d="M536 258Q734 122 820 0" stroke="#D6C6FF" strokeWidth={1.5} opacity={0.22} fill="none" />
    <Path d="M402 39L490 2M457 30L483 19M946 167L1000 144M968 170L996 158"
      stroke="#DBC6FF" strokeWidth={2} strokeLinecap="round" opacity={0.36} />
    <Spark x={402} y={39} size={6} color={cream} />
    <Spark x={506} y={114} size={5} color={mint} />
    <Spark x={946} y={167} size={6} color={cream} />
    <Path d="M357 27h1M526 47h1M495 183h1M575 244h1M894 230h1M976 106h1"
      stroke="#EEE1FF" strokeWidth={2.5} strokeLinecap="round" opacity={0.7} />
  </Svg>;
  return <Svg width="100%" height="100%" viewBox="0 0 390 280" preserveAspectRatio="none">
    <Defs>
      <LinearGradient id={id} x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor={orbitSkyTop} />
        <Stop offset={0.58} stopColor="#8356D9" />
        <Stop offset="1" stopColor="#493678" />
      </LinearGradient>
    </Defs>
    <Path fill="#2B2550" d="M0 249Q40 251 82 262Q169 237 289 273Q342 254 390 250V0H0Z" />
    <Path fill="#40326B" d="M0 227Q45 226 117 255Q190 235 287 261Q337 234 390 231V0H0Z" />
    <Path fill={`url(#${id})`} d="M0 205Q49 213 110 248Q186 263 287 247Q341 207 390 211V0H0Z" />
  </Svg>;
}

export function OrbitRing() {
  return <Path d="M-60 0C-60-7.18-33.14-13 0-13S60-7.18 60 0"
    stroke="#FFAA63" strokeLinecap="round" strokeWidth={8} fill="none" />;
}

export function PlanetDisk({ ring = true }) {
  const id = 'peach' + useId().replace(/\W/g, '');
  return <>
    <Defs>
      <LinearGradient id={id} x1="25%" y1="5%" x2="62%" y2="95%">
        <Stop offset="0" stopColor="#FFDB7B" />
        <Stop offset={0.48} stopColor="#FF7978" />
        <Stop offset="1" stopColor="#DB337A" />
      </LinearGradient>
    </Defs>
    {ring && <>
      <Circle r={59} fill="#FF98B9" opacity={.09} />
      <Circle r={48} fill="#FFE2AC" opacity={.16} />
      <OrbitRing />
    </>}
    <Circle r={37} fill={'url(#' + id + ')'} stroke="#FFE3A5" strokeWidth={2} />
  </>;
}

export function PlanetBand() {
  return <Path fill="#FC577D" d="M-36-4Q-4-18 36-5L36 2Q0-6-36 2Z" opacity={.52} />;
}

export function PlanetFront() {
  return <>
    <Path d="M-26-20Q-17-32-2-32" stroke="#FFF4B3" strokeWidth={4} strokeLinecap="round" fill="none" />
    <Path d="M-60 0C-60 7.18-33.14 13 0 13S60 7.18 60 0"
      stroke="#FFF8D3" strokeLinecap="round" strokeWidth={8} fill="none" />
  </>;
}

export function OrbitPlanet() {
  return <>
    <PlanetDisk />
    <PlanetBand />
    <PlanetFront />
    <Spark x={-4} y={-12} size={15} color="#FFFCE6" />
    <Spark x={15} y={-21} size={5} color="#FFFCE6" />
    <G transform="translate(-4 12.97)"><OrbitMoon /></G>
  </>;
}

export function OrbitMoon() {
  return <>
    <Circle r={6} fill="#FFD95D" opacity={.32} />
    <Circle r={3.5} fill="#FFAB47" stroke="#FFF6CF" strokeWidth={1.5} />
  </>;
}

// The catch draws the back of the ring separately, behind Plum.
export function MovingPlanet({ motion }) {
  const band = useFlightMotion(() => {
    'worklet';
    const { phase } = motion.value;
    return flightPose(0, 0, 9 * Math.sin(phase), 1, .84 + .16 * Math.cos(2 * phase));
  });
  const glint = useFlightMotion(() => {
    'worklet';
    const { phase, flare } = motion.value;
    return flightPose(-4 + 6 * Math.sin(phase), -12, 12 * Math.sin(phase * 2), .8 + .2 * Math.cos(phase * 3) + flare);
  });
  const reflection = useFlightMotion(() => {
    'worklet';
    const { phase } = motion.value;
    return flightPose(15, -21 + 2 * Math.sin(phase), 0, .75 - .5 * Math.cos(phase * 3));
  });
  const moon = useFlightMotion(() => {
    'worklet';
    // Keep the whole moon on the visible half of the 60 × 13 ellipse.
    const { phase, travel } = motion.value;
    const x = -4 + travel * Math.sin(phase);
    return flightPose(x, 13 * Math.sqrt(1 - (x / 60) ** 2), 0);
  });
  return <>
    <FlightArt radius={40}><PlanetDisk ring={false} /></FlightArt>
    <FlightLayer motion={band} radius={38}><PlanetBand /></FlightLayer>
    <FlightArt radius={66}><PlanetFront /></FlightArt>
    <FlightLayer motion={glint} radius={17}><Spark x={0} y={0} size={15} color="#FFFCE6" /></FlightLayer>
    <FlightLayer motion={reflection} radius={7}><Spark x={0} y={0} size={5} color="#FFFCE6" /></FlightLayer>
    <FlightLayer motion={moon} radius={8}><OrbitMoon /></FlightLayer>
  </>;
}

export function OpenPaw() {
  return <>
    <Path fill={paw} d="M-14 5C-22 0-15-11-10-6C-14-20-3-21 0-12C5-22 15-16 10-6C21-11 21 2 14 7Q13 18 0 17Q-13 17-14 5Z" />
    <Path fill="#FF89AB" d="M-7 5Q0-6 7 5Q12 13 1 10Q-12 14-7 5Z" />
    <Circle cx={-12} cy={-1} r={3} fill="#FF89AB" />
    <Circle cx={-6} cy={-10} r={3} fill="#FF89AB" />
    <Circle cx={6} cy={-10} r={3} fill="#FF89AB" />
    <Circle cx={13} cy={-1} r={3} fill="#FF89AB" />
  </>;
}

// The catch mirrors its 360-unit stage like the poster, with the planet on the left.
export const flightTransform = 'translate(360 0) scale(-1 1)';

export function SleepingPlum() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 180">
    <Ellipse cx={180} cy={150} rx={116} ry={12} fill="#378F87" opacity={0.22} />
    <Path d="M78 124C66 84 106 20 174 16C240 12 284 55 282 107Q274 155 180 151Z" fill="#9FDFD4" />
    <Path d="M286 23A21 21 0 1 0 310 51Q282 52 286 23" fill={gold} />
    <Spark x={60} y={72} size={10} color={pink} />
    <Spark x={88} y={38} size={6} color="#38B99E" />
    <Spark x={302} y={91} size={8} color="#38B99E" />
    <Circle cx={315} cy={74} r={3} fill={gold} />
    <G transform="translate(180 87)">
      <Path d="M-28 30Q-68 15-64 36" stroke="#31B8A3" strokeWidth={14} fill="none" />
      <G transform="translate(-7 -1) rotate(23)"><Plum expression="resting" /></G>
      <Tail d="M-64 36C-61 70 71 71 62 18" tip="translate(62 18) rotate(-10) scale(.88)" />
      <Paw transform="translate(-22 42) rotate(12) scale(.87)" />
      <Paw transform="translate(0 43) rotate(-7) scale(.82)" />
      <Path d="M53-52H68L53-36H68M74-65H84L74-55H84" stroke="#6850BC" strokeWidth={4}
        fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </G>
    <Star transform="translate(97 112) rotate(-18) scale(.78)" sleeping />
  </Svg>;
}
