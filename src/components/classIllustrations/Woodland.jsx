import React from 'react';
import { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { Leaf, Scene, Spark } from './Scene';

function Sprig({ transform, color }) {
  return <G transform={transform}>
    <Path d="M0 0Q1 -18 9 -35" fill="none" stroke={color} strokeWidth={2} />
    <Leaf transform="translate(1 -8) rotate(-53) scale(0.72)" color={color} />
    <Leaf transform="translate(5 -18) rotate(49) scale(0.7)" color={color} />
    <Leaf transform="translate(7 -27) rotate(-27) scale(0.75)" color={color} />
    <Leaf transform="translate(10 -35) rotate(38) scale(0.69)" color={color} />
  </G>;
}

function Daisy({ transform }) {
  return <G transform={transform}>
    {[0, 60, 120, 180, 240, 300].map(angle =>
      <Ellipse key={angle} transform={`rotate(${angle})`} cx={0} cy={-6} rx={3.2} ry={6} fill="#FFF9DB" />)}
    <Circle cx={0} cy={0} r={4.5} fill="#FFCE53" />
  </G>;
}

function NightOwl({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={62} cy={36} r={30} fill="#CD9BF9" opacity={0.1} />
    <Path d="M69 12A23 23 0 1 0 80 49Q51 43 69 12Z" fill="#FFE594" />
    <Spark x={32} y={51} size={4} />
    <Spark x={85} y={14} size={4} />
    <Spark x={163} y={21} size={5} color="#FFCE53" />
    <Spark x={33} y={19} size={2.5} />
    <Path d="M24 64h.1M86 33h.1M75 70h.1M154 55h.1M48 12h.1" fill="none" stroke="#D7CEFF" strokeWidth={2} />
    <Path d="M31 110Q77 73 132 84Q150 85 185 58M63 91L54 75" fill="none" stroke="#312849" strokeWidth={8} />
    <Leaf transform="translate(55 77) rotate(-48) scale(0.77)" color="#64CAB0" />
    <Leaf transform="translate(57 79) rotate(26) scale(0.66)" color="#328386" />
    <Leaf transform="translate(157 74) rotate(-22) scale(0.74)" color="#60DCC3" />
    <Leaf transform="translate(159 73) rotate(73) scale(0.83)" color="#4FA7B7" />
    <Path d="M89 38L83 16Q96 18 103 25Q117 21 127 25Q138 17 147 16L141 40Q158 84 115 85Q72 83 89 38" fill="#AD6880" />
    <Ellipse cx={115} cy={60} rx={23} ry={24} fill="#FFCC99" />
    <Path d="M84 71Q78 55 90 48L99 55Q99 74 88 78ZM146 71Q152 55 140 48L131 55Q131 74 142 78Z" fill="#74416A" />
    <Circle cx={101} cy={43} r={16} fill="#FFF3CB" />
    <Circle cx={129} cy={43} r={16} fill="#FFF3CB" />
    <Circle cx={103} cy={44} r={10} fill="#2E2141" />
    <Circle cx={100.4} cy={41} r={3.4} fill="#FFFFFF" />
    <Circle cx={127} cy={44} r={10} fill="#2E2141" />
    <Circle cx={124.4} cy={41} r={3.4} fill="#FFFFFF" />
    <Path d="M109 53L115 49L121 53L115 61Z" fill="#FFA331" />
    <Path d="M102 64Q105 68 108 64M121 64Q124 68 127 64M112 70Q115 75 118 70" fill="none" stroke="#B26B68" strokeWidth={2} />
    <Path d="M101 80L100 85M106 80L105 85M125 80L124 85M130 80L129 85" fill="none" stroke="#FFB73D" strokeWidth={3.5} />
  </Scene>;
}

function Hedgehog({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M50 100L65 -10L73 -108L72 -10L68 44L87 10L92 9L65 57L63 100ZM149 100L171 -13L190 -110H192V100" fill="#FC9253" opacity={0.23} />
    <Path d="M-10 107Q39 74 91 78T187 61V112Z" fill="#713640" />
    <Leaf transform="translate(161 73) rotate(37)" color="#F4994A" />
    <Leaf transform="translate(166 77) rotate(-14)" color="#B94F39" />
    <Path fill="#492840"
      d="M62 77L69 60L63 53L79 47L74 37L92 37L92 26L106 31L111 20L124 29L131 19L139 34L153 30L153 45L165 46L161 58L171 66L162 78Q113 95 62 77" />
    <Path fill="none" stroke="#B6655C" strokeWidth={3}
      d="M104 43L109 38M119 36L121 31M131 47L139 41M149 61L155 59M119 54L124 51M138 70L146 68" />
    <Ellipse cx={82} cy={85} rx={8} ry={4.6} fill="#D4825A" />
    <Ellipse cx={132} cy={85} rx={8} ry={4.6} fill="#D4825A" />
    <Path d="M51 66Q66 67 78 51Q97 31 111 54Q116 78 146 77C128 88 60 89 51 66" fill="#FFDBA3" />
    <Circle cx={75} cy={63} r={3.3} fill="#2E2141" />
    <Circle cx={74.142} cy={62.01} r={1.122} fill="#FFFFFF" />
    <Ellipse cx={84} cy={68} rx={5} ry={3} fill="#F18874" />
    <Circle cx={53} cy={65} r={4} fill="#281D33" />
    <G transform="translate(39 69) rotate(-15) scale(0.87)">
      <Rect x={-4} y={-2} width={8} height={16} rx={3} fill="#FFE8B5" />
      <Path d="M-14 0Q-9 -24 7 -12Q14 -7 14 0Q0 6 -14 0Z" fill="#FC6242" />
      <Path d="M-7 -4h.1M1 -9h.1M8 -3h.1" fill="none" stroke="#FFF6DF" strokeWidth={4} />
    </G>
    <G transform="translate(60 85) rotate(11) scale(0.55)">
      <Rect x={-4} y={-2} width={8} height={16} rx={3} fill="#FFE8B5" />
      <Path d="M-14 0Q-9 -24 7 -12Q14 -7 14 0Q0 6 -14 0Z" fill="#FC6242" />
      <Path d="M-7 -4h.1M1 -9h.1M8 -3h.1" fill="none" stroke="#FFF6DF" strokeWidth={4} />
    </G>
    <G transform="translate(34 87) rotate(22)">
      <Path d="M0 0Q-11 -15 -16 -11Q-17 -6 -4 -4Q-23 -4 -18 1Q-14 6 0 0Z" fill="#D87A33" />
    </G>
    <Leaf transform="translate(152 102) rotate(39) scale(1.1)" color="#FFAB43" />
    <Leaf transform="translate(148 104) rotate(-29) scale(0.86)" color="#E2693A" />
    <Leaf transform="translate(42 37) rotate(55) scale(0.74)" color="#FFBC52" />
    <Spark x={67} y={18} size={4} />
    <Spark x={158} y={20} size={3} />
    <Spark x={106} y={93} size={4} color="#FFCE53" />
  </Scene>;
}

function Raccoon({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={126} cy={62} r={69} fill="#ADFADB" opacity={0.09} />
    <Circle cx={126} cy={62} r={52} fill="#ADFADB" opacity={0.09} />
    <Sprig transform="translate(154 81) rotate(12) scale(1.1)" color="#43B4A2" />
    <Path d="M96 75Q51 85 52 43Q54 25 39 25" fill="none" stroke="#BBD1DC" strokeWidth={19} />
    <Path fill="#3C3C62"
      d="M58 83Q67 79 68 64Q73 69 80 66L81 85Z M43 65Q54 67 63 57L61.5 45Q54 52 42.5 51Q42 59 43 65Z M42.5 40Q53 42 61.5 36Q60 15.5 39 15.5C26 15.5 26 34.5 39 34.5Q43 34 42.5 40Z" />
    <G transform="translate(89 33) rotate(-25)">
      <Path d="M-13 8Q-15 -15 0 -12Q16 -8 12 9Z" fill="#B0CFE0" />
      <Path d="M-8 6Q-10 -9 0 -7Q8 -6 8 6Z" fill="#454465" />
    </G>
    <G transform="translate(143 33) rotate(25)">
      <Path d="M-13 8Q-15 -15 0 -12Q16 -8 12 9Z" fill="#B0CFE0" />
      <Path d="M-8 6Q-10 -9 0 -7Q8 -6 8 6Z" fill="#454465" />
    </G>
    <Path d="M76 65Q71 55 83 39Q94 26 116 26Q143 25 151 46L157 62Q144 81 117 81Q88 81 76 65" fill="#9ABECE" />
    <Path d="M76 65Q79 37 102 46L116 50L131 45Q151 41 157 62Q139 82 116 82Q86 82 76 65" fill="#FFF2CD" />
    <Path d="M78 60Q92 38 112 53Q105 77 78 60ZM120 53Q140 38 154 60Q127 77 120 53" fill="#333355" />
    <Path d="M105 29L115 42L127 28Q116 25 105 29" fill="#718FAE" />
    <Circle cx={98} cy={56} r={5} fill="#1B1D39" />
    <Circle cx={96.7} cy={54.5} r={1.7} fill="#FFFFFF" />
    <Circle cx={134} cy={56} r={5} fill="#1B1D39" />
    <Circle cx={132.7} cy={54.5} r={1.7} fill="#FFFFFF" />
    <Path d="M111 62Q116 59 121 62Q116 71 111 62" fill="#343350" />
    <Ellipse cx={94} cy={65} rx={4} ry={2.4} fill="#FF9283" />
    <Ellipse cx={138} cy={65} rx={4} ry={2.4} fill="#FF9283" />
    <Path d="M7 110Q76 59 188 73V113Z" fill="#875451" />
    <Path d="M20 108Q76 66 181 78V114Z" fill="#503548" />
    <Path d="M87 92Q125 81 172 87 M115 95L143 92" fill="none" stroke="#B66A54" strokeWidth={2} />
    <Ellipse cx={89} cy={77} rx={8} ry={4.6} fill="#2B2C4B" />
    <Ellipse cx={141} cy={77} rx={8} ry={4.6} fill="#2B2C4B" />
    <Sprig transform="translate(52 112) rotate(-41) scale(1.1)" color="#338D82" />
    <Leaf transform="translate(58 110) rotate(14) scale(1.12)" color="#65C6A4" />
    <Spark x={17} y={55} size={5} color="#FFCE53" />
    <Spark x={65} y={15} size={4} />
    <Spark x={164} y={41} size={4} color="#FFCE53" />
    <Path d="M68 42h.1M24 76h.1M124 12h.1M173 16h.1" fill="none" stroke="#FFCE53" strokeWidth={3} />
  </Scene>;
}

function Acorn({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={118} cy={64} r={60} fill="#FFBE54" opacity={0.17} />
    <Circle cx={118} cy={64} r={45} fill="#FFBE54" opacity={0.17} />
    <Path d="M12 111Q82 79 117 86Q153 91 188 73V113Z" fill="#782D35" />
    <Path d="M99 83C39 100 28 26 63 20C92 12 98 48 77 50Q65 52 65 37C51 64 86 70 107 54Z" fill="#FFA43E" />
    <Path d="M99 83C39 100 28 26 63 20Q40 30 54 57Q70 81 102 68" fill="#F26B31" />
    <Path d="M72 44C81 49 87 27 69 28" fill="none" stroke="#FFDC70" strokeWidth={3} />
    <Path d="M117 32Q121 15 132 13Q136 23 129 37" fill="#DA5327" />
    <Path fill="#F97737"
      d="M83 84Q80 64 107 50Q104 39 108 33Q98 20 101 10Q116 12 121 29Q142 31 145 48L154 53Q149 63 133 64L131 88Z" />
    <Path d="M110 54Q126 61 139 51L153 53Q146 63 129 62Q141 78 125 87L108 86Q123 70 110 54" fill="#FFF1C0" />
    <Path d="M105 17Q113 19 116 31L110 33Q105 26 105 17Z" fill="#AB3E37" />
    <Circle cx={131} cy={45} r={4} fill="#2E2141" />
    <Circle cx={129.96} cy={43.8} r={1.36} fill="#FFFFFF" />
    <Circle cx={153} cy={52} r={3.2} fill="#422235" />
    <Ellipse cx={123} cy={52} rx={4} ry={2.3} fill="#FFAD66" />
    <G transform="translate(139 73) rotate(21) scale(0.96)">
      <Path d="M-9 -2Q-10 11 0 15Q11 11 9 -2Z" fill="#FFCB66" />
      <Path d="M0 -7L3 -13" fill="none" stroke="#60253C" strokeWidth={3} />
      <Rect x={-11} y={-8} width={22} height={9} rx={4} fill="#824039" />
      <Path d="M-5 2L-4 6" fill="none" stroke="#FFF2A8" strokeWidth={2} />
    </G>
    <Path d="M108 64Q115 76 132 74M150 73L146 76" fill="none" stroke="#D74E28" strokeWidth={6} />
    <Ellipse cx={102} cy={85} rx={17} ry={6} fill="#E9592D" />
    <Ellipse cx={116} cy={88} rx={12} ry={4} fill="#FFAC4A" />
    <G transform="translate(67 90) rotate(-55) scale(0.75)">
      <Path d="M-9 -2Q-10 11 0 15Q11 11 9 -2Z" fill="#FFCB66" />
      <Path d="M0 -7L3 -13" fill="none" stroke="#60253C" strokeWidth={3} />
      <Rect x={-11} y={-8} width={22} height={9} rx={4} fill="#824039" />
      <Path d="M-5 2L-4 6" fill="none" stroke="#FFF2A8" strokeWidth={2} />
    </G>
    <Leaf transform="translate(34 85) rotate(6) scale(0.94)" color="#ECB240" />
    <Leaf transform="translate(40 92) rotate(-53) scale(0.73)" color="#CB5032" />
    <Leaf transform="translate(160 28) rotate(44) scale(0.68)" color="#FFC35C" />
    <Spark x={42} y={13} size={4} />
    <Spark x={92} y={39} size={4} />
    <Spark x={167} y={62} size={4} />
  </Scene>;
}

function HoneyBear({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={103} cy={58} r={55} fill="#FFDF6D" opacity={0.18} />
    <Circle cx={103} cy={58} r={41} fill="#FFDF6D" opacity={0.18} />
    <Sprig transform="translate(169 90) rotate(-8)" color="#8FA44B" />
    <Ellipse cx={97} cy={96} rx={86} ry={12} fill="#704035" />
    <Circle cx={80} cy={31} r={12} fill="#884335" />
    <Circle cx={80} cy={31} r={7} fill="#512B38" />
    <Circle cx={131} cy={31} r={12} fill="#884335" />
    <Circle cx={131} cy={31} r={7} fill="#512B38" />
    <Ellipse cx={106} cy={88} rx={39} ry={31} fill="#7D422E" />
    <Ellipse cx={105} cy={52} rx={38} ry={32} fill="#B66538" />
    <Ellipse cx={105} cy={61} rx={17} ry={14} fill="#FFDA97" />
    <Ellipse cx={105} cy={55} rx={7} ry={4.5} fill="#3E2131" />
    <Path d="M105 58V63Q100 68 97 64M105 63Q111 68 113 64" fill="none" stroke="#452535" strokeWidth={2} />
    <Circle cx={88} cy={48} r={3} fill="#2E2141" />
    <Circle cx={87.22} cy={47.1} r={1.02} fill="#FFFFFF" />
    <Circle cx={122} cy={48} r={3} fill="#2E2141" />
    <Circle cx={121.22} cy={47.1} r={1.02} fill="#FFFFFF" />
    <Ellipse cx={82} cy={56} rx={4} ry={2.4} fill="#FF9283" />
    <Ellipse cx={128} cy={56} rx={4} ry={2.4} fill="#FF9283" />
    <Path d="M115 74H153L158 94L150 103H115Q103 91 115 74" fill="#58B7AC" />
    <Rect x={109} y={71} width={48} height={7} rx={3} fill="#D6FFCB" />
    <Ellipse cx={133} cy={70} rx={23} ry={4} fill="#D3761D" />
    <Path d="M115 72L119 74V80Q123 82 125 74H136V86Q140 90 142 75L153 73" fill="none" stroke="#FFBD28" strokeWidth={4} />
    <Ellipse cx={84} cy={85} rx={14} ry={11} fill="#96502C" />
    <Path d="M89 83L110 74" fill="none" stroke="#F3B158" strokeWidth={3.4} />
    <G transform="translate(111 74) rotate(65)">
      <Rect x={-6} y={-8} width={12} height={16} rx={5} fill="#FFBD32" />
      <Path d="M-4 -3H4M-4 2H4" fill="none" stroke="#D47928" strokeWidth={1.8} />
    </G>
    <G transform="translate(51 33) rotate(22)">
      <Ellipse cx={-2} cy={-6} rx={4} ry={7} fill="#FFF9EA" />
      <Ellipse cx={4} cy={-6} rx={4} ry={7} fill="#FFF2BB" />
      <Ellipse cx={0} cy={0} rx={9} ry={6} fill="#FFBB30" />
      <Path d="M-4 -4V4M1 -4V4" fill="none" stroke="#623744" strokeWidth={3} />
      <Circle cx={6} cy={-1} r={1} fill="#2E2141" />
    </G>
    <Path d="M9 67Q13 56 21 57M28 57Q41 60 43 52M44 46L46 42" fill="none" stroke="#FFE7AD" strokeWidth={1.6} />
    <Daisy transform="translate(162 94) scale(0.8)" />
    <Daisy transform="translate(45 86) scale(0.9)" />
    <Spark x={159} y={32} size={5} />
    <Spark x={62} y={66} size={4} />
    <Spark x={118} y={11} size={3} />
  </Scene>;
}

function MeadowRabbit({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={135} cy={35} r={53} fill="#DCFF97" opacity={0.12} />
    <Circle cx={48} cy={54} r={16} fill="#FFFEAB" opacity={0.12} />
    <Path d="M-12 111Q62 69 91 79Q137 59 184 59V110Z" fill="#458E5B" />
    <G transform="translate(97 39) rotate(-31)">
      <Ellipse cx={0} cy={-10} rx={10} ry={27} fill="#FFF1D8" />
      <Ellipse cx={0} cy={-10} rx={5} ry={20} fill="#FFB3AB" />
    </G>
    <G transform="translate(132 37) rotate(23)">
      <Ellipse cx={0} cy={-10} rx={10} ry={26} fill="#FFF1D8" />
      <Ellipse cx={0} cy={-10} rx={5} ry={20} fill="#FFB3AB" />
    </G>
    <Ellipse cx={115} cy={64} rx={39} ry={30} fill="#FFDBBD" />
    <Ellipse cx={115} cy={60} rx={39} ry={29} fill="#FFF3DA" />
    <Ellipse cx={115} cy={49} rx={32} ry={21} fill="#FFF3DA" />
    <Path d="M91 56Q96 62 101 56M129 56Q134 62 139 56" fill="none" stroke="#4C313B" strokeWidth={2.8} />
    <Path d="M111 60Q115 58 119 60L115 64Z" fill="#C4646B" />
    <Path d="M108 65Q111 69 115 64Q119 69 122 65" fill="none" stroke="#684249" strokeWidth={1.65} />
    <Ellipse cx={94} cy={64} rx={4} ry={2.4} fill="#FF9283" />
    <Ellipse cx={136} cy={64} rx={4} ry={2.4} fill="#FF9283" />
    <Path d="M16 111Q54 74 106 82T186 71V111Z" fill="#28735B" />
    <Ellipse cx={99} cy={83} rx={8} ry={4.6} fill="#FFEDD1" />
    <Ellipse cx={131} cy={83} rx={8} ry={4.6} fill="#FFEDD1" />
    <Sprig transform="translate(49 97) rotate(-12) scale(0.9)" color="#99CB55" />
    <Leaf transform="translate(77 98) rotate(17)" color="#96CE6A" />
    <Leaf transform="translate(152 102) rotate(-30)" color="#65BA72" />
    <Daisy transform="translate(75 79)" />
    <Daisy transform="translate(40 90) scale(0.63)" />
    <Daisy transform="translate(158 82) scale(1.2)" />
    <Daisy transform="translate(138 97) scale(0.65)" />
    <G transform="translate(55 33) rotate(18)">
      <Path d="M0 0C-18 5 -15 -13 0 0C2 -15 14 -12 0 0" fill="#FF9D8A" />
      <Path d="M0 0L-2 4" fill="none" stroke="#693C49" strokeWidth={2} />
    </G>
    <Spark x={42} y={48} size={4} color="#FFCE53" />
    <Spark x={116} y={15} size={4} />
    <Spark x={164} y={37} size={5} color="#FFCE53" />
  </Scene>;
}

export const woodlandIllustrations = {
  nightOwl: NightOwl,
  hedgehog: Hedgehog,
  raccoon: Raccoon,
  acorn: Acorn,
  honeyBear: HoneyBear,
  meadowRabbit: MeadowRabbit,
};
