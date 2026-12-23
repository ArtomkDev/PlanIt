import React from 'react';
import { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { Scene, Spark } from './Scene';

function Paint({ transform, color }) {
  return <G transform={transform}>
    <Path d="M-10 0Q-7 -9 2 -8C8 -8 12 -3 10 2Q9 9 0 8Q-11 7 -10 0" fill={color} />
    <Path d="M-6 -2L-3 -4" fill="none" stroke="#FFF9EA" strokeWidth={1.7} opacity={0.74} />
  </G>;
}

function TinyRobot({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path fill="none" stroke="#7DBEFA" strokeWidth={1.5} opacity={0.64}
      d="M7 82H40L58 64H78M19 46H46L61 31H82 M163 82L175 70H188 M153 22H172L181 13" />
    <Path d="M19 46h.1M40 82h.1M163 82h.1M61 31h.1" fill="none" stroke="#93EFFF" strokeWidth={5} />
    <Circle cx={116} cy={61} r={59} fill="#93EFFF" opacity={0.12} />
    <Circle cx={116} cy={61} r={44} fill="#93EFFF" opacity={0.12} />
    <Path d="M109 27L102 14" fill="none" stroke="#E3E6FF" strokeWidth={3} />
    <Circle cx={101} cy={12} r={5} fill="#FF7590" />
    <Circle cx={100} cy={11} r={2} fill="#FFF9EA" />
    <Rect x={93} y={63} width={51} height={45} rx={14} fill="#B5D3F8" />
    <Rect x={93} y={70} width={45} height={31} rx={10} fill="#EFFAFF" />
    <Path d="M97 83Q64 85 62 57M141 83L157 98" fill="none" stroke="#242A62" strokeWidth={9} />
    <G transform="translate(61 54) rotate(-30)">
      <Path d="M-8 -6Q-10 6 0 7Q11 7 8 -6" fill="none" stroke="#ACDDFF" strokeWidth={6} />
      <Rect x={-7} y={6} width={14} height={7} rx={2} fill="#FFAB3D" />
    </G>
    <G transform="translate(117 47) rotate(-6)">
      <Rect x={-44} y={-8} width={88} height={19} rx={6} fill="#FFB53D" />
      <Rect x={-37} y={-23} width={74} height={51} rx={15} fill="#A8C2FA" />
      <Rect x={-37} y={-24} width={74} height={47} rx={14} fill="#E7FAFF" />
      <Rect x={-30} y={-17} width={60} height={34} rx={11} fill="#162553" />
      <Rect x={-18} y={-8} width={6} height={13} rx={3} fill="#73FFD4" />
      <Rect x={12} y={-8} width={6} height={13} rx={3} fill="#73FFD4" />
      <Path d="M-5 4Q0 10 5 4" fill="none" stroke="#73FFD4" strokeWidth={2} />
      <Path d="M-23 -9L-14 -9" fill="none" stroke="#BBE8FC" strokeWidth={2} opacity={0.3} />
    </G>
    <Rect x={104} y={81} width={25} height={10} rx={4} fill="#496FB6" />
    <Path d="M110 86h.1M117 86h.1" fill="none" stroke="#72F0D1" strokeWidth={4} />
    <Circle cx={124} cy={86} r={2} fill="#FFAB59" />
    <Path d="M49 37L43 30M59 33L60 25M43 48L33 46" fill="none" stroke="#FFF29D" strokeWidth={2.6} />
    <Spark x={80} y={16} size={4} />
    <Spark x={165} y={32} size={5} />
  </Scene>;
}

function InstantCamera({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={116} cy={56} r={59} fill="#FFB79E" opacity={0.17} />
    <Circle cx={116} cy={56} r={44} fill="#FFB79E" opacity={0.17} />
    <G transform="translate(63 52) rotate(-16)">
      <Rect x={-26} y={-32} width={53} height={66} rx={3} fill="#FFF2D3" />
      <Rect x={-21} y={-27} width={43} height={45} rx={1} fill="#70D8D3" />
      <Circle cx={-9} cy={-14} r={7} fill="#FFDE7E" />
      <Path d="M-21 7L-9 -3L-3 2L9 -13L22 5V18H-21Z" fill="#4367AD" />
      <Path d="M-21 9L-8 4L4 10L21 3V18H-21Z" fill="#396A72" />
    </G>
    <G transform="translate(120 60) rotate(8)">
      <Rect x={-40} y={-29} width={21} height={9} rx={4} fill="#FF614E" />
      <Rect x={-7} y={-36} width={35} height={14} rx={4} fill="#FFD9A0" />
      <Rect x={-48} y={-24} width={96} height={61} rx={9} fill="#AD434D" />
      <Rect x={-48} y={-26} width={96} height={57} rx={8} fill="#FFE1A2" />
      <Rect x={-48} y={-5} width={96} height={29} rx={2} fill="#E45657" />
      <Rect x={14} y={-21} width={25} height={12} rx={3} fill="#33314B" />
      <Rect x={18} y={-18} width={16} height={6} rx={1} fill="#A1DEEC" />
      <Circle cx={-36} cy={-15} r={5} fill="#DC564F" />
      <Rect x={18} y={-2} width={30} height={5} rx={0} fill="#FFC55B" />
      <Rect x={18} y={3} width={30} height={5} rx={0} fill="#62DDC7" />
      <Rect x={18} y={8} width={30} height={5} rx={0} fill="#5A6BB9" />
      <Circle cx={-4} cy={4} r={24} fill="#FFF7CF" />
      <Circle cx={-4} cy={4} r={20} fill="#453152" />
      <Circle cx={-4} cy={4} r={15} fill="#614389" />
      <Circle cx={-4} cy={4} r={10} fill="#242141" />
      <Circle cx={-9} cy={-2} r={5} fill="#C8F2FF" />
      <Circle cx={2} cy={9} r={2} fill="#9B8EFD" />
    </G>
    <Spark x={65} y={12} size={6} color="#FFCE53" />
    <Spark x={157} y={18} size={6} />
    <Spark x={32} y={80} size={4} />
    <Path d="M166 28L175 21M170 33L178 32" fill="none" stroke="#FFE897" strokeWidth={2} />
  </Scene>;
}

function PaintBox({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M10 99Q72 72 100 34Q149 -13 183 11V22Q131 25 103 60Q67 93 10 99Z" fill="#FCA9BC" opacity={0.24} />
    <G transform="translate(105 59) rotate(-18)">
      <Path d="M-53 4C-58 -40 37 -52 50 -15C57 6 27 -3 24 14Q20 45 -22 35Q-50 26 -53 4" fill="#AE583D" />
      <Path d="M-53 -1C-58 -45 37 -57 50 -20C57 1 27 -8 24 9Q20 40 -22 30Q-50 21 -53 -1" fill="#FFCF85" />
      <Ellipse cx={6} cy={12} rx={10} ry={7} fill="#713C6A" />
      <Path d="M-2 14Q3 22 13 16" fill="none" stroke="#FFEDAB" strokeWidth={2} />
      <Paint transform="translate(-34 2) scale(0.94)" color="#5164CC" />
      <Paint transform="translate(-22 -15) scale(0.92)" color="#22BEAA" />
      <Paint transform="translate(-2 -25) scale(0.93)" color="#FF7441" />
      <Paint transform="translate(20 -28) scale(0.87)" color="#EB3667" />
      <Paint transform="translate(-21 18) scale(0.94)" color="#A061DD" />
    </G>
    <G transform="translate(128 63) rotate(34)">
      <Path d="M-5 -16H5Q4 32 0 41Q-4 32 -5 -16" fill="#822F54" />
      <Rect x={-5} y={-25} width={10} height={18} rx={1} fill="#DAE8FA" />
      <Rect x={-5} y={-13} width={10} height={3} rx={1} fill="#A3ABC9" />
      <Path d="M-5 -24Q-16 -34 -5 -55Q-4 -43 6 -41Q16 -33 5 -24Z" fill="#5DE6D5" />
      <Path d="M-8 -29Q-3 -36 2 -32L9 -36Q11 -30 5 -24H-5Z" fill="#1FADAC" />
    </G>
    <Spark x={52} y={28} size={5} color="#FFCE53" />
    <Spark x={166} y={62} size={4} />
    <Spark x={103} y={11} size={4} />
    <Path d="M137 12h.1M155 10h.1M160 24h.1" fill="none" stroke="#72F0D1" strokeWidth={5} />
    <Path d="M37 72h.1M44 81h.1" fill="none" stroke="#FFBB66" strokeWidth={4} />
  </Scene>;
}

function CompassArc({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path fill="none" stroke="#93EFFF" strokeWidth={1} opacity={0.12}
      d="M34 24H183M34 44H183M34 64H183M34 84H183 M54 6V108 M74 6V108 M94 6V108 M114 6V108 M134 6V108 M154 6V108 M174 6V108" />
    <Path d="M42 106L96 0L163 -118L125 0L70 106Z" fill="#C6EFFF" opacity={0.07} />
    <Ellipse cx={111} cy={82} rx={52} ry={13} fill="#ACE7FF" opacity={0.14} />
    <Path d="M85 93C40 87 57 69 111 69C148 69 173 78 159 89" fill="none" stroke="#9DFFF0" strokeWidth={2.4} />
    <Path d="M106 82H116M111 77V87" fill="none" stroke="#FFF9EA" strokeWidth={1.5} />
    <G transform="translate(55 63) rotate(-7)">
      <Path d="M-16 17V-27L35 17Z M-7 8H11L-7 -8Z" fill="#FFB939" />
      <Path d="M-15 -25V16H32" fill="none" stroke="#FFE697" strokeWidth={2} />
      <Path d="M-9 12V16M-1 13V16M7 12V16M15 13V16M23 12V16" fill="none" stroke="#985337" strokeWidth={1.4} />
    </G>
    <G transform="translate(134 21) rotate(14)">
      <Path d="M0 -13V-5" fill="none" stroke="#FF775E" strokeWidth={6} />
      <Path d="M-6 2L-10 60L-5 61L5 2Z" fill="#DFEEDB" />
      <Path d="M-10 59L-8 65L-5 59Z" fill="#FFC451" />
      <Path d="M-2 3L34 57L40 53L6 -1Z" fill="#79D8F2" />
      <Path d="M34 57L41 60L40 53Z" fill="#FFCB57" />
      <Path d="M-12 32H25" fill="none" stroke="#3B3D76" strokeWidth={3} />
      <Rect x={5} y={27} width={6} height={10} rx={2} fill="#FFAF44" />
      <Circle cx={0} cy={0} r={11} fill="#FFA739" />
      <Circle cx={0} cy={0} r={6} fill="#294779" />
      <Circle cx={-1} cy={-1} r={3} fill="#EBF9FF" />
    </G>
    <Spark x={85} y={20} size={5} />
    <Spark x={45} y={26} size={4} color="#FFCE53" />
    <Spark x={167} y={17} size={4} />
  </Scene>;
}

function Stargazer({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={44} cy={27} r={22} fill="#9689EC" opacity={0.2} />
    <Path d="M48 9A18 18 0 1 0 61 35Q39 34 48 9" fill="#FFE7A5" />
    <Path fill="none" stroke="#D7CEFF" strokeWidth={2}
      d="M33 56h.1M67 60h.1M93 43h.1M171 43h.1M138 21h.1M108 12h.1M31 82h.1M84 27h.1" />
    <Path d="M4 103Q59 64 116 83T185 56V108Z" fill="#302965" />
    <G transform="translate(49 107) scale(0.87)">
      <Path d="M0 -60L-12 -36L-6 -38L-17 -20L-10 -22L-23 0H23L11 -22L17 -20L6 -38L12 -36Z" fill="#261F4F" />
    </G>
    <G transform="translate(68 105) scale(0.62)">
      <Path d="M0 -60L-12 -36L-6 -38L-17 -20L-10 -22L-23 0H23L11 -22L17 -20L6 -38L12 -36Z" fill="#261F4F" />
    </G>
    <G transform="translate(174 102) scale(0.89)">
      <Path d="M0 -60L-12 -36L-6 -38L-17 -20L-10 -22L-23 0H23L11 -22L17 -20L6 -38L12 -36Z" fill="#261F4F" />
    </G>
    <Path d="M121 52L90 103M121 52L123 104M121 52L154 104" fill="none" stroke="#FFC05E" strokeWidth={5} />
    <Path d="M102 85H142" fill="none" stroke="#9A74D3" strokeWidth={3} />
    <G transform="translate(118 45) rotate(23)">
      <Rect x={-47} y={-11} width={53} height={22} rx={3} fill="#FFA538" />
      <Rect x={-44} y={-9} width={49} height={6} rx={2} fill="#FFE77A" />
      <Rect x={-51} y={-15} width={8} height={30} rx={2} fill="#5DDAD9" />
      <Ellipse cx={-51} cy={0} rx={4} ry={15} fill="#87F7F3" />
      <Ellipse cx={-52} cy={0} rx={3} ry={11} fill="#33224F" />
      <Rect x={4} y={-8} width={27} height={16} rx={2} fill="#F7A737" />
      <Rect x={4} y={-8} width={6} height={16} rx={1} fill="#8B5365" />
      <Rect x={31} y={-4} width={16} height={8} rx={1} fill="#DBE3FF" />
      <Rect x={43} y={-7} width={5} height={14} rx={1} fill="#8CCBE9" />
    </G>
    <Circle cx={121} cy={55} r={9} fill="#34336A" />
    <Circle cx={121} cy={55} r={5} fill="#FFE4AC" />
    <Spark x={117} y={20} size={5} />
    <Spark x={79} y={70} size={4} />
    <Spark x={153} y={33} size={6} color="#FFCE53" />
    <Spark x={26} y={68} size={3} />
    <Path d="M92 9L76 18M154 9L123 24" fill="none" stroke="#B4DDFF" strokeWidth={1.5} opacity={0.7} />
  </Scene>;
}

function PocketGame({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={111} cy={55} r={53} fill="#EF93FF" opacity={0.12} />
    <Circle cx={111} cy={55} r={40} fill="#EF93FF" opacity={0.12} />
    <Path d="M22 82H45V59H60M148 24H170V38H183M51 8H66V24H82" fill="none" stroke="#9C84EA" strokeWidth={2} />
    <G transform="translate(42 30) scale(0.9)">
      <Path d="M0 3H3V0H9V3H12V0H18V3H21V9H18V12H15V15H12V18H9V15H6V12H3V9H0Z" fill="#FF7D91" />
    </G>
    <G transform="translate(144 68) scale(0.77)">
      <Path d="M0 3H3V0H9V3H12V0H18V3H21V9H18V12H15V15H12V18H9V15H6V12H3V9H0Z" fill="#58ECCD" />
    </G>
    <G transform="translate(108 51) rotate(13)">
      <Rect x={-29} y={-39} width={64} height={84} rx={10} fill="#443072" />
      <Rect x={-32} y={-42} width={64} height={83} rx={10} fill="#B4ABFB" />
      <Rect x={-32} y={-42} width={62} height={78} rx={10} fill="#E0DCFF" />
      <Rect x={-26} y={-35} width={50} height={43} rx={6} fill="#3E3567" />
      <Rect x={-21} y={-30} width={40} height={32} rx={2} fill="#202749" />
      <Path d="M-21 -30H4L-21 -7Z" fill="#3B4E76" />
      <G transform="translate(-13 -24) scale(1.12)">
        <Path d="M0 3H3V0H9V3H12V0H18V3H21V9H18V12H15V15H12V18H9V15H6V12H3V9H0Z" fill="#FF567B" />
      </G>
      <Rect x={-8} y={-21} width={4} height={4} rx={0} fill="#FFA68E" />
      <Rect x={-24} y={17} width={20} height={7} rx={1} fill="#392752" />
      <Rect x={-17.5} y={10.5} width={7} height={20} rx={1} fill="#392752" />
      <Circle cx={8} cy={23} r={5} fill="#F84A77" />
      <Circle cx={20} cy={16} r={5} fill="#2BACAA" />
      <Path d="M-1 32H5M10 32H16" fill="none" stroke="#8F82D1" strokeWidth={2} />
    </G>
    <Spark x={27} y={58} size={5} color="#FFCE53" />
    <Spark x={60} y={71} size={4} />
    <Spark x={159} y={48} size={6} color="#FFCE53" />
    <Spark x={83} y={11} size={4} />
    <Path d="M40 69h.1M29 34h.1M168 92h.1M156 16h.1" fill="none" stroke="#93EFFF" strokeWidth={3} />
  </Scene>;
}

export const workshopIllustrations = {
  tinyRobot: TinyRobot,
  instantCamera: InstantCamera,
  paintBox: PaintBox,
  compassArc: CompassArc,
  stargazer: Stargazer,
  pocketGame: PocketGame,
};
