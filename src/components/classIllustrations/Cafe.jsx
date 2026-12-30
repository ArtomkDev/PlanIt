import React from 'react';
import { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { Leaf, Scene, Spark } from './Scene';

function Plate({ transform, color, shade }) {
  return <G transform={transform}>
    <Ellipse cx={0} cy={4} rx={62} ry={11} fill={shade} />
    <Ellipse cx={0} cy={0} rx={63} ry={12} fill={color} />
    <Ellipse cx={0} cy={0} rx={48} ry={8} fill={shade} opacity={0.68} />
    <Path d="M-57 1Q-43 7 -30 7" fill="none" stroke="#FFF9EA" strokeWidth={2} />
  </G>;
}

function Pancake({ transform }) {
  return <G transform={transform}>
    <Rect x={-42} y={-2} width={84} height={12} rx={6} fill="#C26832" />
    <Ellipse cx={0} cy={5} rx={42} ry={10} fill="#CC672D" />
    <Ellipse cx={0} cy={1} rx={43} ry={11} fill="#FFDA83" />
    <Ellipse cx={0} cy={0} rx={40} ry={9} fill="#F49935" />
  </G>;
}

function Strawberry({ transform }) {
  return <G transform={transform}>
    <Path d="M0 13C-7 10 -20 -10 -3 -10H3C19 -10 7 10 0 13Z" fill="#F03654" />
    <Path d="M1 12Q9 2 7 -7Q16 -1 1 12" fill="#BA2D43" />
    <Path d="M-5 -3h.1M0 -1h.1M5 -4h.1M-2 4h.1M3 5h.1" fill="none" stroke="#FFE488" strokeWidth={2} />
    <Path d="M-9 -8L-6 -12L-1 -10L0 -15L4 -10L9 -11L6 -7L1 -8L-2 -5L-4 -8Z" fill="#52AC5D" />
  </G>;
}

function CitrusSlice({ transform }) {
  return <G transform={transform}>
    <Circle cx={0} cy={0} r={22} fill="#FF9632" />
    <Circle cx={0} cy={0} r={19} fill="#FFF3BF" />
    {[0, 45, 90, 135, 180, 225, 270, 315].map(angle =>
      <Path key={angle} transform={`rotate(${angle})`} d="M-5 -16Q0 -18 5 -16L0 -3Z"
        fill={angle % 90 ? '#FFB52D' : '#FFCB38'} />)}
    <Circle cx={0} cy={0} r={2} fill="#FFE090" />
  </G>;
}

function Pancakes({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M-5 115Q45 77 105 81L184 73V116Z" fill="#994829" opacity={0.55} />
    <Circle cx={119} cy={57} r={62} fill="#FFC76A" opacity={0.13} />
    <Circle cx={119} cy={57} r={47} fill="#FFC76A" opacity={0.13} />
    <Plate transform="translate(110 85) scale(0.99)" color="#9DE4EF" shade="#459EB7" />
    <Pancake transform="translate(112 70)" />
    <Pancake transform="translate(112 58)" />
    <Pancake transform="translate(112 46)" />
    <Pancake transform="translate(112 34)" />
    <Path fill="#A84029"
      d="M80 34Q104 21 138 32L143 46Q137 53 134 47V42Q125 42 121 44V69Q114 76 111 69L110 50Q108 44 101 46V54Q96 60 92 54L91 41Q88 37 80 34" />
    <Path d="M114 49V60M95 45V50" fill="none" stroke="#FFA43C" strokeWidth={2} />
    <Path d="M94 26L109 20L127 26V33L109 38L94 32Z" fill="#FFF1A7" />
    <Path d="M94 26L109 31L127 26V33L109 38L94 32Z" fill="#FFCD45" />
    <Path d="M94 26L109 20L127 26L109 31Z" fill="#FFF8D4" />
    <G transform="translate(78 84)">
      <Circle cx={0} cy={0} r={8} fill="#4845A1" />
      <Circle cx={11} cy={-2} r={6} fill="#282E68" />
      <Circle cx={-2} cy={-3} r={2.5} fill="#9387EC" />
      <Circle cx={10} cy={-3} r={1.6} fill="#7375CB" />
    </G>
    <Strawberry transform="translate(154 81) rotate(43) scale(0.95)" />
    <Spark x={60} y={24} size={6} color="#FFCE53" />
    <Spark x={41} y={56} size={4} />
    <Spark x={157} y={19} size={4} />
    <Spark x={134} y={10} size={3} />
    <Path d="M41 33L32 27 M40 40L27 39" fill="none" stroke="#FFE28B" strokeWidth={1.9} />
  </Scene>;
}

function Lemonade({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={109} cy={53} r={48} fill="#FFF78C" opacity={0.12} />
    <Path d="M-5 115Q45 77 105 81L184 73V116Z" fill="#20696A" opacity={0.55} />
    <Ellipse cx={115} cy={92} rx={58} ry={6} fill="#175E62" />
    <CitrusSlice transform="translate(146 39) scale(1.11)" />
    <Leaf transform="translate(106 43) rotate(-46) scale(1.4)" color="#6CD556" />
    <Leaf transform="translate(106 37) rotate(3)" color="#A3EB64" />
    <Path d="M114 47L130 10L151 7" fill="none" stroke="#FF7575" strokeWidth={5.4} />
    <Path d="M123 26L127 28M127 16L131 18M137 11L136 8M147 10L146 7" fill="none" stroke="#FFF0D3" strokeWidth={3} />
    <Path d="M78 33H148L140 87Q138 95 113 95Q86 95 86 87Z" fill="#CBFFEF" />
    <Path d="M83 44Q105 38 124 44Q133 46 143 41L136 86Q113 93 90 86Z" fill="#FFCD32" />
    <Path d="M87 69Q113 64 138 70L136 86Q113 93 90 86Z" fill="#FF8A33" />
    <G transform="translate(99 45) rotate(16)">
      <Rect x={-9} y={-8} width={19} height={19} rx={4} fill="#FFF9EA" opacity={0.74} />
    </G>
    <G transform="translate(127 53) rotate(-15)">
      <Rect x={-9} y={-8} width={18} height={18} rx={4} fill="#FFF9EA" opacity={0.61} />
    </G>
    <CitrusSlice transform="translate(117 73) scale(0.65)" />
    <Path d="M91 57L94 79" fill="none" stroke="#FFF9EA" strokeWidth={3} opacity={0.9} />
    <Path d="M113 55h.1M98 66h.1M131 75h.1M121 44h.1" fill="none" stroke="#FFF9EA" strokeWidth={3} />
    <Leaf transform="translate(67 92) rotate(-56)" color="#6DCD68" />
    <CitrusSlice transform="translate(68 81) scale(0.84)" />
    <Spark x={56} y={38} size={6} color="#FFCE53" />
    <Spark x={155} y={75} size={5} />
    <Spark x={29} y={62} size={4} />
    <Circle cx={67} cy={22} r={4} fill="none" stroke="#B2F9DB" strokeWidth={1.5} />
    <Circle cx={164} cy={61} r={3} fill="none" stroke="#FFF9EA" strokeWidth={1.5} />
  </Scene>;
}

function RiceBall({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M-5 115Q45 77 105 81L184 73V116Z" fill="#2D5957" opacity={0.55} />
    <Circle cx={119} cy={47} r={40} fill="#FF6B65" />
    <Leaf transform="translate(159 81) rotate(22) scale(1.8)" color="#96C972" />
    <Leaf transform="translate(74 81) rotate(-46) scale(1.6)" color="#72BA76" />
    <Plate transform="translate(107 84) scale(1.1)" color="#FFC084" shade="#CC5B49" />
    <G transform="translate(84 78) scale(0.84)">
      <Path d="M-33 0Q-42 -4 -37 -16L-12 -55Q-1 -70 11 -55L36 -16Q42 0 28 0Z" fill="#E3BFAC" />
      <Path d="M-31 -4Q-42 -6 -37 -16L-12 -55Q-1 -70 11 -55L32 -18Q39 -4 25 -4Z" fill="#FFF6D9" />
      <Path d="M-15 -24H14L17 0H-17Z" fill="#1D4639" />
      <Path d="M-11 -21H-7L-6 -2H-10Z" fill="#57A693" opacity={0.45} />
      <Path fill="none" stroke="#D9B28E" strokeWidth={2.3}
        d="M-17 -38L-14 -40M-6 -33L-8 -36 M5 -46L7 -44M16 -32L19 -29 M21 -16L23 -18 M-25 -19L-23 -22" />
    </G>
    <G transform="translate(128 84) scale(0.96)">
      <Path d="M-33 0Q-42 -4 -37 -16L-12 -55Q-1 -70 11 -55L36 -16Q42 0 28 0Z" fill="#E3BFAC" />
      <Path d="M-31 -4Q-42 -6 -37 -16L-12 -55Q-1 -70 11 -55L32 -18Q39 -4 25 -4Z" fill="#FFF6D9" />
      <Path d="M-15 -24H14L17 0H-17Z" fill="#162D34" />
      <Path d="M-11 -21H-7L-6 -2H-10Z" fill="#57A693" opacity={0.45} />
      <Path fill="none" stroke="#D9B28E" strokeWidth={2.3}
        d="M-17 -38L-14 -40M-6 -33L-8 -36 M5 -46L7 -44M16 -32L19 -29 M21 -16L23 -18 M-25 -19L-23 -22" />
    </G>
    <Path d="M63 35h.1M74 23h.1M42 46h.1" fill="none" stroke="#FFAA8F" strokeWidth={3} />
    <G transform="translate(77 98) rotate(-9)">
      <Path d="M0 0H93M0 -5H94" fill="none" stroke="#732E38" strokeWidth={3.3} />
      <Path d="M64 0H91M65 -5H92" fill="none" stroke="#FA715D" strokeWidth={3.3} />
    </G>
    <Spark x={40} y={26} size={4} />
    <Spark x={159} y={18} size={5} />
    <Spark x={27} y={76} size={3} color="#FFCE53" />
  </Scene>;
}

function Shortcake({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Circle cx={108} cy={65} r={64} fill="#FFE3B1" opacity={0.13} />
    <Circle cx={108} cy={65} r={48} fill="#FFE3B1" opacity={0.13} />
    <Path d="M-5 115Q45 77 105 81L184 73V116Z" fill="#A0477E" opacity={0.55} />
    <Plate transform="translate(108 85)" color="#F8D1F5" shade="#B36BBC" />
    <Path d="M63 83Q97 93 154 86Q166 85 156 81Z" fill="#AD5184" opacity={0.6} />
    <Path d="M63 49L118 26Q154 29 156 46V82L63 87Z" fill="#F69152" />
    <Path d="M63 49L156 46V79L63 84Z" fill="#FFCE88" />
    <Path d="M63 60L156 55V68L63 73Z" fill="#FFF5D8" />
    <Path d="M63 60L156 55V59L63 64Z" fill="#DF3D60" />
    <G transform="translate(76 70)">
      <Path d="M-6 0Q0 -15 6 -1Z" fill="#F15A66" />
      <Circle cx={1} cy={-3} r={1} fill="#FFC283" />
    </G>
    <G transform="translate(96 69)">
      <Path d="M-6 0Q0 -15 6 -1Z" fill="#F15A66" />
      <Circle cx={1} cy={-3} r={1} fill="#FFC283" />
    </G>
    <G transform="translate(116 68)">
      <Path d="M-6 0Q0 -15 6 -1Z" fill="#F15A66" />
      <Circle cx={1} cy={-3} r={1} fill="#FFC283" />
    </G>
    <G transform="translate(136 67)">
      <Path d="M-6 0Q0 -15 6 -1Z" fill="#F15A66" />
      <Circle cx={1} cy={-3} r={1} fill="#FFC283" />
    </G>
    <Path fill="#FFF4D6"
      d="M60 46Q58 44 65 42L116 24Q149 24 158 40V51Q156 57 150 51Q140 47 134 54Q128 58 121 51Q117 48 110 52Q98 60 93 54Q85 49 78 54Q65 64 60 54Z" />
    <Path d="M137 53Q151 48 156 53V82L137 83Z" fill="#CE6040" opacity={0.26} />
    <Path d="M91 40Q82 37 92 33Q89 26 98 24Q106 23 109 14Q126 26 123 34Q135 43 101 43Z" fill="#FFFDEF" />
    <Strawberry transform="translate(127 24) rotate(28) scale(1.25)" />
    <Strawberry transform="translate(58 80) rotate(-50) scale(0.9)" />
    <Leaf transform="translate(141 31) rotate(63) scale(0.83)" color="#83D978" />
    <Spark x={62} y={25} size={6} color="#FFCE53" />
    <Spark x={39} y={46} size={4} />
    <Spark x={160} y={14} size={4} />
    <Path d="M80 15h.1M31 76h.1M168 63h.1" fill="none" stroke="#FFD6C4" strokeWidth={3} />
  </Scene>;
}

function Latte({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M-5 115Q45 77 105 81L184 73V116Z" fill="#A55839" opacity={0.55} />
    <G transform="translate(99 32)">
      <Path d="M0 2C-10 -10 15 -13 6 -28 M13 4C9 -7 26 -6 22 -19" fill="none" stroke="#FFFBD4" strokeWidth={3} opacity={0.6} />
    </G>
    <Plate transform="translate(108 87) scale(0.97)" color="#FFDA8F" shade="#D28044" />
    <Path d="M142 47Q174 39 165 61Q160 72 137 73" fill="none" stroke="#8CEBDB" strokeWidth={8} />
    <Path d="M68 44Q69 85 100 90H121Q146 84 150 44Z" fill="#20A5A6" />
    <Path d="M68 43Q70 84 106 86Q135 86 140 44Z" fill="#60E0CC" />
    <Ellipse cx={109} cy={43} rx={41} ry={13} fill="#B8FFF4" />
    <Ellipse cx={109} cy={44} rx={36} ry={10} fill="#A84D38" />
    <Ellipse cx={109} cy={44} rx={31} ry={8} fill="#DF8A49" />
    <Path d="M109 51C68 40 100 35 109 42C119 34 149 41 109 51" fill="#FFF4C9" />
    <Path d="M82 60L86 66" fill="none" stroke="#FFF9EA" strokeWidth={3} />
    <G transform="translate(70 90) rotate(-14)">
      <Ellipse cx={0} cy={0} rx={7} ry={4.6} fill="#4D2634" />
      <Path d="M-6 -1Q0 -3 5 2Q0 0 -6 -1" fill="#BE6944" />
    </G>
    <G transform="translate(156 85) rotate(-22)">
      <Ellipse cx={0} cy={0} rx={7} ry={4.6} fill="#4D2634" />
      <Path d="M-6 -1Q0 -3 5 2Q0 0 -6 -1" fill="#BE6944" />
    </G>
    <G transform="translate(49 79) rotate(-21)">
      <Circle cx={0} cy={0} r={14} fill="#FFB858" />
      <Circle cx={0} cy={0} r={11} fill="#FFD58C" />
      <Path d="M3 -6h.1M-5 -3h.1M4 4h.1M-3 6h.1" fill="none" stroke="#874536" strokeWidth={4} />
    </G>
    <Spark x={66} y={18} size={6} color="#FFCE53" />
    <Spark x={40} y={46} size={3} />
    <Spark x={151} y={23} size={5} />
  </Scene>;
}

function Ramen({ hasTimeBadge }) {
  return <Scene hasTimeBadge={hasTimeBadge}>
    <Path d="M-5 115Q45 77 105 81L184 73V116Z" fill="#721D33" opacity={0.55} />
    <Ellipse cx={108} cy={94} rx={48} ry={6} fill="#64212F" />
    <G transform="translate(56 41)">
      <Path d="M0 2C-10 -10 15 -13 6 -28 M13 4C9 -7 26 -6 22 -19" fill="none" stroke="#FFFBD4" strokeWidth={3} opacity={0.6} />
    </G>
    <Ellipse cx={109} cy={57} rx={55} ry={15} fill="#FFF5CF" />
    <Ellipse cx={109} cy={56} rx={51} ry={12} fill="#DE7434" />
    <G transform="translate(142 48) rotate(19)">
      <Rect x={-11} y={-15} width={23} height={26} rx={2} fill="#155454" />
      <Path d="M-5 -11V-2M1 -12V-6" fill="none" stroke="#3E9670" strokeWidth={2} />
    </G>
    <Path d="M91 26L165 6M91 27L167 13" fill="none" stroke="#FFDB91" strokeWidth={3.5} />
    <Path d="M141 12L165 6M142 18L167 13" fill="none" stroke="#753242" strokeWidth={3.5} />
    <G transform="translate(95 24)">
      <Path d="M0 0C-8 11 6 17 0 26Q-3 32 3 36" fill="none" stroke="#FFE785" strokeWidth={3.3} />
    </G>
    <G transform="translate(100 23)">
      <Path d="M0 0C-8 11 6 17 0 26Q-3 32 3 36" fill="none" stroke="#FFE785" strokeWidth={3.3} />
    </G>
    <G transform="translate(105 22)">
      <Path d="M0 0C-8 11 6 17 0 26Q-3 32 3 36" fill="none" stroke="#FFE785" strokeWidth={3.3} />
    </G>
    <G transform="translate(110 21)">
      <Path d="M0 0C-8 11 6 17 0 26Q-3 32 3 36" fill="none" stroke="#FFE785" strokeWidth={3.3} />
    </G>
    <G transform="translate(82 52) rotate(28)">
      <Ellipse cx={0} cy={0} rx={17} ry={13} fill="#FFFBDC" />
      <Circle cx={2} cy={0} r={8.6} fill="#FFB837" />
      <Circle cx={4} cy={-3} r={3} fill="#FFD45B" />
    </G>
    <G transform="translate(132 47) rotate(37)">
      <Ellipse cx={0} cy={0} rx={5} ry={3} fill="#68B144" />
      <Ellipse cx={0} cy={0} rx={2.5} ry={1.3} fill="#CFFF7E" />
    </G>
    <G transform="translate(139 54) rotate(-12)">
      <Ellipse cx={0} cy={0} rx={5} ry={3} fill="#68B144" />
      <Ellipse cx={0} cy={0} rx={2.5} ry={1.3} fill="#CFFF7E" />
    </G>
    <G transform="translate(121 54)">
      <Ellipse cx={0} cy={0} rx={5} ry={3} fill="#68B144" />
      <Ellipse cx={0} cy={0} rx={2.5} ry={1.3} fill="#CFFF7E" />
    </G>
    <Path d="M54 56Q106 75 164 56Q154 88 126 91V95H91V91Q63 86 54 56" fill="#FCF1C3" />
    <Path d="M60 65Q105 80 158 65Q154 74 149 78Q104 87 69 78Z" fill="#25889E" />
    <Path d="M75 74L91 76 M139 74L147 72" fill="none" stroke="#9CE5DA" strokeWidth={2} />
    <Spark x={44} y={74} size={5} color="#FFCE53" />
    <Spark x={123} y={34} size={4} />
    <Spark x={75} y={14} size={4} />
    <Path d="M28 52h.1M161 37h.1" fill="none" stroke="#FFCE53" strokeWidth={3} />
  </Scene>;
}

export const cafeIllustrations = {
  pancakes: Pancakes,
  lemonade: Lemonade,
  riceBall: RiceBall,
  shortcake: Shortcake,
  latte: Latte,
  ramen: Ramen,
};
