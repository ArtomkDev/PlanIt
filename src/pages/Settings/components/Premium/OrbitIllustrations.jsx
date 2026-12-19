import React from 'react';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

const fur = '#332236';
const paw = '#503450';
const mint = '#6AE2C1';
const pink = '#F55182';
const cream = '#FFF9E9';
const gold = '#FFCE50';

function Spark({ x, y, size, color }) {
  return <Path fill={color} transform={`translate(${x} ${y}) scale(${size / 12})`}
    d="M0-12Q1-2 8 0Q1 2 0 12Q-1 2-8 0Q-1-2 0-12Z" />;
}

function Star({ transform, sleeping = false }) {
  return <G transform={transform}>
    <Path fill="#EE9047" d="M-20-4L20-4L13 7Q19 27 5 19L0 16L-9 20Q-17 22-13 8Z" />
    <Path fill={gold} d="M-6-10Q0-28 6-10L18-8Q25-6 18 0L11 6L13 15Q13 21 6 17L0 13L-9 17Q-16 20-13 10L-11 5L-19-2Q-24-9-15-9Z" />
    <Path d={sleeping ? 'M-8 0Q-6 3-4 0M4 0Q6 3 8 0' : 'M-6-2V1M6-2V1'} fill="none"
      stroke={fur} strokeLinecap="round" strokeWidth={3} />
    <Path d="M-12 4H-9M9 4H12" stroke="#F58159" strokeLinecap="round" strokeWidth={3} />
  </G>;
}

function Plum({ expression }) {
  const resting = expression === 'resting';
  const writing = expression === 'writing';
  const gaze = expression === 'happy' ? 5 : -5;
  return <>
    <Path fill={fur} d="M-48-11Q-61-56-48-54Q-39-55-23-41Q-4-49 20-42Q40-58 47-55Q56-53 48-15C66 24 39 53 0 53S-63 26-48-11Z" />
    <Path fill={pink} d="M-44-25Q-48-45-44-45Q-40-45-32-37ZM31-37Q44-49 44-44L42-26Z" />
    <Path d="M-13-45L-4-36L15-55" stroke={cream} strokeLinecap="round" strokeLinejoin="round" strokeWidth={8} fill="none" />
    <Ellipse cx={-14} cy={-9} rx={16} ry={21} fill={cream} transform="rotate(-8 -14 -9)" />
    <Ellipse cx={14} cy={-9} rx={16} ry={21} fill={cream} transform="rotate(8 14 -9)" />
    <Path d="M-44 1L-36 3M-43 9L-36 8M36 3L44 1M36 8L43 9" stroke="#FFC6D9" strokeLinecap="round" strokeWidth={2.5} />
    {resting || expression === 'wink'
      ? <Path d={resting ? 'M-23-7Q-15 3-7-7 M7-7Q15 3 23-7' : 'M-23-3Q-16-16-8-3'}
        stroke={fur} strokeWidth={4} strokeLinecap="round" fill="none" />
      : <Ellipse cx={-14 + gaze} cy={writing ? -1 : -10} rx={5.5} ry={9} fill={fur} />}
    {!resting && <Ellipse cx={14 + gaze} cy={writing ? -1 : -13} rx={5.5} ry={9} fill={fur} />}
    <Path d="M-31 13L-25 14M25 14L31 13" stroke="#E16E89" strokeWidth={4} strokeLinecap="round" />
    {resting || writing ? <>
      <Path d="M-8 17Q0 22 9 16Q7 25 4 20Q-5 23-8 17" fill={cream} />
      {writing && <Path d="M-6 20Q-12 33-1 30Q3 29 2 21Z" fill={pink} />}
    </> : <>
      <Path d="M-13 14Q-1 19 13 13Q11 34-1 34Q-11 33-13 14" fill="#1B103B" />
      <Path d="M-9 26Q-3 21 8 28Q-1 41-9 26" fill={pink} />
      <Path d="M3 16L10 14Q9 26 3 16" fill={cream} />
    </>}
  </>;
}

export function OrbitFlight() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 190">
    <Circle cx={182} cy={94} r={80} fill="#C64572" />
    <Path fill="#F97495" d="M103 106A80 80 0 0 1 252 56Q186 41 103 106Z" />
    <Path fill="#ED597E" d="M103 106Q186 41 252 56Q261 71 262 95Q188 84 122 147Q107 130 103 106Z" />
    <Path d="M103 83C-46 147 43 181 205 132S368 23 250 47" fill="none" stroke="#A6EFE1" opacity={0.56} strokeWidth={1.4} />
    <Path d="M41 103L78 88M44 112L63 104M55 80L73 76" stroke="#FFCE50" strokeWidth={2.5} strokeLinecap="round" />
    <Spark x={59} y={46} size={8} color={cream} />
    <Spark x={126} y={20} size={6} color={mint} />
    <Spark x={300} y={75} size={9} color={cream} />
    <Spark x={263} y={151} size={10} color={mint} />
    <Circle cx={54} cy={151} r={4} fill={pink} />
    <Circle cx={311} cy={99} r={2.8} fill={gold} />
    <G transform="translate(183 92) rotate(-13) scale(1.08)">
      <Path d="M23-27C-11-31-105 10-82 32" stroke="#35BBAD" strokeWidth={13} fill="none" />
      <Path d="M-17 36Q-21 82-36 71Q-42 62-34 30M12 37Q14 77 30 65Q38 62 31 35" fill={fur} />
      <Plum expression="wink" />
      <Path d="M-32 7Q-43 18-59 2Q-78-15-67-21Q-64-22-61-19Q-62-28-55-27Q-51-27-50-20Q-45-26-43-21L-42-10Z" fill={paw} />
      <Path d="M-82 32C-60 66 83 39 78-17" stroke={mint} strokeWidth={13} fill="none" strokeLinecap="round" />
      <Path d="M72-12C76-22 52-30 73-47Q71-41 77-40Q94-45 89-55C111-41 100-19 80-12Z" fill={pink} />
      <Path transform="translate(20 14)" d="M-5 20C-8-1 25-1 24 17Q22 29 14 25Q8 31 4 26Q-4 29-5 20" fill={paw} />
    </G>
    <Star transform="translate(91 72) rotate(-16)" />
  </Svg>;
}

export function WeeklyPlanArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 216">
    <Circle cx={177} cy={108} r={98} fill="#FFB18E" />
    <G transform="translate(94 57) rotate(-18)">
      <Rect x={-22} y={-22} width={44} height={41} rx={3} fill="#FFF0A6" />
      <Path d="M-11-25L13-25L10-15L-13-15Z" fill="#F68273" />
      <Path d="M-9 1L-3 8L11-5" stroke="#478F78" strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </G>
    <Path d="M248 39L258 26M257 44L268 40M241 36V27" stroke={cream} strokeWidth={4} strokeLinecap="round" />
    <G transform="translate(176 76) rotate(7)">
      <Path d="M37 23Q104 68 98 0" stroke={mint} strokeWidth={15} fill="none" />
      <Path d="M92 6C93-6 67-19 94-38L94-29Q106-31 107-43Q130-18 103 7Z" fill={pink} />
      <Plum expression="writing" />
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

export function ThemeArt({ accent }) {
  return <Svg width="100%" height="100%" viewBox="0 0 360 146">
    <Circle cx={168} cy={75} r={71} fill={accent} opacity={0.36} />
    <Path d="M87 105C117 26 191 82 251 37" stroke={fur} strokeWidth={36} opacity={0.25} strokeLinecap="round" fill="none" />
    <Path d="M87 101C117 22 191 78 251 33" stroke={accent} strokeWidth={36} strokeLinecap="round" fill="none" />
    <Path d="M86 100Q93 66 126 65M149 59Q198 59 221 47" fill="none" stroke={cream} strokeWidth={4} strokeLinecap="round" opacity={0.35} />
    <G transform="translate(166 77) rotate(12) scale(.92)">
      <Path d="M-36 21Q-108 65-87 6" stroke={mint} strokeWidth={14} fill="none" />
      <Path d="M-92 12Q-117-9-92-23Q-93-15-83-13L-80-19Q-66-8-83 13Z" fill={pink} />
      <Ellipse cx={-29} cy={50} rx={12} ry={17} fill={fur} transform="rotate(32 -29 50)" />
      <Ellipse cx={31} cy={49} rx={12} ry={17} fill={fur} transform="rotate(-41 31 49)" />
      <Plum expression="happy" />
      <Ellipse cx={-40} cy={27} rx={13} ry={18} fill={paw} transform="rotate(-52 -40 27)" />
    </G>
    <G transform="translate(255 31) rotate(25)">
      <Path d="M20 0H32Q37 0 37 6V23Q37 28 31 28H4Q0 28 0 33V63" stroke={cream} strokeWidth={5} fill="none" />
      <Rect x={-7} y={42} width={14} height={44} rx={7} fill={gold} />
      <Rect x={-26} y={-15} width={52} height={30} rx={8} fill={accent} />
      <Rect x={-21} y={-10} width={40} height={6} rx={3} fill={cream} opacity={0.38} />
      <Path d="M10 13H18V23Q14 32 10 23Z" fill={accent} />
      <Circle cx={14} cy={35} r={4} fill={accent} />
    </G>
    <Path d="M201 80Q211 103 242 88Q242 77 225 68Z" fill={fur} />
    <Path d="M222 80Q220 69 226 68Q229 61 235 65Q248 63 242 83Q235 98 222 80Z" fill={paw} />
    <Circle cx={208} cy={66} r={5} fill={accent} />
    <Circle cx={200} cy={72} r={2.5} fill={accent} />
    <G transform="translate(283 102) rotate(13)">
      <Star />
      <Path d="M-15-9Q-9-8-6-11Q0-28 6-11L17-8Q8-9 8-4Q7-1 4-5Q-3-10-15-9" fill={accent} />
    </G>
  </Svg>;
}

function HeadphonePlum({ expression }) {
  return <>
    <Path d="M-56-4C-58-88 56-88 56-4" stroke="#206B68" strokeWidth={14} fill="none" />
    <Path d="M-55-15C-51-89 49-89 55-15" stroke="#359988" strokeWidth={9} fill="none" />
    <Plum expression={expression} />
    <Rect x={-63} y={-17} width={22} height={46} rx={11} fill="#206B68" />
    <Rect x={-67} y={-16} width={17} height={42} rx={8} fill={mint} />
    <Rect x={41} y={-17} width={22} height={46} rx={11} fill="#206B68" />
    <Rect x={50} y={-16} width={17} height={42} rx={8} fill={mint} />
  </>;
}

export function FocusArt() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 190">
    <Circle cx={173} cy={91} r={87} fill="#BFF3E0" />
    <Ellipse cx={186} cy={161} rx={108} ry={11} fill="#57BBAF" />
    <Path d="M55 75Q44 94 56 111M41 65Q23 97 43 121M291 67Q302 82 298 97M302 57Q317 72 314 100"
      stroke="#E2FFF2" fill="none" strokeWidth={4} strokeLinecap="round" />
    <Path d="M175 126C97 176 77 130 87 98" stroke={mint} strokeWidth={16} fill="none" />
    <Path d="M80 105Q53 76 85 58L85 69Q96 67 102 53Q120 87 93 104Z" fill={pink} />
    <G transform="translate(164 90) rotate(-9)">
      <HeadphonePlum expression="resting" />
      <Ellipse cx={-26} cy={50} rx={24} ry={13} fill={fur} transform="rotate(-20 -26 50)" />
      <Ellipse cx={15} cy={50} rx={24} ry={13} fill={paw} transform="rotate(17 15 50)" />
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
    <Path fill="#83DFEE" d="M44 108C51 14 184-7 202 108Z" />
    <G fill="none" stroke="#54CFE4" strokeWidth={2.5}>
      <Circle cx={47} cy={46} r={10} />
      <Circle cx={60} cy={26} r={4} />
      <Circle cx={199} cy={30} r={6} />
    </G>
    <Star transform="translate(49 83) rotate(-19) scale(.78)" />
    <G transform="translate(123 65) rotate(5) scale(.87)">
      <Plum expression="happy" />
      <Path d="M-53-11H53" stroke="#247D86" strokeWidth={10} />
      <Rect x={-39} y={-34} width={78} height={48} rx={19} fill="#BFFBFA" stroke="#247D86" strokeWidth={5} />
      <Ellipse cx={-11} cy={-10} rx={6} ry={10} fill={fur} />
      <Ellipse cx={17} cy={-10} rx={6} ry={10} fill={fur} />
      <Path d="M-31-13Q-30-24-21-25M24 5L31-3" stroke={cream} strokeLinecap="round" strokeWidth={5} fill="none" />
      <Path d="M12 23Q61 43 61 10V-47" fill="none" stroke="#FF994B" strokeWidth={9} />
      <Rect x={54} y={-53} width={14} height={14} rx={3} fill={pink} />
      <Rect x={-9} y={19} width={26} height={10} rx={5} fill={gold} />
    </G>
  </>;
}

function VinylPlum() {
  return <>
    <Path fill="#FFA1AE" d="M44 108C58-3 192 14 202 108Z" />
    <Path d="M37 59V32L59 26V50M198 78V55L210 60" stroke={pink} strokeWidth={4} fill="none" strokeLinejoin="round" />
    <Path fill={pink} d="M36 31L61 24V34L36 41Z" />
    <G fill={pink} transform="rotate(-14 36 59)">
      <Ellipse cx={31} cy={59} rx={8} ry={6} />
      <Ellipse cx={55} cy={56} rx={8} ry={6} />
    </G>
    <Ellipse cx={193} cy={78} rx={8} ry={6} fill={pink} />
    <G transform="translate(120 67) rotate(-9) scale(.85)">
      <HeadphonePlum expression="wink" />
    </G>
    <Star transform="translate(182 30) rotate(16) scale(.77)" />
    <Spark x={49} y={87} size={10} color={gold} />
  </>;
}

function SpacePlum() {
  return <>
    <Ellipse cx={123} cy={65} rx={94} ry={17} transform="rotate(-14 123 65)" fill="none" stroke="#A790FA" strokeWidth={3} />
    <Path d="M80 108A61 61 0 1 1 166 108" fill="#BBB1FA" stroke="#9081EB" strokeWidth={4} />
    <Path d="M79 27Q90 14 108 11" stroke={cream} strokeLinecap="round" strokeWidth={5} fill="none" />
    <Path d="M173 39L195 14" stroke="#9081EB" strokeWidth={4} />
    <Circle cx={195} cy={14} r={7} fill={pink} />
    <G transform="translate(123 68) rotate(-6) scale(.79)">
      <Plum expression="writing" />
    </G>
    <Star transform="translate(55 87) rotate(-12) scale(.78)" />
    <Spark x={47} y={39} size={10} color={gold} />
    <Spark x={211} y={68} size={8} color={mint} />
  </>;
}

export function PicturePlum({ picture }) {
  return <Svg width="100%" height="100%" viewBox="0 0 246 120" preserveAspectRatio="xMidYMax meet">
    {picture === 'vinyl' ? <VinylPlum /> : picture === 'flyingSaucer' ? <SpacePlum /> : <DivingPlum />}
    <Path fill={paw} d="M78 109C78 93 106 92 106 108Q106 119 98 115Q93 121 88 116Q79 119 78 109Z
      M140 108C140 92 168 93 168 109Q167 119 158 116Q153 121 148 115Q140 119 140 108Z" />
  </Svg>;
}

export function SleepingPlum() {
  return <Svg width="100%" height="100%" viewBox="0 0 360 180">
    <Ellipse cx={180} cy={150} rx={116} ry={12} fill="#378F87" opacity={0.22} />
    <Path d="M78 124C66 84 106 20 174 16C240 12 284 55 282 107Q274 155 180 151Z" fill="#9FDFD4" />
    <Path d="M270 17A21 21 0 1 0 294 45Q266 46 270 17" fill={gold} />
    <Spark x={60} y={72} size={10} color={pink} />
    <Spark x={88} y={38} size={6} color="#38B99E" />
    <Spark x={302} y={91} size={8} color="#38B99E" />
    <Circle cx={315} cy={74} r={3} fill={gold} />
    <Path d="M138 96C143 46 197 26 239 55C278 82 274 139 216 146L140 141Z" fill={paw} />
    <Path d="M225 133C198 126 199 76 237 76C273 76 274 126 243 137Z" fill={fur} />
    <G transform="translate(143 98) rotate(-16) scale(1.07 .96)">
      <Plum expression="resting" />
    </G>
    <Path d="M264 90C266 136 201 139 151 124L125 151C194 170 290 157 264 90Z" fill="#3AB79E" />
    <Path d="M264 90C262 130 201 133 151 124L135 148C199 163 281 152 264 90Z" fill={mint} />
    <Path d="M172 139C155 117 125 132 101 115Q87 106 87 94Q73 108 81 121Q70 119 64 110C66 151 119 162 172 151L158 145Z" fill={pink} />
    <Path d="M82 134Q105 145 134 144Q93 153 82 134" fill="#FF8AAB" />
    <Star transform="translate(207 115) rotate(14) scale(.87)" sleeping />
    <Path d="M103 118C101 100 129 101 129 118Q130 128 122 127Q117 132 112 127Q103 127 103 118
      M151 131C149 113 179 110 180 128Q181 138 172 137Q167 142 161 138Q152 140 151 131" fill={paw} />
  </Svg>;
}
