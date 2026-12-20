import React, { useId } from 'react';
import { useAnimatedProps } from 'react-native-reanimated';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { MovingGroup, pose } from './OrbitVectorMotion';

const fur = '#332236';
const paw = '#503450';
const mint = '#6AE2C1';
const pink = '#F55182';
const cream = '#FFF9E9';
const gold = '#FFCE50';

export function Spark({ x, y, size, color }) {
  return <Path fill={color} transform={`translate(${x} ${y}) scale(${size / 12})`}
    d="M0-12Q1-2 8 0Q1 2 0 12Q-1 2-8 0Q-1-2 0-12Z" />;
}

export function Star({ transform, sleeping = false }) {
  return <G transform={transform}>
    <Path fill="#EE9047" d="M-20-4L20-4L13 7Q19 27 5 19L0 16L-9 20Q-17 22-13 8Z" />
    <Path fill={gold} d="M-6-10Q0-28 6-10L18-8Q25-6 18 0L11 6L13 15Q13 21 6 17L0 13L-9 17Q-16 20-13 10L-11 5L-19-2Q-24-9-15-9Z" />
    <Path d={sleeping ? 'M-8 0Q-6 3-4 0M4 0Q6 3 8 0' : 'M-6-2V1M6-2V1'} fill="none"
      stroke={fur} strokeLinecap="round" strokeWidth={3} />
    <Path d="M-12 4H-9M9 4H12" stroke="#F58159" strokeLinecap="round" strokeWidth={3} />
  </G>;
}

function PlumSmile({ open }) {
  if (!open) return <>
    <Path d="M-10 17Q0 25 10 17" stroke={cream} strokeLinecap="round" strokeWidth={3} fill="none" />
    <Path d="M2 20L9 17L8 23Q7 26 5 24Z" fill={cream} />
  </>;
  return <>
    <Path d="M-12 16Q0 20 12 16C11 25 6 31 0 31S-11 25-12 16Z" fill="#100A1B" />
    <Path d="M-7 27Q-1 22 7 27Q0 34-7 27Z" fill={pink} />
    <Path d="M2 18L9 17Q8 26 2 18Z" fill={cream} />
  </>;
}

function SnorkelFace() {
  return <>
    <Path d="M-50-11H50" stroke="#247D86" strokeWidth={10} />
    <Path d="M-22-25H22Q39-25 39-9V-6Q39 12 23 12H13Q6 12 0 7Q-6 12-13 12H-23Q-39 12-39-6V-9Q-39-25-22-25Z"
      fill="#BFFBFA" stroke="#247D86" strokeWidth={5} />
    <Ellipse cx={-11} cy={-8} rx={5.5} ry={9} fill={fur} />
    <Ellipse cx={17} cy={-8} rx={5.5} ry={9} fill={fur} />
    <Path d="M-31-9Q-30-17-22-17M26 4L31-1" stroke={cream} strokeLinecap="round" strokeWidth={4} fill="none" />
    <Path d="M-48 1L-43 3M-46 10L-41 9M43 3L48 1M41 9L46 10" stroke="#FFC6D9" strokeLinecap="round" strokeWidth={2.5} />
    <Path d="M-15 18Q-12 23-7 23M7 23Q12 23 15 18" fill="none" stroke={cream} strokeWidth={3} strokeLinecap="round" />
    <Path d="M6 25C39 32 61 32 61 2V-47" fill="none" stroke="#FF994B" strokeWidth={9} />
    <Rect x={54} y={-53} width={14} height={14} rx={3} fill={pink} />
    <Rect x={-9} y={18} width={18} height={12} rx={5} fill={gold} />
    <Path d="M-4 21H3" stroke={cream} strokeWidth={2} strokeLinecap="round" />
  </>;
}

export function PlumPupils() {
  return <>
    <Ellipse cx={-14} cy={0} rx={5.5} ry={9} fill={fur} />
    <Ellipse cx={14} cy={0} rx={5.5} ry={9} fill={fur} />
  </>;
}

function PlumFace({ expression }) {
  const tracking = expression === 'tracking';
  const resting = expression === 'resting';
  const focused = expression === 'focused';
  const wink = expression === 'wink' || expression === 'winkRight';
  const facingRight = expression === 'happy' || expression === 'winkRight';
  const gaze = facingRight ? 5 : -5;
  return <>
    <Ellipse cx={-14} cy={-9} rx={16} ry={21} fill={cream} transform="rotate(-8 -14 -9)" />
    <Ellipse cx={14} cy={-9} rx={16} ry={21} fill={cream} transform="rotate(8 14 -9)" />
    <Path d="M-44 1L-36 3M-43 9L-36 8M36 3L44 1M36 8L43 9" stroke="#FFC6D9" strokeLinecap="round" strokeWidth={2.5} />
    {!tracking && expression !== 'chasing' && <>
      {resting || wink
        ? <Path d={resting ? 'M-23-7Q-15 3-7-7 M7-7Q15 3 23-7' : 'M-23-3Q-16-16-8-3'}
          stroke={fur} strokeWidth={4} strokeLinecap="round" fill="none" />
        : <Ellipse cx={-14 + gaze} cy={focused ? -2 : -10} rx={5.5} ry={9} fill={fur} />}
      {!resting && <Ellipse cx={14 + gaze} cy={focused ? -2 : expression === 'winkRight' ? -9 : -13} rx={5.5} ry={9} fill={fur} />}
    </>}
    <Path d="M-31 13L-25 14M25 14L31 13" stroke="#E16E89" strokeWidth={4} strokeLinecap="round" />
    {tracking ? <Ellipse cx={5} cy={21} rx={4.5} ry={6} fill="#180D26" /> : <PlumSmile open={!resting && !focused} />}
  </>;
}

export function Plum({ expression, mirrored = false }) {
  return <>
    <Path fill={fur} d="M-48-11Q-61-56-48-54Q-39-55-23-41Q-4-49 20-42Q40-58 47-55Q56-53 48-15C66 24 39 53 0 53S-63 26-48-11Z" />
    <Path fill={pink} d="M-44-25Q-48-45-44-45Q-40-45-32-37ZM31-37Q44-49 44-44L42-26Z" />
    <Path fill={cream} transform={mirrored ? 'scale(-1 1)' : undefined}
      d="M-10-38Q-6-38-2-35Q4-40 11-41Q13-41 11-39Q5-35 0-30Q-2-28-4-30L-10-36Q-11-38-10-38Z" />
    {expression === 'diving' ? <SnorkelFace /> : <PlumFace expression={expression} />}
  </>;
}

export function Paw({ transform }) {
  return <G transform={transform}>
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
      <Path fill={pink} d="M-6 4C-23-15-7-23-3-29Q-5-21 2-20Q13-23 13-36C31-15 16-1 6 4Z" />
      <Path fill="#FF8FAC" d="M-4-2Q-15-9-6-20Q-10-11-4-2" />
    </G>
  </>;
}

function FloatingPlum({ transform, expression }) {
  return <G transform={transform}>
    <Tail d="M-24 32C-60 67-90 34-77 5" tip="translate(-77 5) rotate(15)" />
    <Path fill={fur} d="M-30 36Q-37 72-22 72Q-10 72-9 40M9 42Q10 72 24 70Q36 70 29 37" />
    <Plum expression={expression} />
    <Paw transform="translate(-32 32) rotate(25)" />
  </G>;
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

export function OrbitPlanet() {
  const id = 'peach' + useId().replace(/\W/g, '');
  return <>
    <Defs>
      <LinearGradient id={id} x1="25%" y1="5%" x2="62%" y2="95%">
        <Stop offset="0" stopColor="#FFDB7B" />
        <Stop offset={0.48} stopColor="#FF7978" />
        <Stop offset="1" stopColor="#DB337A" />
      </LinearGradient>
    </Defs>
    <Circle r={59} fill="#FF98B9" opacity={.09} />
    <Circle r={48} fill="#FFE2AC" opacity={.16} />
    <Ellipse rx={60} ry={13} stroke="#FFAA63" strokeWidth={8} fill="none" />
    <Circle r={37} fill={'url(#' + id + ')'} stroke="#FFE3A5" strokeWidth={2} />
    <Path fill="#FC577D" d="M-36-4Q-4-18 36-5L36 2Q0-6-36 2Z" opacity={.52} />
    <Path d="M-26-20Q-17-32-2-32" stroke="#FFF4B3" strokeWidth={4} strokeLinecap="round" fill="none" />
    <Path d="M-60 0A60 13 0 0 0 60 0" stroke="#FFF8D3" strokeWidth={7} fill="none" />
    <Spark x={-4} y={-12} size={15} color="#FFFCE6" />
    <Spark x={15} y={-21} size={5} color="#FFFCE6" />
    <Circle cx={-43} cy={-23} r={3} fill="#FFC772" />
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

// The poster and catch use the same 360-unit stage, with the planet on the left.
export const flightTransform = 'translate(360 0) scale(-1 1)';

function Meteor({ progress, start, x, y, color }) {
  const motion = useAnimatedProps(() => {
    const t = Math.max(0, Math.min(1, (progress.value % 1 - start) / .1));
    return {
      ...pose(x + 110 * t, y + 44 * t, 0),
      opacity: t === 0 || t === 1 ? 0 : Math.sin(t * Math.PI),
    };
  });
  return <MovingGroup animatedProps={motion}>
    <Path d="M-54-21.6L0-1.3V1.3Z" fill={color} opacity={.65} />
    <Path d="M-24-9.6L0-.9V.9Z" fill={cream} />
    <Spark x={0} y={0} size={5} color={cream} />
  </MovingGroup>;
}

function glanceUp(phase) {
  'worklet';
  // Hold the gaze on the star briefly after each meteor, then look back at the planet.
  const t = phase < .5 ? phase - .13 : phase - .65;
  const amount = Math.max(0, Math.min(1, t / .025, (.13 - t) / .04));
  return amount * amount * (3 - 2 * amount);
}

function blink(phase) {
  'worklet';
  const distance = Math.min(Math.abs(phase - .09), Math.abs(phase - .4),
    Math.abs(phase - .435), Math.abs(phase - .83));
  return Math.max(0, Math.min(1, (.012 - distance) / .008));
}

function FlyingPlum({ progress }) {
  const head = useAnimatedProps(() => {
    const phase = progress.value % 1;
    const lift = glanceUp((phase + .98) % 1);
    return pose(lift, -2 * lift + 1.4 * blink(phase), -5 * lift);
  });
  const pupils = useAnimatedProps(() => {
    const phase = progress.value % 1;
    const look = glanceUp(phase);
    const closed = blink(phase);
    const y = -12 - 5 * look - 1.5 * Math.sin(phase * 4 * Math.PI);
    return {
      ...pose(8 - 5 * look, y + 5 * closed, 0, 1, 1 - .93 * closed),
      opacity: 1 - closed,
    };
  });
  const lids = useAnimatedProps(() => ({ opacity: blink(progress.value % 1) }));
  return <MovingGroup animatedProps={head}>
    <Plum expression="chasing" mirrored />
    <MovingGroup animatedProps={pupils}><PlumPupils /></MovingGroup>
    <MovingGroup animatedProps={lids}>
      <Path d="M-23-7Q-15 3-7-7M7-7Q15 3 23-7" fill="none" stroke={fur} strokeWidth={4} strokeLinecap="round" />
    </MovingGroup>
  </MovingGroup>;
}

export function OrbitFlight({ wide, progress }) {
  const planet = useAnimatedProps(() => {
    const t = progress.value * 4 * Math.PI;
    return pose(279 + 3 * Math.sin(t / 2), 79 - 5 * Math.sin(t), -21 + 4 * Math.sin(t), .98);
  });
  const plum = useAnimatedProps(() => {
    const t = progress.value * 4 * Math.PI;
    return pose(121 + 2 * Math.sin(t), 99 + 2 * Math.cos(t) - 3 * Math.sin(t), -8 - 1.5 * Math.sin(t), 1.045);
  });
  const tail = useAnimatedProps(() => pose(0, 0, 6 * Math.sin(progress.value * 6 * Math.PI)));
  const companion = useAnimatedProps(() => {
    const t = progress.value * 6 * Math.PI;
    return pose(190 + 3 * Math.sin(progress.value * 4 * Math.PI), 27 + 4 * Math.sin(t), 11 + 12 * Math.sin(t), .84);
  });
  const glints = useAnimatedProps(() => ({ opacity: .68 + .32 * Math.cos(progress.value * 8 * Math.PI) }));
  const rays = useAnimatedProps(() => ({ opacity: .65 + .35 * Math.cos(progress.value * 12 * Math.PI) }));

  const rx = 174;
  const ry = 58;
  return <Svg width="100%" height="100%" viewBox={wide ? '0 -14 360 218' : '0 0 360 190'}>
    <G transform={flightTransform}>
      <Meteor progress={progress} start={.12} x={4} y={6} color={mint} />
      <Meteor progress={progress} start={.65} x={217} y={6} color={gold} />
      <G transform="translate(178 98) rotate(-17)">
        <Ellipse rx={rx} ry={ry} fill="none" stroke="#E7D9FF" strokeWidth={1.4} opacity={.6} />
        <Circle cx={-rx} r={4.5} fill={pink} />
        <Circle cy={ry} r={3} fill={gold} />
      </G>
      <Path d="M7 99L25 92M10 107L19 103M296 153L344 135M321 153L338 147"
        stroke="#DAC8FF" strokeLinecap="round" strokeWidth={2} opacity={.55} />
      <Path d="M64 36L98 24M73 40L88 35" stroke={gold} strokeWidth={2.5} strokeLinecap="round" />
      <MovingGroup animatedProps={glints}>
        <Spark x={38} y={43} size={9} color={cream} />
        <Spark x={278} y={155} size={9} color={cream} />
        <Circle cx={123} cy={22} r={2} fill={cream} />
      </MovingGroup>
      {!wide && <Spark x={341} y={111} size={6} color={gold} />}
      <Circle cx={313} cy={134} r={2} fill={mint} />
      <Circle cx={234} cy={172} r={1.8} fill={cream} />
      <MovingGroup animatedProps={planet}>
        <OrbitPlanet />
      </MovingGroup>
      <MovingGroup animatedProps={plum}>
        <G transform="translate(-23 30)">
          <MovingGroup animatedProps={tail}>
            <Tail d="M0 0C-38 38-69 3-54-24" tip="translate(-54 -24) rotate(-14)" />
          </MovingGroup>
        </G>
        <Path fill={fur} d="M-30 28C-30 47-53 63-39 70Q-21 80-9 34M9 34C6 59 0 77 15 74Q31 71 29 28" />
        <Path d="M32 26Q54 25 69 3" fill="none" stroke={fur} strokeWidth={20} strokeLinecap="round" />
        <FlyingPlum progress={progress} />
        <Paw transform="translate(-32 34) rotate(24) scale(1.13)" />
        <G transform="translate(71 2) rotate(57) scale(1.06)">
          <OpenPaw />
        </G>
      </MovingGroup>
      <MovingGroup animatedProps={companion}>
        <Circle r={25} fill="#FFE9AF" opacity={.14} />
        <Star />
      </MovingGroup>
      <MovingGroup animatedProps={rays}>
        <Path d="M199 66L202 56M206 69L212 63" stroke={cream} strokeWidth={3} strokeLinecap="round" />
        <Spark x={35} y={178} size={6} color={mint} />
        <Spark x={227} y={12} size={7} color={mint} />
      </MovingGroup>
    </G>
  </Svg>;
}

export function IconArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 320 160">
    <Spark x={24} y={35} size={9} color={cream} />
    <Star transform="translate(196 28) rotate(10) scale(.76)" />
    <Spark x={288} y={37} size={5} color={cream} />
    <Spark x={299} y={122} size={7} color={cream} />
    <FloatingPlum transform="translate(92 77) rotate(-12) scale(.89)" expression="happy" />
    <Paw transform="translate(135 97) rotate(-28) scale(.87)" />
  </Svg>;
}

export function WeeklyPlanArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 216">
    <Spark x={23} y={48} size={9} color={cream} />
    <Spark x={315} y={158} size={7} color={cream} />
    <G transform="translate(94 57) rotate(-18)">
      <Rect x={-22} y={-22} width={44} height={41} rx={3} fill="#FFF0A6" />
      <Path d="M-11-25L13-25L10-15L-13-15Z" fill="#F68273" />
      <Path d="M-9 1L-3 8L11-5" stroke="#478F78" strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </G>
    <Path d="M248 39L258 26M257 44L268 40M241 36V27" stroke={cream} strokeWidth={4} strokeLinecap="round" />
    <G transform="translate(176 76) rotate(7)">
      <Tail d="M37 23Q104 68 98 0" tip="translate(98 0) rotate(-10)" />
      <Plum expression="focused" />
    </G>
    <G transform="translate(96 115) rotate(-6)">
      <Rect y={6} width={155} height={86} rx={10} fill="#B94369" />
      <Rect width={155} height={86} rx={10} fill={cream} />
      <Path d="M0 21V10Q0 0 10 0H145Q155 0 155 10V21Z" fill="#FF547E" />
      <Path d="M22-5V9M59-5V9M96-5V9M133-5V9" stroke="#432451" strokeWidth={7} strokeLinecap="round" />
      <Path d="M16 37H65M79 37H95M16 56H33M50 56H88" stroke="#F4D8CD" strokeLinecap="round" strokeWidth={10} />
      <Path d="M16 37H43M50 56H70" stroke="#3BB69F" strokeLinecap="round" strokeWidth={10} />
      <Star transform="translate(124 48) rotate(11)" />
    </G>
    <Path d="M204 103C201 87 235 78 236 102Q236 114 226 111Q221 118 215 112Q204 115 204 103" fill={paw} />
    <G transform="translate(74 80) rotate(-39)">
      <Rect x={-10} y={-15} width={20} height={107} rx={6} fill={gold} />
      <Path d="M1 0H10V92H1Z" fill="#FF932D" />
      <Path d="M-10-3V-14Q-10-23 0-23Q10-23 10-14V-3Z" fill={pink} />
      <Path d="M-10-5H10V4H-10Z" fill={cream} />
      <Path d="M-10 92H10L0 114Z" fill="#FFE5B1" />
      <Path d="M-4 105H4L0 114Z" fill={fur} />
    </G>
    <Path d="M126 97Q119 87 105 96Q83 111 96 119Q97 127 104 126Q111 138 129 113Z" fill={paw} />
  </Svg>;
}

export function ThemeArt({ accent, shade }) {
  return <Svg width="100%" height="100%" viewBox="-6 -6 352 144">
    <Spark x={282} y={88} size={7} color={cream} />
    <Path d="M223 16L221 8M216 22L207 18" fill="none" stroke={cream} strokeWidth={3} strokeLinecap="round" />
    <G transform="translate(143 58) rotate(-9) scale(.9)">
      <Tail d="M-24 31C-60 67-96 34-78 4" tip="translate(-78 4) rotate(18)" />
      <Plum expression="happy" />
      <Circle cx={-34} cy={-10} r={5} fill={accent} />
      <Circle cx={-40} cy={-16} r={2} fill={accent} />
    </G>
    <Path d="M174 95Q194 100 208 84" stroke={fur} strokeWidth={15} strokeLinecap="round" fill="none" />
    <G transform="translate(208 80) rotate(32)">
      <Rect x={-6} y={-36} width={12} height={80} rx={6} fill="#86487A" />
      <Rect x={-9} y={-42} width={18} height={18} rx={4} fill={cream} />
      <Path d="M-9-38C-22-54 1-58-2-76Q23-57 9-38Z" fill={accent} stroke={shade} strokeLinejoin="round" strokeWidth={2.6} />
      <Path d="M-6-45Q-9-50-3-56" stroke="white" strokeWidth={3} strokeLinecap="round" opacity={0.7} fill="none" />
      <Paw transform="translate(0 3) rotate(-56)" />
    </G>
    <Path d="M116 86L89 102" stroke={fur} strokeWidth={16} strokeLinecap="round" />
    <G transform="translate(119 114) rotate(18) scale(.8)">
      <Path d="M-46 8C-50-21-9-33 30-21C64-10 48 14 31 6C17-2 13 6 20 13C26 28-39 38-46 8Z" fill="#E79759" />
      <Path d="M-46 4C-50-25-9-37 30-25C64-14 48 10 31 2C17-6 13 2 20 9C26 24-39 34-46 4Z" fill={cream} />
      <Circle cx={-27} cy={-3} r={8} fill={pink} />
      <Circle cx={-7} cy={-14} r={8} fill={gold} />
      <Circle cx={14} cy={-16} r={8} fill={mint} />
      <Circle cx={34} cy={-10} r={7} fill={accent} />
      <Ellipse cx={-3} cy={6} rx={13} ry={8} fill={accent} />
      <Paw transform="translate(-45 1) rotate(33)" />
    </G>
    <Star transform="translate(278 25) rotate(16) scale(.78)" />
  </Svg>;
}

function HeadphonePlum({ expression }) {
  return <>
    <Path d="M-47-37C-38-80 38-80 47-37" stroke={fur} strokeWidth={11} fill="none" />
    <Path d="M-47-39C-38-82 38-82 47-39" stroke="#8373FC" strokeWidth={8} fill="none" />
    <Plum expression={expression} />
    {[1, -1].map(side => <G key={side} transform={`scale(${side} 1)`}>
      <Path fill={fur} d="M23-48Q38-64 50-63C65-63 64-27 56-16Q51-9 43-16L24-32Q16-39 23-48Z" />
      <Path fill="#5748AB" d="M24-49Q39-65 50-63C63-62 64-35 57-21Q54-14 46-19L25-36Q18-42 24-49Z" />
      <Path fill="#8978FF" d="M29-49Q40-61 50-61C60-60 60-36 55-26Q53-20 47-24L30-38Q23-44 29-49Z" />
      <Path fill="#C2B7FF" d="M36-44Q43-52 49-52Q54-51 51-34Q50-31 47-34L36-41Q34-42 36-44Z" />
      <Path fill="#FFA1AE" d="M39-43Q45-49 48-49Q50-48 49-36Z" />
    </G>)}
  </>;
}

export function FocusArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 190">
    <Spark x={33} y={45} size={9} color={cream} />
    <Spark x={313} y={144} size={7} color={cream} />
    <G transform="translate(146 97) rotate(-9)">
      <Tail d="M-26 36C-72 62-93 30-86 7" tip="translate(-86 7) rotate(15)" />
      <HeadphonePlum expression="resting" />
      <Paw transform="translate(-34 32) rotate(25)" />
      <Paw transform="translate(31 32) rotate(-22)" />
    </G>
    <G transform="translate(247 125) rotate(12)">
      <Rect x={-7} y={-48} width={14} height={15} fill="#ED7740" />
      <Rect x={-13} y={-53} width={26} height={10} rx={4} fill={pink} />
      <Circle r={39} fill={pink} />
      <Circle r={30} fill={cream} />
      <Path d="M0 0V-30A30 30 0 0 1 26 15Z" fill="#FF946F" />
      <Path d="M0-19V0L16 9" stroke={fur} strokeLinecap="round" strokeWidth={5} fill="none" />
      <Circle r={5} fill={fur} />
    </G>
    <Star transform="translate(260 59) rotate(12)" sleeping />
    <Path d="M229 38V21L244 17V30" stroke="#206B68" strokeWidth={3} fill="none" />
    <Ellipse cx={225} cy={38} rx={5} ry={4} fill="#206B68" />
    <Ellipse cx={240} cy={30} rx={5} ry={4} fill="#206B68" />
  </Svg>;
}

function DivingPlum() {
  return <>
    <Tail d="M103 98Q46 119 55 64" tip="translate(55 64) rotate(10) scale(.82)" />
    <G fill="none" stroke="#C5F8FF" strokeWidth={2.5}>
      <Circle cx={24} cy={33} r={10} />
      <Circle cx={39} cy={19} r={4} />
      <Circle cx={199} cy={30} r={6} />
    </G>
    <Star transform="translate(207 78) rotate(14) scale(.78)" />
    <G transform="translate(123 65) rotate(5) scale(.87)">
      <Plum expression="diving" />
    </G>
  </>;
}

function VinylPlum() {
  return <>
    <Tail d="M99 94Q47 115 47 65" tip="translate(47 65) rotate(-12) scale(.82)" />
    <G fill="#A23469" transform="translate(198 69) rotate(12)">
      <Path d="M0 13V-13L14-9V-2L4-5V13Z" />
      <Ellipse cx={-3} cy={13} rx={7} ry={5} />
    </G>
    <G transform="translate(120 69) rotate(-9) scale(.83)">
      <HeadphonePlum expression="wink" />
    </G>
    <Star transform="translate(197 29) rotate(16) scale(.77)" />
    <Spark x={24} y={66} size={9} color={cream} />
  </>;
}

function SpacePlum() {
  return <>
    <Circle cx={123} cy={67} r={61} fill="#B2EBF8" stroke="#7066CC" strokeWidth={4} />
    <Path d="M79 27Q90 14 108 11" stroke={cream} strokeLinecap="round" strokeWidth={5} fill="none" />
    <Path d="M173 39L195 14" stroke="#9081EB" strokeWidth={4} />
    <Circle cx={195} cy={14} r={7} fill={pink} />
    <G transform="translate(123 68) rotate(-6) scale(.79)">
      <Plum expression="focused" />
    </G>
    <Star transform="translate(55 81) rotate(-12) scale(.78)" />
    <Spark x={47} y={39} size={10} color={gold} />
    <Spark x={211} y={68} size={8} color={mint} />
  </>;
}

export function PicturePlum({ picture }) {
  return <Svg width="100%" height="100%" viewBox="0 -7 246 109" preserveAspectRatio="xMidYMax meet">
    {picture === 'vinyl' ? <VinylPlum /> : picture === 'flyingSaucer' ? <SpacePlum /> : <DivingPlum />}
  </Svg>;
}

export function PicturePaws() {
  return <Svg width="100%" height="100%" viewBox="0 0 110 26">
    <Ellipse cx={22} cy={18} rx={16} ry={7} fill="#090C25" opacity={0.35} />
    <Ellipse cx={88} cy={18} rx={16} ry={7} fill="#090C25" opacity={0.35} />
    <Paw transform="translate(22 13) rotate(6)" />
    <Paw transform="translate(88 13) rotate(-6)" />
  </Svg>;
}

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
      <Tail d="M-64 36C-61 70 71 71 62 18" tip="translate(62 18) rotate(-5) scale(.88)" />
      <Paw transform="translate(-22 42) rotate(12) scale(.87)" />
      <Paw transform="translate(0 43) rotate(-7) scale(.82)" />
      <Path d="M53-52H68L53-36H68M74-65H84L74-55H84" stroke="#6850BC" strokeWidth={4}
        fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </G>
    <Star transform="translate(97 112) rotate(-18) scale(.78)" sleeping />
  </Svg>;
}

function CardScene({ children }) {
  return <Svg width="100%" height="100%" viewBox="0 0 320 160">
    <Spark x={24} y={33} size={9} color={cream} />
    <Spark x={294} y={120} size={6} color={cream} />
    <Circle cx={278} cy={31} r={2.5} fill={cream} />
    <Circle cx={49} cy={130} r={2.5} fill={cream} />
    {children}
  </Svg>;
}

export function ReportArt() {
  return <CardScene>
    <FloatingPlum transform="translate(98 84) rotate(-13) scale(.9)" expression="winkRight" />
    <G transform="translate(139 31) rotate(6)">
      <Rect width={135} height={101} rx={12} y={5} fill="#6850BC" opacity={0.24} />
      <Rect width={135} height={101} rx={12} fill={cream} />
      {[22, 33, 25, 43, 33, 58, 70].map((height, i) => <G key={i}>
        <Rect x={14 + 16 * i} y={80 - height} width={11} height={height} rx={4}
          fill={i === 6 ? '#2ABCA6' : i === 5 ? pink : '#C8BAFF'} />
        <Circle cx={19 + 16 * i} cy={88} r={2} fill="#D9BBD4" />
      </G>)}
      <Path d="M17 34L34 23L54 32L76 13M65 13H76V24" fill="none" stroke="#8170FF"
        strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      <Star transform="translate(118 -2) rotate(9)" />
    </G>
    <Paw transform="translate(139 82) rotate(-20) scale(.87)" />
  </CardScene>;
}

export function CloudArt() {
  return <CardScene>
    <Path d="M64 117C12 111 23 55 63 53Q77-4 141 27C165-4 226 4 236 40C302 36 312 111 258 117Z"
      fill="white" opacity={0.66} />
    <FloatingPlum transform="translate(110 81) rotate(-10) scale(.91)" expression="winkRight" />
    <G transform="translate(155 32) rotate(8)">
      <Rect width={120} height={81} y={12} rx={10} fill="#FF983D" />
      <Rect width={64} height={70} x={12} y={-3} rx={6} fill="white" transform="rotate(-10 42 30)" />
      <Path d="M22 13L56 11M22 22L43 21M23 31L54 29" stroke="#B7A7FF" strokeWidth={4} strokeLinecap="round" />
      <G transform="translate(63 -4) rotate(6)">
        <Rect width={52} height={57} rx={5} fill={cream} />
        <Rect width={42} height={42} x={5} y={5} rx={3} fill={mint} />
        <Circle cx={36} cy={14} r={6} fill={cream} />
        <Path d="M5 38L19 19L29 29L37 23L47 34V47H5Z" fill="#28AE9A" />
      </G>
      <Rect width={128} height={54} x={-8} y={34} rx={9} fill={gold} />
      <Path d="M43 71C31 71 29 55 43 54Q53 37 66 54C80 52 83 71 71 71Z" fill="white" />
    </G>
    <Star transform="translate(259 35) rotate(16) scale(.76)" />
    <Paw transform="translate(146 93) rotate(-24) scale(.9)" />
  </CardScene>;
}

export function AssistantArt() {
  return <CardScene>
    <Path d="M45 32Q45 21 57 21H165Q188 21 188 42V58Q188 73 173 73H65L41 81L48 65Q45 62 45 54Z" fill="white" />
    {[70, 88, 106].map(x => <Circle key={x} cx={x} cy={46} r={5} fill="#8374F7" />)}
    <G transform="translate(218 85) rotate(8) scale(.9)">
      <Tail d="M20 30C77 65 87 28 83 0" tip="translate(83 0) rotate(-8)" />
      <Ellipse cx={-21} cy={48} rx={11} ry={21} fill={fur} />
      <Ellipse cx={21} cy={48} rx={11} ry={21} fill={fur} />
      <Plum expression="focused" />
      <Paw transform="translate(26 36) rotate(-20)" />
    </G>
    <G transform="translate(45 85) rotate(-6)">
      <Rect width={121} height={60} rx={13} fill="#483983" />
      {[18, 41].map((y, i) => <G key={y} transform={`translate(20 ${y})`}>
        <Circle r={8} fill={mint} />
        <Path d="M-4 0L-1 3L5-3" fill="none" stroke={fur} strokeWidth={2} strokeLinecap="round" />
        <Rect x={15} y={-3} width={i ? 48 : 66} height={6} rx={3} fill="white" />
      </G>)}
    </G>
    <Star transform="translate(152 43) rotate(-8) scale(.79)" />
    <Paw transform="translate(161 106) rotate(14) scale(.89)" />
    <Spark x={241} y={25} size={9} color={gold} />
  </CardScene>;
}

export function ScanArt() {
  return <CardScene>
    <FloatingPlum transform="translate(99 87) rotate(-11) scale(.9)" expression="happy" />
    <G transform="translate(160 16) rotate(6)">
      <Path d="M-10 12V-8H10M91-8H111V12M111 111V131H91M10 131H-10V111"
        stroke="white" strokeWidth={4} strokeLinecap="round" fill="none" />
      <Rect width={101} height={123} rx={8} fill={cream} />
      {[mint, '#BFB1FF', '#FF91AA', gold].map((color, i) => <G key={color} transform={`translate(12 ${18 + i * 26})`}>
        <Rect width={15} height={5} rx={2.5} fill="#9B8FD1" />
        <Rect x={21} y={-5} width={56} height={14} rx={4} fill={color} />
      </G>)}
      <Rect x={-12} y={55} width={128} height={4} rx={2} fill={pink} />
      <Circle cx={92} cy={107} r={19} fill="#1BB49B" />
      <Path d="M83 107L90 113L101 101" fill="none" stroke="white" strokeWidth={4} strokeLinecap="round" />
    </G>
    <Star transform="translate(267 45) rotate(14) scale(.73)" />
    <Paw transform="translate(150 92) rotate(-26) scale(.92)" />
  </CardScene>;
}
