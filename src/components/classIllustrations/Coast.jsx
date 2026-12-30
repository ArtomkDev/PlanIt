import React from 'react';
import { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { Scene, Spark } from './Scene';

function Claw({ transform }) {
  return <G transform={transform}>
    <Path d="M29 30Q5 33 4 12" fill="none" stroke="#E55046" strokeWidth={7} />
    <Path d="M4 18C-12 20 -21 0 -8 -14L1 -3L7 -16C22 -2 16 13 4 18" fill="#FF6457" />
    <Path d="M-9 7Q-2 17 11 9Q6 24 -9 11" fill="#D94158" />
    <Path d="M-10 -7L-11 0" fill="none" stroke="#FFB074" strokeWidth={3} />
  </G>;
}

function BlueWhale({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={132} cy={64} r={64} fill="#93EFFF" opacity={0.12} />
    <Circle cx={132} cy={64} r={48} fill="#93EFFF" opacity={0.12} />
    <G transform="translate(24 37)">
      <Path d="M0 6Q6 4 9 9Q11 3 17 3M20 0Q24 -2 27 2Q28 -2 33 -3" fill="none" stroke="#FFF9EA" strokeWidth={1.65} opacity={0.9} />
    </G>
    <Path d="M5 108Q30 73 74 78T182 60V110Z" fill="#1771AB" />
    <Path d="M78 33Q56 26 61 17Q66 11 73 19Q79 17 78 33M81 34Q80 12 90 9Q99 9 97 16Q96 20 90 21Q84 22 81 34" fill="#81F0F6" />
    <Path d="M55 12h.1M103 17h.1M89 29h.1" fill="none" stroke="#93EFFF" strokeWidth={4} />
    <Path d="M49 70C43 39 62 28 86 33C121 38 122 75 150 58Q162 48 156 34L162 36C179 66 150 89 107 88L57 87Z" fill="#85DAF8" />
    <Path d="M49 66Q45 87 78 90C122 93 154 87 163 58Q140 80 103 69Q79 63 49 66" fill="#FFF6D5" />
    <Path d="M161 43Q137 39 137 18Q154 18 160 34Q160 18 177 14Q180 34 161 43" fill="#97ECFA" />
    <Path d="M94 63Q94 90 125 78Q107 76 106 62" fill="#459DDC" />
    <Path d="M60 49Q65 42 77 42 M145 25L152 30" fill="none" stroke="#D1FFFF" strokeWidth={3.4} />
    <Circle cx={72} cy={59} r={3.6} fill="#2E2141" />
    <Circle cx={71.064} cy={57.92} r={1.22} fill="#FFFFFF" />
    <Ellipse cx={81} cy={63} rx={5} ry={2.5} fill="#FF8C9D" />
    <Path d="M49 65Q58 72 64 65" fill="none" stroke="#194774" strokeWidth={2.3} />
    <Path d="M76 72L78 80 M86 73L88 81 M66 71L67 75" fill="none" stroke="#C7D5CC" strokeWidth={1.4} />
    <Path d="M-6 110Q23 80 55 80Q76 80 88 92C64 83 58 101 40 110M75 108Q110 80 140 84Q162 86 184 69V112Z" fill="#46DADD" />
    <Path d="M18 105Q54 76 84 97Q113 80 142 89Q165 90 183 77V110Z" fill="#2395BB" />
    <Path fill="none" stroke="#B4FFFF" strokeWidth={1.7} opacity={0.74}
      d="M10 96Q31 87 55 91T92 87 M74 99Q92 99 111 92 M139 84L154 80 M163 76L174 74" />
    <Spark x={28} y={67} size={5} />
    <Spark x={116} y={29} size={5} />
  </Scene>;
}

function Beacon({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={130} cy={54} r={42} fill="#FF9971" opacity={0.38} />
    <Path d="M10 102Q39 72 77 77T191 52V110Z" fill="#4B477E" />
    <Path d="M116 32Q5 64 -56 55Q9 37 116 27Z" fill="#FFD476" opacity={0.19} />
    <Path d="M117 28Q64 47 1 51L112 31" fill="#FFE997" opacity={0.49} />
    <Path d="M25 109L69 79L94 76L113 67L146 70L180 84V110Z" fill="#26234D" />
    <Path d="M53 92L69 79L94 76L77 84L72 90ZM130 71L149 70L177 83L155 78L162 89Z" fill="#705386" />
    <G transform="translate(122 0)">
      <Path d="M-9 39H9L15 78H-15Z" fill="#FFEDC6" />
      <Path d="M-10 45H10L12 56H-12ZM-13 66H13L15 78H-15Z" fill="#FF5B52" />
      <Path d="M3 39H9L15 78H6Z" fill="#843257" opacity={0.4} />
      <Rect x={-3} y={59} width={5} height={7} rx={2} fill="#452D52" />
      <Rect x={-13} y={35} width={26} height={5} rx={1} fill="#302248" />
      <Rect x={-8} y={23} width={16} height={12} rx={1} fill="#FFB333" />
      <Rect x={-5} y={24} width={9} height={10} rx={1} fill="#FFFFBE" />
      <Rect x={-10} y={20} width={20} height={3} rx={1} fill="#392945" />
      <Path d="M-11 20L0 11L11 20Z" fill="#FA5858" />
      <Path d="M0 11V7M-13 36V29H-9M13 36V29H9" fill="none" stroke="#392945" strokeWidth={2} />
    </G>
    <Path d="M2 104Q31 82 65 91L98 98L123 89L159 91L186 82V109Z" fill="#427CB3" />
    <Path fill="none" stroke="#93EFFF" strokeWidth={1.7} opacity={0.74}
      d="M10 96Q31 87 55 91T92 87 M74 99Q92 99 111 92 M139 84L154 80 M163 76L174 74" />
    <G transform="translate(59 56) scale(0.8)">
      <Path d="M0 6Q6 4 9 9Q11 3 17 3M20 0Q24 -2 27 2Q28 -2 33 -3" fill="none" stroke="#FFF9EA" strokeWidth={1.65} opacity={0.9} />
    </G>
    <Spark x={35} y={14} size={4} />
    <Spark x={78} y={20} size={3} />
    <Spark x={156} y={41} size={6} color="#FFCE53" />
    <Path d="M21 77h.1M62 13h.1M152 16h.1M172 55h.1" fill="none" stroke="#FFF9EA" strokeWidth={2} />
  </Scene>;
}

function SandCrab({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M-8 103Q42 64 101 69Q148 71 184 42V108Z" fill="#5BC7C7" />
    <Path d="M13 105Q59 67 104 75Q147 77 185 51V111Z" fill="#FFEFC9" />
    <Path d="M23 107Q51 78 103 79Q150 82 183 58V109Z" fill="#FFD27E" />
    <Ellipse cx={111} cy={90} rx={43} ry={6} fill="#D68755" />
    <Claw transform="translate(64 41)" />
    <Claw transform="translate(160 41) scale(-1 1)" />
    <Path fill="none" stroke="#DE4555" strokeWidth={5}
      d="M93 70Q79 67 71 77M97 75Q77 76 78 87M102 78Q94 84 93 90 M130 70Q144 67 150 76M127 75Q144 76 143 87 M120 78Q130 84 130 90" />
    <Ellipse cx={111} cy={66} rx={31} ry={21} fill="#D53C51" />
    <Ellipse cx={111} cy={63} rx={31} ry={19} fill="#FF6457" />
    <Ellipse cx={111} cy={73} rx={19} ry={9} fill="#FF9A62" />
    <Circle cx={98} cy={45} r={10} fill="#FF6758" />
    <Circle cx={124} cy={45} r={10} fill="#FF6758" />
    <Circle cx={98} cy={45} r={7.5} fill="#FFF2CA" />
    <Circle cx={124} cy={45} r={7.5} fill="#FFF2CA" />
    <Circle cx={99} cy={46} r={4} fill="#2E2141" />
    <Circle cx={97.96} cy={44.8} r={1.36} fill="#FFFFFF" />
    <Circle cx={123} cy={46} r={4} fill="#2E2141" />
    <Circle cx={121.96} cy={44.8} r={1.36} fill="#FFFFFF" />
    <Path d="M105 60Q111 68 117 60" fill="none" stroke="#7B2843" strokeWidth={2.6} />
    <Path d="M93 57h.1M87 60h.1M128 57h.1M134 60h.1" fill="none" stroke="#FFC073" strokeWidth={3} />
    <Path d="M92 24L85 17 M101 20L100 11 M82 31L74 27" fill="none" stroke="#FFE793" strokeWidth={2.5} />
    <Spark x={37} y={61} size={5} />
    <Spark x={153} y={87} size={4} />
    <Spark x={146} y={13} size={4} />
    <Path d="M58 91h.1M62 86h.1M165 85h.1" fill="none" stroke="#BF784D" strokeWidth={3} />
  </Scene>;
}

function SeaPony({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M42 108L101 -20L145 -105L122 -20L65 109ZM115 105L151 -15L188 -142L196 -15L144 108Z" fill="#9CE8FF" opacity={0.09} />
    <Circle cx={44} cy={69} r={6} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={42.38} cy={66.42} r={1.08} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={65} cy={34} r={4} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={63.92} cy={32.28} r={0.72} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={55} cy={19} r={7} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={53.11} cy={15.99} r={1.26} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={80} cy={14} r={2} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={79.46} cy={13.14} r={0.36} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={154} cy={30} r={5} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={152.65} cy={27.85} r={0.9} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={163} cy={18} r={2} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={162.46} cy={17.14} r={0.36} fill="#FFF9EA" opacity={0.9} />
    <Path d="M18 106Q60 88 81 93T181 75V108Z" fill="#224781" />
    <G transform="translate(55 104) rotate(-10) scale(1.24)">
      <Path d="M0 0Q-3 -16 0 -29M-1 -10Q-14 -13 -12 -21M-1 -18Q10 -18 9 -26" fill="none" stroke="#EF6696" strokeWidth={4.5} />
    </G>
    <G transform="translate(169 100) rotate(9) scale(1.2)">
      <Path d="M0 0Q-3 -16 0 -29M-1 -10Q-14 -13 -12 -21M-1 -18Q10 -18 9 -26" fill="none" stroke="#60DBB4" strokeWidth={4.5} />
    </G>
    <G transform="translate(68 107) rotate(29) scale(0.64)">
      <Path d="M0 0Q-3 -16 0 -29M-1 -10Q-14 -13 -12 -21M-1 -18Q10 -18 9 -26" fill="none" stroke="#F79496" strokeWidth={4.5} />
    </G>
    <Path d="M127 48Q154 33 151 52Q145 66 127 63Z" fill="#FFA168" />
    <Path d="M136 51L146 46M135 56L147 54" fill="none" stroke="#E45962" strokeWidth={1.7} />
    <Path d="M100 25L96 10L107 17L115 7L120 18L132 15L129 28L141 31L131 42L139 53L125 57Z" fill="#FF754F" />
    <Path fill="#FFC853"
      d="M113 46Q88 56 99 78C109 99 149 96 149 76C149 60 124 60 124 74Q125 81 134 75C125 73 141 64 141 76C141 87 114 87 108 68Z" />
    <Path fill="#FFCF55"
      d="M88 34C92 15 115 13 124 26Q134 38 124 48C143 61 119 71 123 86Q99 87 100 69Q100 59 112 48Q100 50 90 43L77 48L74 39Z" />
    <Path d="M112 50Q89 68 112 83L120 85Q108 76 117 65Q123 57 112 50Z" fill="#FFF0AA" />
    <Path d="M104 65L114 66M105 72L113 73M108 59L115 61" fill="none" stroke="#F8A451" strokeWidth={1.8} />
    <Path d="M75 39L78 48" fill="none" stroke="#FF9963" strokeWidth={5} />
    <Circle cx={101} cy={33} r={4} fill="#2E2141" />
    <Circle cx={99.96} cy={31.8} r={1.36} fill="#FFFFFF" />
    <Ellipse cx={107} cy={41} rx={4} ry={2} fill="#FF837F" />
    <Path d="M110 24Q118 25 120 31" fill="none" stroke="#FFF8CA" strokeWidth={3} />
    <Spark x={39} y={44} size={5} />
    <Spark x={153} y={77} size={4} />
    <Spark x={81} y={81} size={4} color="#FFCE53" />
  </Scene>;
}

function Manta({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M42 108L101 -20L145 -105L122 -20L65 109ZM115 105L151 -15L188 -142L196 -15L144 108Z" fill="#9CE8FF" opacity={0.09} />
    <Circle cx={49} cy={38} r={6} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={47.38} cy={35.42} r={1.08} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={33} cy={44} r={2} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={32.46} cy={43.14} r={0.36} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={157} cy={14} r={5} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={155.65} cy={11.85} r={0.9} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={163} cy={71} r={3} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={162.19} cy={69.71} r={0.54} fill="#FFF9EA" opacity={0.9} />
    <Circle cx={148} cy={87} r={5} fill="none" stroke="#93EFFF" strokeWidth={1.2} opacity={0.68} />
    <Circle cx={146.65} cy={84.85} r={0.9} fill="#FFF9EA" opacity={0.9} />
    <Path d="M117 50C161 42 152 79 178 75C150 84 158 46 117 56Z" fill="#202D6D" />
    <Path d="M78 44Q88 6 145 10C118 18 120 42 116 48Z" fill="#798FF3" />
    <Path d="M54 44Q61 34 76 39Q104 22 144 50Q140 61 121 65C110 80 73 94 26 85Q59 78 68 59Z" fill="#94E6F7" />
    <Path d="M55 46C52 39 67 32 76 38Q110 19 145 50Q139 56 119 57C97 79 69 87 26 85Q62 76 68 56Z" fill="#385AC1" />
    <Path d="M54 44Q63 39 73 44Q97 43 119 57Q105 68 79 61Q67 70 56 63Q68 59 66 55Q57 54 54 44" fill="#C5F7F4" />
    <Circle cx={76} cy={49} r={3.6} fill="#2E2141" />
    <Circle cx={75.064} cy={47.92} r={1.22} fill="#FFFFFF" />
    <Ellipse cx={83} cy={54} rx={4} ry={2} fill="#FF96BD" />
    <Path d="M94 54L92 58M100 55L98 59M106 56L104 60" fill="none" stroke="#53B9C7" strokeWidth={1.6} />
    <Path fill="none" stroke="#9DEFFF" strokeWidth={3}
      d="M94 37h.1M104 39h.1M112 44h.1M119 49h.1M84 40h.1M129 46h.1M63 77h.1M74 73h.1M81 68h.1M98 26h.1M106 21h.1" />
    <Spark x={28} y={69} size={5} />
    <Spark x={120} y={81} size={4} />
    <Spark x={71} y={16} size={4} />
  </Scene>;
}

function BottlePost({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={128} cy={47} r={56} fill="#90F2CF" opacity={0.15} />
    <Circle cx={128} cy={47} r={42} fill="#90F2CF" opacity={0.15} />
    <G transform="translate(39 28) scale(0.82)">
      <Path d="M0 6Q6 4 9 9Q11 3 17 3M20 0Q24 -2 27 2Q28 -2 33 -3" fill="none" stroke="#FFF9EA" strokeWidth={1.65} opacity={0.9} />
    </G>
    <Path d="M-8 108Q57 52 97 63Q145 76 192 32V106Z" fill="#147E8A" />
    <G transform="translate(108 56) rotate(37)">
      <Rect x={-10} y={-54} width={20} height={18} rx={3} fill="#CF7242" />
      <Rect x={-8} y={-53} width={9} height={16} rx={3} fill="#FFA55B" />
      <Path d="M-11 -37H11V-22Q28 -17 28 -2V32Q28 42 18 42H-18Q-28 42 -28 32V-2Q-28 -17 -11 -22Z" fill="#9BFFE1" />
      <Rect x={-14} y={-42} width={28} height={9} rx={4} fill="#50CEB2" />
      <Rect x={-24} y={-12} width={48} height={50} rx={12} fill="#49CFC3" />
      <G transform="translate(1 14) rotate(-22)">
        <Rect x={-12} y={-26} width={24} height={48} rx={3} fill="#FFE5AF" />
        <Rect x={-10} y={-25} width={6} height={45} rx={2} fill="#FFF4C5" />
        <Ellipse cx={0} cy={-25} rx={12} ry={4} fill="#FFC078" />
        <Ellipse cx={0} cy={-25} rx={7} ry={1.8} fill="#A95951" />
        <Rect x={-13} y={-5} width={26} height={6} rx={1} fill="#EF5B5D" />
        <Circle cx={1} cy={-2} r={6} fill="#CB3651" />
        <Circle cx={1} cy={-2} r={4} fill="#FF5368" />
        <Path d="M-5 8H4M-5 13H2" fill="none" stroke="#C98960" strokeWidth={1.6} />
      </G>
      <Path d="M-6 -34V-21Q-20 -17 -20 -4M20 5V17" fill="none" stroke="#FFF9EA" strokeWidth={3.5} opacity={0.8} />
    </G>
    <Path d="M-3 104Q36 75 73 81Q101 85 120 72T181 63V109Z" fill="#86F8E3" />
    <Path d="M9 106Q47 78 75 86Q99 91 124 76T187 70V106Z" fill="#1296AC" />
    <Path fill="none" stroke="#72F0D1" strokeWidth={1.7} opacity={0.74}
      d="M10 96Q31 87 55 91T92 87 M74 99Q92 99 111 92 M139 84L154 80 M163 76L174 74" />
    <Spark x={64} y={48} size={6} color="#FFCE53" />
    <Spark x={159} y={46} size={5} />
    <Spark x={98} y={14} size={4} />
    <Path d="M41 77h.1M47 73h.1M145 58h.1" fill="none" stroke="#FFF9EA" strokeWidth={3} />
  </Scene>;
}

export const coastIllustrations = {
  blueWhale: BlueWhale,
  beacon: Beacon,
  sandCrab: SandCrab,
  seaPony: SeaPony,
  manta: Manta,
  bottlePost: BottlePost,
};
