import React from 'react';
import { Circle, G, Path, Rect } from 'react-native-svg';
import { Scene, Spark } from './Scene';

function Balloon({ transform, color, stripe }) {
  return <G transform={transform}>
    <Path d="M-10 51L-6 64M10 51L6 64" fill="none" stroke="#722F43" strokeWidth={2} />
    <Rect x={-7} y={62} width={14} height={10} rx={2} fill="#9D3632" />
    <Rect x={-8} y={62} width={16} height={3} rx={1} fill="#FFB743" />
    <Path d="M-8 53C-11 43 -32 32 -32 11C-32 -29 32 -29 32 11C32 32 11 43 8 53Z" fill={color} />
    <Path d="M-7 53C-10 40 -21 28 -21 10C-21 -26 21 -26 21 10C21 28 10 40 7 53Z" fill={stripe} />
    <Path d="M-3 53C-3 43 -8 31 -8 9C-8 -26 8 -26 8 9C8 31 3 43 3 53Z" fill={color} />
    <Path d="M-30 22Q-16 33 0 24Q16 33 30 22L26 30Q15 39 0 31Q-15 39 -26 30Z" fill="#FFE080" />
    <Rect x={-10} y={51} width={20} height={4} rx={2} fill="#964045" />
  </G>;
}

function Sail({ transform }) {
  return <G transform={transform}>
    <Path d="M0 0V-37" fill="none" stroke="#4B3146" strokeWidth={2} />
    <Rect x={-8} y={-36} width={7} height={23} rx={1} fill="#6C3C46" />
    <Path d="M-6 -33H-3M-6 -28H-3M-6 -23H-3M-6 -18H-3" fill="none" stroke="#FFDB95" strokeWidth={2} />
  </G>;
}

function Tulip({ transform, color }) {
  return <G transform={transform}>
    <Path d="M0 0V-17" fill="none" stroke="#19655D" strokeWidth={2} />
    <Path d="M0 -2Q-11 -6 -8 -12L0 -7Q5 -14 10 -12Q7 -4 0 -2" fill="#64C665" />
    <Path d="M0 -14Q-9 -14 -7 -27L-3 -23L0 -28L3 -23L7 -26Q9 -14 0 -14Z" fill={color} />
  </G>;
}

function BalloonRide({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={77} cy={56} r={28} fill="#FFCB80" />
    <G transform="translate(30 64) scale(1.1)">
      <Path d="M0 0Q1 -6 9 -6Q13 -15 22 -13Q30 -12 32 -6Q43 -8 47 0Z" fill="#FFF3C0" opacity={0.6} />
    </G>
    <G transform="translate(145 32) scale(0.86)">
      <Path d="M0 0Q1 -6 9 -6Q13 -15 22 -13Q30 -12 32 -6Q43 -8 47 0Z" fill="#FFF6D1" opacity={0.6} />
    </G>
    <Path d="M-4 105L43 71L55 77L81 57L100 81L131 76L183 45V102Z" fill="#BD5360" />
    <Path d="M-10 102L43 86L69 93L86 69L99 91L119 85L135 95L169 66L192 94V107Z" fill="#6A3559" />
    <Balloon transform="translate(50 32) scale(0.32)" color="#A93855" stripe="#FFBA68" />
    <Balloon transform="translate(121 24) scale(0.87)" color="#F63952" stripe="#FFF2CC" />
    <Spark x={84} y={16} size={4} />
    <Spark x={161} y={54} size={4} />
    <Spark x={27} y={51} size={3} />
    <Path d="M72 32H97 M67 37H82M143 64H168" fill="none" stroke="#FFDBB3" strokeWidth={1.5} opacity={0.8} />
  </Scene>;
}

function CableCar({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <G transform="translate(48 43) scale(1.5)">
      <Path d="M0 0Q1 -6 9 -6Q13 -15 22 -13Q30 -12 32 -6Q43 -8 47 0Z" fill="#CFEEFF" opacity={0.6} />
    </G>
    <G transform="translate(83 106) scale(1.02)">
      <Path d="M-62 0L0 -75L62 0Z" fill="#3561AA" />
      <Path d="M0 -75L0 0H-62Z" fill="#CEFBFF" opacity={0.32} />
      <Path d="M0 -75L23 -47L12 -50L6 -40L-5 -54L-20 -51Z" fill="#CEFBFF" />
    </G>
    <G transform="translate(175 104) scale(1.08)">
      <Path d="M-62 0L0 -75L62 0Z" fill="#295395" />
      <Path d="M0 -75L0 0H-62Z" fill="#E7FCFF" opacity={0.32} />
      <Path d="M0 -75L23 -47L12 -50L6 -40L-5 -54L-20 -51Z" fill="#E7FCFF" />
    </G>
    <G transform="translate(56 103) scale(0.67)">
      <Path d="M-62 0L0 -75L62 0Z" fill="#1A3867" />
      <Path d="M0 -75L0 0H-62Z" fill="#9DDDF3" opacity={0.32} />
      <Path d="M0 -75L23 -47L12 -50L6 -40L-5 -54L-20 -51Z" fill="#9DDDF3" />
    </G>
    <Path d="M-152 95L186 -3V-1ZM-152 89L186 -9V-7Z" fill="#232750" />
    <G transform="translate(115 15) rotate(-16)">
      <Rect x={-16} y={-4} width={32} height={8} rx={4} fill="#181F43" />
      <Circle cx={-11} cy={0} r={2} fill="#8DCADD" />
      <Circle cx={11} cy={0} r={2} fill="#8DCADD" />
    </G>
    <Path d="M115 16L108 25L114 36" fill="none" stroke="#262043" strokeWidth={4} />
    <Path d="M80 58L85 40Q86 35 93 35H135Q142 35 143 40L148 58Q149 76 140 82Q114 90 88 82Q79 75 80 58" fill="#C6274E" />
    <Rect x={82} y={57} width={64} height={20} rx={8} fill="#FA4E43" />
    <Rect x={87} y={33} width={54} height={6} rx={3} fill="#FC5C4D" />
    <Path d="M84 59L89 42H139L144 59Z" fill="#1A3662" />
    <Path d="M90 44H108L97 57H86ZM114 44H128L115 57H103ZM133 44H138L141 57H122Z" fill="#9FE6F5" />
    <Path d="M103 41L101 60M125 41L127 60" fill="none" stroke="#202D52" strokeWidth={3} />
    <Path d="M85 68H143" fill="none" stroke="#FFF5C9" strokeWidth={2.4} />
    <Circle cx={114} cy={68} r={6} fill="#FFC44D" />
    <Path d="M-1 109Q38 85 91 100Q132 105 188 71V112Z" fill="#AEDDF2" />
    <Spark x={62} y={17} size={4} />
    <Spark x={160} y={27} size={4} />
  </Scene>;
}

function ToriiGate({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={107} cy={43} r={32} fill="#FFDB94" />
    <Path d="M0 75Q49 63 67 38H77Q87 47 108 61L135 72Z" fill="#573759" />
    <Path d="M53 52L67 38H77L98 54L84 51L78 55L70 48L64 53L63 48Z" fill="#FFE3B6" />
    <G transform="translate(35 45) scale(0.63)">
      <Path d="M0 0Q1 -6 9 -6Q13 -15 22 -13Q30 -12 32 -6Q43 -8 47 0Z" fill="#FFE4B9" opacity={0.6} />
    </G>
    <Path d="M7 105Q51 67 100 70H185V106Z" fill="#72345E" />
    <Path d="M42 81L109 81M79 88H130 M101 94H168M138 76H154" fill="none" stroke="#ED7077" strokeWidth={2} />
    <G transform="translate(119 0)">
      <Path d="M-27 69L-31 102H-24L-20 69ZM19 69L24 99H30L26 69" fill="#F5675B" opacity={0.43} />
      <Path d="M-23 24L-27 78H-19L-15 24ZM15 24L19 78H27L23 24Z" fill="#E54432" />
      <Rect x={-37} y={38} width={74} height={5} rx={1} fill="#AB2635" />
      <Rect x={-3} y={26} width={6} height={13} rx={0} fill="#842136" />
      <Path d="M-44 21Q0 27 44 21L40 29H-40Z" fill="#D3322E" />
      <Path d="M-49 14Q0 24 49 14L43 22Q0 29 -43 22Z" fill="#321E39" />
      <Rect x={-29} y={68} width={12} height={10} rx={1} fill="#34203F" />
      <Rect x={17} y={68} width={12} height={10} rx={1} fill="#34203F" />
    </G>
    <G transform="translate(178 88) scale(0.93)">
      <Path d="M0 -60L-12 -36L-6 -38L-17 -20L-10 -22L-23 0H23L11 -22L17 -20L6 -38L12 -36Z" fill="#2A2346" />
    </G>
    <G transform="translate(42 98) scale(0.55)">
      <Path d="M0 -60L-12 -36L-6 -38L-17 -20L-10 -22L-23 0H23L11 -22L17 -20L6 -38L12 -36Z" fill="#442245" />
    </G>
    <G transform="translate(41 20) scale(0.84)">
      <Path d="M0 6Q6 4 9 9Q11 3 17 3M20 0Q24 -2 27 2Q28 -2 33 -3" fill="none" stroke="#FFF9EA" strokeWidth={1.65} opacity={0.9} />
    </G>
    <Path d="M66 57H100M72 62H88" fill="none" stroke="#FFC58B" strokeWidth={1.8} />
  </Scene>;
}

function Windmill({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <G transform="translate(35 39) scale(1.17)">
      <Path d="M0 0Q1 -6 9 -6Q13 -15 22 -13Q30 -12 32 -6Q43 -8 47 0Z" fill="#E3FFF8" opacity={0.6} />
    </G>
    <G transform="translate(135 28) scale(0.84)">
      <Path d="M0 0Q1 -6 9 -6Q13 -15 22 -13Q30 -12 32 -6Q43 -8 47 0Z" fill="#F5FFEF" opacity={0.6} />
    </G>
    <Circle cx={77} cy={51} r={19} fill="#FFE297" />
    <Path d="M-4 105Q38 60 96 66T184 45V106Z" fill="#79BD57" />
    <Path d="M44 103Q105 69 181 70V106Z" fill="#367957" />
    <Path d="M93 76L101 36H132L139 76Z" fill="#FFDE9D" />
    <Path d="M117 37H132L139 76H125Z" fill="#D18951" />
    <Path d="M94 36Q99 19 116 18Q132 19 139 36Z" fill="#CD4341" />
    <Rect x={110} y={61} width={10} height={14} rx={4} fill="#4F3340" />
    <Rect x={114} y={46} width={6} height={8} rx={2} fill="#415370" />
    <Sail transform="translate(116 36) rotate(36)" />
    <Sail transform="translate(116 36) rotate(126)" />
    <Sail transform="translate(116 36) rotate(216)" />
    <Sail transform="translate(116 36) rotate(306)" />
    <Circle cx={116} cy={36} r={4.5} fill="#FFA13F" />
    <Path d="M10 108L77 74H91L37 109ZM59 110L99 75H106L89 108Z" fill="#F58C38" />
    <Path d="M88 105L117 75H135L164 106Z" fill="#EE4062" />
    <Tulip transform="translate(45 104) scale(1.18)" color="#F25460" />
    <Tulip transform="translate(66 111) scale(1.18)" color="#FFB633" />
    <Tulip transform="translate(149 108) scale(1.6)" color="#FF7192" />
    <Tulip transform="translate(169 110) scale(1.1)" color="#FFCD37" />
    <G transform="translate(39 19) scale(0.78)">
      <Path d="M0 6Q6 4 9 9Q11 3 17 3M20 0Q24 -2 27 2Q28 -2 33 -3" fill="none" stroke="#FFF9EA" strokeWidth={1.65} opacity={0.9} />
    </G>
  </Scene>;
}

function Pyramids({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={80} cy={40} r={37} fill="#FFE79F" opacity={0.14} />
    <Circle cx={80} cy={40} r={28} fill="#FFE79F" opacity={0.14} />
    <Circle cx={80} cy={40} r={25} fill="#FFEDA1" />
    <G transform="translate(23 27) scale(0.81)">
      <Path d="M0 6Q6 4 9 9Q11 3 17 3M20 0Q24 -2 27 2Q28 -2 33 -3" fill="none" stroke="#FFF9EA" strokeWidth={1.65} opacity={0.9} />
    </G>
    <G transform="translate(32 84) scale(0.68)">
      <Path d="M0 0L53 -62L102 0Z" fill="#FFBB56" />
      <Path d="M53 -62L64 0H102Z" fill="#C76542" />
      <Path d="M23 -17H34M34 -27H42M42 -33H47" fill="none" stroke="#FFDF89" strokeWidth={2.5} />
    </G>
    <G transform="translate(73 81) scale(1.09)">
      <Path d="M0 0L53 -62L102 0Z" fill="#FFBB56" />
      <Path d="M53 -62L64 0H102Z" fill="#C76542" />
      <Path d="M23 -17H34M34 -27H42M42 -33H47" fill="none" stroke="#FFDF89" strokeWidth={2.5} />
    </G>
    <Path d="M-12 110Q52 72 93 74Q130 79 192 61V110Z" fill="#FFCB67" />
    <Path d="M36 105Q93 69 182 89V110Z" fill="#DA653A" />
    <G transform="translate(154 84) rotate(9)">
      <Path d="M0 2Q-9 -25 0 -46" fill="none" stroke="#542C3C" strokeWidth={5} />
      <Path fill="#412B41"
        d="M0 -46Q-16 -64 -32 -41Q-18 -48 -8 -42Q-28 -40 -23 -23Q-16 -34 -4 -40Q-4 -26 10 -19Q9 -36 3 -41Q18 -38 25 -25Q28 -45 6 -47Q21 -58 30 -48Q17 -67 1 -50Q0 -68 -18 -69Q-6 -56 0 -46Z" />
    </G>
    <Path d="M79 111Q135 73 193 76V113Z" fill="#91423C" />
    <Path d="M50 87L92 84M27 92L44 90" fill="none" stroke="#FFF4A6" strokeWidth={1.9} />
    <Spark x={111} y={14} size={4} color="#FFCE53" />
    <Spark x={36} y={54} size={4} />
    <Spark x={13} y={75} size={3} />
  </Scene>;
}

function SteamTrain({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={151} cy={43} r={32} fill="#FFCD89" />
    <Path d="M9 100L66 37L102 79L143 50L191 87V106Z" fill="#404873" />
    <G transform="translate(59 89) scale(0.78)">
      <Path d="M0 -60L-12 -36L-6 -38L-17 -20L-10 -22L-23 0H23L11 -22L17 -20L6 -38L12 -36Z" fill="#282F52" />
    </G>
    <G transform="translate(34 95) scale(0.46)">
      <Path d="M0 -60L-12 -36L-6 -38L-17 -20L-10 -22L-23 0H23L11 -22L17 -20L6 -38L12 -36Z" fill="#232A4E" />
    </G>
    <Path d="M28 107L37 78H185V112H164V96Q154 78 144 96V110H125V96Q115 78 105 96V110H86V96Q76 78 66 96V110Z" fill="#212644" />
    <Path d="M33 78H185" fill="none" stroke="#F59C75" strokeWidth={3} />
    <Path fill="#FFEBD1" opacity={0.73}
      d="M142 39C139 20 109 35 104 20Q91 22 78 18C58 17 55 29 26 23Q48 19 57 13Q72 5 88 9Q110 -3 119 11C136 5 152 23 142 39" />
    <Rect x={75} y={36} width={32} height={30} rx={2} fill="#CF3547" />
    <Rect x={71} y={32} width={39} height={6} rx={2} fill="#291F43" />
    <Rect x={80} y={42} width={8} height={11} rx={1} fill="#FFDB91" />
    <Rect x={93} y={42} width={8} height={11} rx={1} fill="#FFDB91" />
    <Rect x={103} y={46} width={49} height={20} rx={6} fill="#272346" />
    <Rect x={136} y={34} width={11} height={16} rx={1} fill="#322746" />
    <Rect x={133} y={31} width={17} height={5} rx={1} fill="#211E39" />
    <Rect x={114} y={39} width={12} height={10} rx={5} fill="#A34041" />
    <Rect x={108} y={46} width={6} height={19} rx={1} fill="#FB5B55" />
    <Rect x={134} y={46} width={5} height={19} rx={1} fill="#F9634D" />
    <Circle cx={153} cy={54} r={4} fill="#FFE38D" />
    <Rect x={70} y={62} width={86} height={6} rx={2} fill="#FD5647" />
    <Path d="M151 68L162 76H151Z" fill="#FF805F" />
    <G transform="translate(85 68) scale(1.05)">
      <Circle cx={0} cy={0} r={9} fill="#222743" />
      <Circle cx={0} cy={0} r={5} fill="#CC4053" />
      <Circle cx={0} cy={0} r={2} fill="#FFF3CD" />
    </G>
    <G transform="translate(109 68) scale(1.05)">
      <Circle cx={0} cy={0} r={9} fill="#222743" />
      <Circle cx={0} cy={0} r={5} fill="#CC4053" />
      <Circle cx={0} cy={0} r={2} fill="#FFF3CD" />
    </G>
    <G transform="translate(136 71) scale(0.82)">
      <Circle cx={0} cy={0} r={9} fill="#222743" />
      <Circle cx={0} cy={0} r={5} fill="#CC4053" />
      <Circle cx={0} cy={0} r={2} fill="#FFF3CD" />
    </G>
    <Path d="M85 68L109 68" fill="none" stroke="#FFB56D" strokeWidth={2.4} />
    <Spark x={27} y={46} size={4} />
    <Spark x={164} y={19} size={4} />
  </Scene>;
}

export const journeysIllustrations = {
  balloonRide: BalloonRide,
  cableCar: CableCar,
  toriiGate: ToriiGate,
  windmill: Windmill,
  pyramids: Pyramids,
  steamTrain: SteamTrain,
};
