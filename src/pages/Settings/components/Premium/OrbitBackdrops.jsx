import React from 'react';
import { Circle, Ellipse, G, Path } from 'react-native-svg';
import { Stars } from '../../../../components/ThemeLandscapeArt';
import { OrbitPlanet } from './OrbitIllustrations';

export { themeScenes } from '../../../../components/ThemeLandscapeArt';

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

export const pictureScenes = {
  jellyfish: { gradient: ['#62D6F0', '#8DA3FB', '#5060C2'], Backdrop: Ocean },
  vinyl: { gradient: ['#FFAF93', '#F878A3', '#BC3972'], Backdrop: Music },
  flyingSaucer: { gradient: ['#514CB7', '#A78DFE', '#CBB2FF'], Backdrop: Cosmos },
};
