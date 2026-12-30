import React from 'react';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { premiumThemes } from '../../../../config/themes';
import { pictureScenes, themeScenes } from './OrbitBackdrops';
import { cream, fur, gold, mint, OpenPaw, Paw, pink, Plum, Spark, Star, Tail } from './OrbitIllustrations';

// Draw the shoulder, wrist and paw in the same local coordinates as the body.
function Reach({ x, y, angle, open = false }) {
  const side = Math.sign(x);
  return <>
    <Path d={`M${side * 32} 24Q${side * 51} ${Math.max(27, y + 6)} ${x} ${y}`}
      stroke={fur} strokeWidth={19} strokeLinecap="round" fill="none" />
    <G transform={`translate(${x} ${y}) rotate(${angle})`}>
      {open ? <OpenPaw /> : <Paw />}
    </G>
  </>;
}

function PlumLegs() {
  return <Path fill={fur} d="M-29 32C-30 49-40 67-26 70Q-11 74-9 41M9 40Q14 70 28 66Q41 62 29 32" />;
}

function FloatingPlum({ transform, expression, children }) {
  return <G transform={transform}>
    <Tail d="M-24 32C-62 70-83 38-78 9" tip="translate(-78 9) rotate(10) scale(.86)" />
    <PlumLegs />
    <Plum expression={expression} />
    <Paw transform="translate(-30 31) rotate(28)" />
    {children}
  </G>;
}

function IconArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 320 160">
    <Spark x={24} y={35} size={9} color={cream} />
    <Star transform="translate(196 28) rotate(10) scale(.76)" />
    <Spark x={288} y={37} size={5} color={cream} />
    <Spark x={299} y={122} size={7} color={cream} />
    <FloatingPlum transform="translate(90 77) rotate(-7) scale(.89)" expression="happy">
      <Reach x={56} y={20} angle={-25} />
    </FloatingPlum>
  </Svg>;
}

function WeeklyPlanArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 216">
    <Spark x={23} y={48} size={9} color={cream} />
    <Spark x={315} y={158} size={7} color={cream} />
    <G transform="translate(94 57) rotate(-18)">
      <Rect x={-22} y={-22} width={44} height={41} rx={3} fill="#FFF0A6" />
      <Path d="M-11-25L13-25L10-15L-13-15Z" fill="#F68273" />
      <Path d="M-9 1L-3 8L11-5" stroke="#478F78" strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </G>
    <Path d="M248 39L258 26M257 44L268 40M241 36V27" stroke={cream} strokeWidth={4} strokeLinecap="round" />
    <Path d="M142 91Q127 113 110 107M204 90Q215 103 225 106" stroke={fur} strokeWidth={19} strokeLinecap="round" fill="none" />
    <G transform="translate(176 70) rotate(5)">
      <Tail d="M37 23Q104 68 98 0" tip="translate(98 0) rotate(-5)" />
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
    <Paw transform="translate(225 106) rotate(-6) scale(1.06)" />
    <G transform="translate(74 80) rotate(-39)">
      <Rect x={-10} y={-15} width={20} height={107} rx={6} fill={gold} />
      <Path d="M1 0H10V92H1Z" fill="#FF932D" />
      <Path d="M-10-3V-14Q-10-23 0-23Q10-23 10-14V-3Z" fill={pink} />
      <Path d="M-10-5H10V4H-10Z" fill={cream} />
      <Path d="M-10 92H10L0 114Z" fill="#FFE5B1" />
      <Path d="M-4 105H4L0 114Z" fill={fur} />
    </G>
    <Paw transform="translate(108 108) rotate(-39) scale(1.18)" />
  </Svg>;
}

function ThemeArt({ accent, shade }) {
  return <Svg width="100%" height="100%" viewBox="-6 -6 352 144">
    <Spark x={282} y={88} size={7} color={cream} />
    <Path d="M223 16L221 8M216 22L207 18" fill="none" stroke={cream} strokeWidth={3} strokeLinecap="round" />
    <G transform="translate(143 58) rotate(-9) scale(.9)">
      <Tail d="M-24 31C-60 67-88 34-78 4" tip="translate(-78 4) rotate(18)" />
      <Plum expression="happy" />
      <Circle cx={-34} cy={-10} r={5} fill={accent} />
      <Circle cx={-40} cy={-16} r={2} fill={accent} />
    </G>
    <Path d="M168 84Q188 107 207 83" stroke={fur} strokeWidth={15} strokeLinecap="round" fill="none" />
    <G transform="translate(208 80) rotate(32)">
      <Rect x={-6} y={-36} width={12} height={80} rx={6} fill="#86487A" />
      <Rect x={-9} y={-42} width={18} height={18} rx={4} fill={cream} />
      <Path d="M-9-38C-22-54 1-58-2-76Q23-57 9-38Z" fill={accent} stroke={shade} strokeLinejoin="round" strokeWidth={2.6} />
      <Path d="M-6-45Q-9-50-3-56" stroke="white" strokeWidth={3} strokeLinecap="round" opacity={0.7} fill="none" />
      <Paw transform="translate(0 3) rotate(-56)" />
    </G>
    <Path d="M116 86L85 104" stroke={fur} strokeWidth={16} strokeLinecap="round" />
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

function FocusArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 190">
    <Spark x={33} y={45} size={9} color={cream} />
    <Spark x={313} y={144} size={7} color={cream} />
    <G transform="translate(143 94) rotate(-6)">
      <Tail d="M-26 36C-72 62-93 30-86 7" tip="translate(-86 7) rotate(15)" />
      <PlumLegs />
      <HeadphonePlum expression="resting" />
      <Path d="M-32 24Q-47 26-39 37M32 24Q47 26 39 37" stroke={fur} strokeWidth={17} strokeLinecap="round" fill="none" />
      <Paw transform="translate(-39 37) rotate(20) scale(.88)" />
      <Paw transform="translate(39 37) rotate(-20) scale(.88)" />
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
      <Circle cx={195} cy={17} r={4} />
      <Circle cx={207} cy={29} r={7} />
    </G>
    <Star transform="translate(207 78) rotate(14) scale(.78)" />
    <G transform="translate(123 58) rotate(-3) scale(.88)">
      <Plum expression="diving" />
    </G>
  </>;
}

function VinylPlum() {
  return <>
    <Tail d="M99 94Q47 115 47 65" tip="translate(47 65) scale(.82)" />
    <G fill="#A23469" transform="translate(198 69) rotate(12)">
      <Path d="M0 13V-13L14-9V-2L4-5V13Z" />
      <Ellipse cx={-3} cy={13} rx={7} ry={5} />
    </G>
    <G transform="translate(123 61) rotate(-6) scale(.84)">
      <HeadphonePlum expression="joy" />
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

function PicturePlum({ picture }) {
  return <Svg width="100%" height="100%" viewBox="0 -7 246 109" preserveAspectRatio="xMidYMax meet">
    <Path d="M94 82Q93 98 100 104M152 82Q153 98 146 104" stroke={fur} strokeWidth={18} strokeLinecap="round" fill="none" />
    {picture === 'vinyl' ? <VinylPlum /> : picture === 'flyingSaucer' ? <SpacePlum /> : <DivingPlum />}
  </Svg>;
}

function PicturePaws() {
  return <Svg width="100%" height="100%" viewBox="0 0 110 26">
    <Ellipse cx={22} cy={18} rx={16} ry={7} fill="#090C25" opacity={0.35} />
    <Ellipse cx={88} cy={18} rx={16} ry={7} fill="#090C25" opacity={0.35} />
    <Paw transform="translate(22 13) rotate(6)" />
    <Paw transform="translate(88 13) rotate(-6)" />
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

function ReportArt() {
  return <CardScene>
    <G transform="translate(162 28) rotate(5)">
      <Rect width={135} height={101} rx={12} y={5} fill="#6850BC" opacity={0.24} />
      <Rect width={135} height={101} rx={12} fill={cream} />
      {[22, 33, 25, 43, 33, 58, 70].map((height, i) => <G key={i}>
        <Rect x={14 + 16 * i} y={80 - height} width={11} height={height} rx={4}
          fill={i === 6 ? '#2ABCA6' : i === 5 ? pink : '#C8BAFF'} />
        <Circle cx={19 + 16 * i} cy={88} r={2} fill="#D9BBD4" />
      </G>)}
      <Path d="M17 34L34 23L54 32L76 13M65 13H76V24" fill="none" stroke="#8170FF"
        strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      <Star transform="translate(118 4) rotate(9)" />
    </G>
    <FloatingPlum transform="translate(91 84) rotate(-7) scale(.9)" expression="presenting">
      <Reach x={75} y={-5} angle={42} open />
    </FloatingPlum>
  </CardScene>;
}

function CloudArt() {
  return <CardScene>
    <Path d="M64 117C12 111 23 55 63 53Q77-4 141 27C165-4 226 4 236 40C302 36 312 111 258 117Z"
      fill="white" opacity={0.66} />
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
    <FloatingPlum transform="translate(97 77) rotate(-6) scale(.91)" expression="reading">
      <Reach x={58} y={27} angle={-21} />
    </FloatingPlum>
  </CardScene>;
}

function AssistantArt() {
  return <CardScene>
    <Path d="M45 32Q45 21 57 21H165Q188 21 188 42V58Q188 73 173 73H65L41 81L48 65Q45 62 45 54Z" fill="white" />
    {[70, 88, 106].map(x => <Circle key={x} cx={x} cy={46} r={5} fill="#8374F7" />)}
    <G transform="translate(45 85) rotate(-6)">
      <Rect width={121} height={60} rx={13} fill="#483983" />
      {[18, 41].map((y, i) => <G key={y} transform={`translate(20 ${y})`}>
        <Circle r={8} fill={mint} />
        <Path d="M-4 0L-1 3L5-3" fill="none" stroke={fur} strokeWidth={2} strokeLinecap="round" />
        <Rect x={15} y={-3} width={i ? 48 : 66} height={6} rx={3} fill="white" />
      </G>)}
    </G>
    <G transform="translate(220 81) rotate(8) scale(.9)">
      <Tail d="M20 30C77 65 87 28 83 0" tip="translate(83 0) rotate(-8)" />
      <Ellipse cx={-21} cy={48} rx={11} ry={21} fill={fur} />
      <Ellipse cx={21} cy={48} rx={11} ry={21} fill={fur} />
      <Plum expression="focused" />
      <Paw transform="translate(28 33) rotate(-20)" />
      <Reach x={-68} y={34} angle={23} />
    </G>
    <Star transform="translate(152 43) rotate(-8) scale(.79)" />
    <Spark x={241} y={25} size={9} color={gold} />
  </CardScene>;
}

function ScanArt() {
  return <CardScene>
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
    <FloatingPlum transform="translate(98 80) rotate(3) scale(.9)" expression="reading">
      <Reach x={65} y={19} angle={-32} />
    </FloatingPlum>
  </CardScene>;
}

// Web draws these scenes. The native apps bundle them as images, so run npm run orbit:generate after a change.
export const orbitScenes = {
  icons: IconArt,
  plan: WeeklyPlanArt,
  focus: FocusArt,
  report: ReportArt,
  cloud: CloudArt,
  assistant: AssistantArt,
  scan: ScanArt,
  paws: PicturePaws,
  ...Object.fromEntries(Object.keys(themeScenes).map(id => {
    const { accent, surface } = premiumThemes[id];
    return ['theme-' + id, () => <ThemeArt accent={accent} shade={surface.backgroundColor2} />];
  })),
  ...Object.fromEntries(Object.keys(pictureScenes).map(id => (
    ['picture-' + id, () => <PicturePlum picture={id} />]
  ))),
};

// The app icons under Plum's paw, in per cent of the 2:1 card.
export const featuredIcons = [
  { id: 'jade', left: 42, top: 29, width: 22, height: 44, angle: -14 },
  { id: 'fuji', left: 68, top: 29, width: 22, height: 44, angle: 14 },
  { id: 'prism', left: 54, top: 36, width: 25, height: 50, angle: 0 },
];
