import React from 'react';
import { Circle, Ellipse, G, Path } from 'react-native-svg';
import { OrbitPlanet } from './OrbitIllustrations';

function Blossom({ transform }) {
  return <G transform={transform}>
    {[0, 72, 144, 216, 288].map(angle => <Path key={angle} transform={`rotate(${angle})`}
      d="M0 1C-9-2-11-12-3-15L0-12L3-15C11-12 9-2 0 1Z" fill="#FFF0EB" />)}
    <Circle r={4} fill="#FFAC79" />
  </G>;
}

function Sakura() {
  return <>
    <Path d="M0 70Q38 51 60 76Q94 71 103 109L183 160H0ZM320 51Q284 31 277 66Q242 62 235 109L143 160H320Z"
      fill="#FFBAD1" />
    <Path d="M0 111Q24 83 53 109Q73 84 119 132H207Q248 90 278 112Q295 90 320 95V160H0Z" fill="#F789AE" />
    <Blossom transform="translate(25 91) rotate(-22)" />
    <Blossom transform="translate(43 106) scale(.65)" />
    <Blossom transform="translate(302 57) rotate(20) scale(1.25)" />
    <Blossom transform="translate(285 76) scale(.6)" />
    <Path d="M47 24Q63 21 58 34Q48 35 47 24M266 96Q273 84 280 91Q276 101 266 96M271 17Q284 6 286 14Q282 21 271 17" fill="#FFF0EB" />
  </>;
}

function Linen() {
  return <>
    <Circle cx={54} cy={45} r={24} fill="#FFF1BB" />
    <Path d="M0 68Q59 28 126 78L185 98Q273 27 320 46V160H0Z" fill="#F2AF6F" />
    <Path d="M0 76C82 66 123 127 203 100S294 73 320 77V160H0Z" fill="#FFDE9E" />
    <Path d="M0 132C59 85 121 91 187 131Q280 81 320 101V160H0Z" fill="#D98652" />
    <Path d="M278 37Q286 33 290 39Q292 31 301 31M265 20Q271 17 274 21Q276 16 281 16"
      fill="none" stroke="#AC5D42" strokeLinecap="round" strokeWidth={2.5} />
  </>;
}

function Lagoon() {
  return <>
    <Path d="M0 52Q26 66 53 54T107 54T161 54T215 54T269 54T323 54V160H0Z" fill="#FFFDEE" />
    <Path d="M0 57Q26 71 53 59T107 59T161 59T215 59T269 59T323 59V160H0Z" fill="#66D7CC" />
    <Path d="M0 84Q48 66 95 88T194 87T279 82L320 74V160H0Z" fill="#20B4B9" />
    <Path d="M0 117Q36 87 91 119T215 122Q280 96 320 104V160H0Z" fill="#1396AF" />
    <Path d="M21 73H41M48 78H57M270 92H290M297 89H301M255 69H271" stroke="#C0FFF3" strokeWidth={3} strokeLinecap="round" />
    <Circle cx={287} cy={28} r={15} fill="#FFF8C7" />
  </>;
}

function Fir({ x, y, scale }) {
  return <Path transform={`translate(${x} ${y}) scale(${scale})`}
    d="M0 0L-14 28H-8L-21 50H-12L-29 76H29L12 50H21L8 28H14Z" />;
}

function Pine() {
  return <>
    <Path d="M0 62L61 24L136 85L208 64L260 19L320 55V160H0Z" fill="#5AB197" />
    <Path d="M0 86Q51 43 113 84T216 82T320 65V160H0Z" fill="#389782" />
    <G fill="#237D70">
      <Fir x={38} y={55} scale={1.1} />
      <Fir x={69} y={79} scale={0.8} />
      <Fir x={269} y={65} scale={1} />
      <Fir x={288} y={79} scale={0.85} />
    </G>
    <G fill="#155855">
      <Fir x={7} y={32} scale={1.8} />
      <Fir x={52} y={92} scale={1} />
      <Fir x={315} y={35} scale={1.75} />
      <Fir x={270} y={94} scale={0.95} />
    </G>
    <Path fill="#155855" d="M0 122Q64 100 154 138Q247 104 320 118V160H0Z" />
  </>;
}

function Stars() {
  return <G fill="#FFF5DA">
    <Circle cx={23} cy={23} r={1.6} />
    <Circle cx={51} cy={71} r={2} />
    <Circle cx={78} cy={39} r={1.3} />
    <Circle cx={261} cy={58} r={1.5} />
    <Circle cx={286} cy={88} r={2} />
    <Circle cx={306} cy={22} r={1.5} />
    <Path d="M40 37L42 43L48 45L42 47L40 53L38 47L32 45L38 43ZM287 38L289 43L294 45L289 47L287 53L285 47L280 45L285 43Z" />
  </G>;
}

function Midnight() {
  return <>
    <Stars />
    <Path d="M62 13A16 16 0 1 0 82 32Q61 33 62 13" fill="#FFEBA9" />
    <Path d="M0 78L40 57L97 103L159 113L239 93L278 63L320 82V160H0Z" fill="#6964CB" />
    <Path d="M0 85Q53 82 110 121Q226 121 320 74V160H0Z" fill="#484591" />
    <Path d="M0 112Q55 106 147 143Q251 112 320 107V160H0Z" fill="#303067" />
  </>;
}

function Ocean() {
  return <>
    <Path d="M67 0H135L37 160H0ZM163 0H189L94 160H57ZM263 0H320L236 160H152Z" fill="#CFFBFF" opacity={0.19} />
    <Path d="M0 113Q33 89 79 119L202 137Q277 85 320 98V160H0Z" fill="#5265C4" />
    <Path d="M0 139Q44 112 109 144L200 155Q278 119 320 125V160H0Z" fill="#354B9D" />
    <G stroke="#CAFAFF" strokeWidth={1.7} fill="none">
      <Circle cx={33} cy={77} r={7} />
      <Circle cx={48} cy={52} r={3.5} />
      <Circle cx={286} cy={39} r={11} />
      <Circle cx={298} cy={64} r={4} />
    </G>
  </>;
}

function Music() {
  return <>
    <G fill="#B92563" opacity={0.33}>
      <Circle cx={0} cy={131} r={80} />
      <Circle cx={330} cy={85} r={74} />
    </G>
    <G fill="none" stroke="#FFCFD8" opacity={0.44} strokeWidth={2}>
      {[49, 58, 67].map(r => <G key={r}>
        <Circle cy={131} r={r} />
        <Circle cx={330} cy={85} r={r} />
      </G>)}
    </G>
    <G fill="#FFF1BC" transform="translate(35 29) rotate(-11)">
      <Path d="M0 21V0H22V21H18V7H4V21Z" />
      <Ellipse cx={-2} cy={21} rx={6} ry={4.5} />
      <Ellipse cx={16} cy={21} rx={6} ry={4.5} />
    </G>
  </>;
}

function Cosmos() {
  return <>
    <Stars />
    <G transform="translate(44 75) rotate(21) scale(-.45 .45)">
      <OrbitPlanet />
    </G>
    <Path d="M0 130Q12 92 38 112Q71 105 89 160H0ZM228 160Q244 104 273 109Q302 84 320 101V160Z" fill="#9881F3" />
    <Path d="M0 136Q30 112 69 160H0ZM259 160Q265 110 302 127Q309 116 320 116V160Z" fill="#5B54BB" />
  </>;
}

export const themeScenes = {
  sakura: { gradient: ['#FF91B4', '#FFE1CF'], Backdrop: Sakura },
  linen: { gradient: ['#FFB95E', '#FFEAB6'], Backdrop: Linen },
  lagoon: { gradient: ['#48BDF6', '#C5FFF0'], Backdrop: Lagoon },
  pine: { gradient: ['#359981', '#BFE8AD'], Backdrop: Pine },
  midnight: { gradient: ['#484390', '#B499FC', '#FFB5CA'], Backdrop: Midnight },
};

export const pictureScenes = {
  jellyfish: { gradient: ['#62D6F0', '#8DA3FB', '#5060C2'], Backdrop: Ocean },
  vinyl: { gradient: ['#FFAF93', '#F878A3', '#BC3972'], Backdrop: Music },
  flyingSaucer: { gradient: ['#514CB7', '#A78DFE', '#CBB2FF'], Backdrop: Cosmos },
};
