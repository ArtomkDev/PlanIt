import React from 'react';
import Svg, { Circle, Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';

// The 320 × 160 drawing keeps both edges intact. Extend each contour from its valley
// with relative segments so the next headland always moves by exactly the added width.
function hills(extra, span, rise) {
  let path = '';
  for (let x = 0, i = 0; x < extra; i++) {
    const width = Math.min(extra - x, Math.round(span * (1 + 0.22 * Math.sin(4 * i))));
    const peak = Math.round(width * (i % 2 ? 0.61 : 0.43));
    const height = Math.round(Math.min(1, width / span) * rise * (0.7 + 0.2 * Math.cos(i * 2)));
    path += `c${peak / 2} 0 ${peak / 2} -${height} ${peak} -${height}`;
    path += `c${(width - peak) / 2} 0 ${(width - peak) / 2} ${height} ${width - peak} ${height}`;
    x += width;
  }
  return path;
}

function accents(extra, spacing, draw) {
  const count = Math.floor((extra + spacing / 2) / spacing);
  return Array.from({ length: count }, (_, i) => draw(160 + (i + 0.35) * spacing, i));
}

function offset(x) {
  return `translate(${x} 0)`;
}

function Blossom({ transform }) {
  return <G transform={transform}>
    {[0, 72, 144, 216, 288].map(angle => <Path key={angle} transform={`rotate(${angle})`}
      d="M0 1C-9-2-11-12-3-15L0-12L3-15C11-12 9-2 0 1Z" fill="#FFF5F2" />)}
    <Circle r={5} fill="#FFADC1" />
    <Circle r={2.6} fill="#FFDE90" />
  </G>;
}

function Sakura({ extra = 0 }) {
  return <>
    <Path d={`M0 67Q16 48 36 59Q58 44 75 76Q98 73 121 110${hills(extra, 195, 48)}h80q22-23 45-16q19-30 37-20q18-30 37-20V160H0Z`} fill="#FFB6C6" />
    <Path d={`M0 90Q22 69 52 94Q66 91 77 107Q103 98 132 127h81${hills(extra, 227, 36)}q30-16 44-13q32-28 63-30V160H0Z`} fill="#EC77A6" />
    <Path d={`M0 114Q43 89 87 141${hills(extra, 301, 25)}l124 11q30-24 49-18q20-22 32-19q3-19 28-25V160H0Z`} fill="#A64B88" />
    <Path d="M0 14Q35 32 68 24Q54 30 39 30L53 45Q29 26 0 24Z" fill="#914579" />
    <Blossom transform="translate(12 20) rotate(-20) scale(1.2)" />
    <Blossom transform="translate(34 35) scale(.82)" />
    <Blossom transform="translate(55 24) rotate(15) scale(.61)" />
    <Path d="M41 67Q51 57 55 62Q51 72 41 67M15 90Q27 89 25 100Q16 98 15 90" fill="#FFF5F2" />
    <G transform={offset(extra)}>
      <Path d="M320 42Q292 64 245 63L280 66Q276 75 262 82Q285 76 289 63L320 53Z" fill="#914579" />
      <Blossom transform="translate(305 50) rotate(20) scale(1.3)" />
      <Blossom transform="translate(280 66) scale(.75)" />
      <Path d="M303 88Q315 80 315 88Q310 94 303 88M275 17Q284 6 290 14Q284 21 275 17" fill="#FFF5F2" />
    </G>
    {accents(extra, 157, (x, i) => <G key={i} transform={`translate(${x} ${60 + i % 3 * 12}) rotate(${27 * i})`}>
      <Path d="M-6 0Q-2-7 6-4Q4 2-6 0M-25 21Q-16 21-18 28Q-24 27-25 21" fill="#FFF5F2" />
      <Path d="M-45-23Q-39-32-34-26Q-38-20-45-23M21 9Q32 4 33 12Q24 15 21 9" fill="#FFABC1" />
    </G>)}
  </>;
}

function Linen({ extra = 0 }) {
  return <>
    <Circle cx={43 + extra * 0.12} cy={41} r={24} fill="#FFF7D8" />
    {extra >= 325 && <Path d="M304 56Q298 47 305 33Q312 46 307 56ZM316 55Q309 40 317 25Q325 40 319 55Z" fill="#E99B62" />}
    <Path d={`M0 72Q49 29 116 78L185 98${hills(extra, 325, 52)}q88-67 135-46V160H0Z`} fill="#E99B62" />
    <Path d={`M0 67C82 70 123 124 203 100${hills(extra, 231, 27)}c80-24 91-32 117-27V160H0Z`} fill="#FFDB94" />
    <Path d={`M0 106Q57 73 141 125${hills(extra, 272, 37)}q117-51 179-29V160H0Z`} fill="#D4794E" />
    <Path d={`M0 128Q36 97 104 142${hills(extra, 407, 29)}q152-6 216-33V160H0Z`} fill="#A34D3D" />
    <G transform={offset(extra)}>
      <Path d="M279 36Q285 33 291 39Q294 31 303 31M263 18Q269 15 273 20Q275 14 281 14" fill="none" stroke="#914630" strokeLinecap="round" strokeWidth={2.3} />
      <Path d="M284 75Q276 63 285 43Q293 65 287 75V80H284ZM299 73Q292 65 300 53Q306 64 302 73V77H299Z" fill="#894331" />
    </G>
    <Path d="M19 96Q10 85 19 64Q27 81 22 96V104H19Z" fill="#894331" />
  </>;
}

function Lagoon({ extra = 0 }) {
  return <>
    <Circle cx={284 + extra} cy={32} r={17} fill="#FFF8C7" />
    <Path d={`M0 64H${320 + extra}V160H0Z`} fill="#53DEC9" />
    {extra >= 220 && <Path transform={offset(extra * 0.62)} fill="#51BFBC"
      d="M108 64Q124 60 131 54Q139 46 148 50Q158 55 165 55Q183 55 198 64Z" />}
    <Path transform={offset(extra)} d="M224 64Q257 60 270 51T303 41L320 34V64Z" fill="#218591" />
    <Path d={`M0 86C77 67 143 112 210 89${hills(extra, 298, 17)}q70-21 110-8V160H0Z`} fill="#0BB0BE" />
    <Path d={`M0 99C109 141 184 140 254 108${hills(extra, 349, 16)}q34-15 66-15V160H0Z`} fill="#087BAD" />
    <Path d={`M0 124Q97 160 206 140${hills(extra, 276, 29)}q82-25 114-18V160H0Z`} fill="#135791" />
    <G transform={offset(extra * 0.16)}>
      <Path d="M14 66H60L52 73H24Z" fill="#125377" />
      <Path d="M19 62L40 26V62Z" fill="#FFFEF3" stroke="#498EC0" strokeWidth={1.5} strokeLinejoin="round" />
      <Path d="M44 35Q56 44 57 62H44Z" fill="#FF936A" />
      <Path d="M8 83H30M41 78H54M9 112H22" stroke="#D8FFFA" strokeWidth={2.6} strokeLinecap="round" />
    </G>
    <G stroke="#D8FFFA" strokeWidth={2.6} strokeLinecap="round">
      <Path transform={offset(extra)} d="M270 91H290M297 87H301M255 70H271M283 74H296" />
      {accents(extra, 196, (x, i) => <Path key={i} d={`M${x} ${i % 2 ? 101 : 74}h16m7 5h6m-74 19h11`} />)}
    </G>
  </>;
}

function Fir({ x, y, scale }) {
  return <Path transform={`translate(${x} ${y}) scale(${scale})`}
    d="M0 0L-14 28H-8L-21 50H-12L-29 76H29L12 50H21L8 28H14Z" />;
}

function Peaks({ extra, fill, snow, y }) {
  return accents(extra, 196, (x, i) => <G key={i}
    transform={`translate(${x} ${y + i % 3 * 9}) scale(${i % 2 ? -1.15 : 1} ${i % 2 ? 1.15 : 1})`}>
    <Path d="M-133 65L-50 23L-34 32L0 0L58 43L71 37L133 73V103H-133Z" fill={fill} />
    <Path d="M-25 24L0 0L29 22L8 14L3 18L-4 12Z" fill={snow} />
  </G>);
}

function Pine({ extra = 0 }) {
  return <>
    <Circle cx={46} cy={30} r={17} fill="#E9FFC9" />
    <Peaks extra={extra} y={33} fill="#5CB7A2" snow="#D4F1D1" />
    <Path d={`M0 62L63 34L136 85${hills(extra, 278, 25)}l72-21 52-38 60 29V160H0Z`} fill="#5CB7A2" />
    <Path d="M34 47L63 34L81 47L60 41L57 45L52 42Z" fill="#D4F1D1" />
    <Path transform={offset(extra)} d="M235 44L260 26L294 42L265 36L261 40L253 36Z" fill="#D4F1D1" />
    <Path d={`M0 86Q51 43 113 84T216 82${hills(extra, 315, 16)}q41-43 104-17V160H0Z`} fill="#339180" />
    <G fill="#176D60">
      <Fir x={38} y={55} scale={1.1} />
      <Fir x={69} y={79} scale={0.8} />
      <Fir x={269 + extra} y={65} scale={1} />
      <Fir x={288 + extra} y={79} scale={0.85} />
      {accents(extra, 254, (x, i) => <G key={i}>
        <Fir x={x} y={64 + i % 2 * 14} scale={1.1} />
        <Fir x={x + 24} y={87} scale={0.73} />
        {i % 2 === 0 && <Fir x={x - 18} y={95} scale={0.65} />}
      </G>)}
    </G>
    <G fill="#0C4342">
      <Fir x={7} y={32} scale={1.8} />
      <Fir x={52} y={92} scale={1} />
      <Fir x={315 + extra} y={35} scale={1.75} />
      <Fir x={270 + extra} y={94} scale={0.95} />
      <Path d={`M0 122Q64 100 154 138${hills(extra, 290, 27)}q93-34 166-20V160H0Z`} />
    </G>
    <G fill="#DBF3A4">
      <Circle cx={15} cy={74} r={2} />
      <Circle cx={33} cy={98} r={1.6} />
      <Circle cx={291 + extra} cy={92} r={2.2} />
      <Circle cx={308 + extra} cy={75} r={1.5} />
    </G>
  </>;
}

function Dusk({ extra = 0 }) {
  const sun = extra * 0.24;
  return <>
    <Circle cx={46 + sun} cy={66} r={37} fill="#FFCF86" opacity={0.3} />
    <Circle cx={46 + sun} cy={66} r={27} fill="#FFE0A2" />
    <Path d={`M0 74H${320 + extra}V160H0Z`} fill="#DD5670" />
    <Path d={`M0 74H${320 + extra}V78H0Z`} fill="#FFB277" />
    <Path transform={offset(sun)} d="M22 82H69L60 85H28ZM35 90H62L40 93ZM42 98H54L43 100Z" fill="#FFB277" />
    <Path d="M0 69Q22 75 37 86H0Z" fill="#A14269" />
    <Path d="M0 78Q34 87 49 116H0Z" fill="#762F5B" />
    {extra >= 160 && <Path transform={offset(extra * 0.58)} fill="#BA506B"
      d="M91 74Q121 69 133 61Q152 47 169 56Q179 61 191 61Q203 62 223 74Z" />}
    <G transform={offset(extra)}>
      <Path d="M216 89Q263 62 288 66L320 48V89Z" fill="#A14269" />
      <Path d="M223 112Q254 85 278 86Q303 84 320 66V112Z" fill="#762F5B" />
      <Path d="M267 47Q276 43 281 51Q284 40 294 40M291 25Q298 21 302 28Q304 21 310 21" fill="none" stroke="#5C284D" strokeLinecap="round" strokeWidth={2.3} />
    </G>
    <Path d={`M0 96Q20 99 50 114Q130 140 235 121${hills(extra, 356, 22)}l85-34V160H0Z`} fill="#442042" />
    <G fill="none" stroke="#FA8F8E" strokeLinecap="round" strokeWidth={2}>
      <Path d={`M14 108H21M${302 + extra} 92h-20m11 5h-17`} />
      {accents(extra, 212, (x, i) => <Path key={i} d={`M${x} ${i % 2 ? 84 : 99}h27m-16 5h6`} />)}
    </G>
  </>;
}

export function Stars({ extra = 0 }) {
  return <G fill="#FFF5DA">
    <Circle cx={23} cy={23} r={1.6} />
    <Circle cx={51} cy={71} r={2} />
    <Circle cx={78} cy={39} r={1.3} />
    <Circle cx={261 + extra} cy={58} r={1.5} />
    <Circle cx={286 + extra} cy={88} r={2} />
    <Circle cx={306 + extra} cy={22} r={1.5} />
    <Path d="M40 37L42 43L48 45L42 47L40 53L38 47L32 45L38 43Z" />
    <Path transform={offset(extra)} d="M287 38L289 43L294 45L289 47L287 53L285 47L280 45L285 43Z" />
    {accents(extra, 135, (x, i) => <G key={i} transform={`translate(${x} ${16 + i % 3 * 15})`}>
      <Circle cx={-38} cy={19} r={1.5} />
      <Circle cx={31} cy={-6} r={1.2} />
      <Circle cx={48} cy={32} r={2} />
      <Path d="M0-5L1-1L5 0L1 1L0 5L-1 1L-5 0L-1-1Z" />
    </G>)}
  </G>;
}

function Midnight({ extra = 0 }) {
  return <>
    <Stars extra={extra} />
    <Path d="M59 12A17 17 0 1 0 79 33Q56 35 59 12" fill="#FFF1C5" />
    <G stroke="#ABE7FF" strokeWidth={2} strokeLinecap="round">
      <Path d="M28 57L10 74" />
      <Path transform={offset(extra)} d="M286 9L267 26M317 42L301 56" />
    </G>
    <Peaks extra={extra} y={56} fill="#6964CB" snow="#A7BAFF" />
    <Path d={`M0 92L40 65L97 103L159 113${hills(extra, 267, 22)}l66-22 35-35 18 15 22-10 20 21V160H0Z`} fill="#6964CB" />
    <Path d="M20 79L40 65L63 81L44 73L37 77L35 73Z" fill="#A7BAFF" />
    <Path transform={offset(extra)} d="M242 74L260 56L278 71L262 66L260 70L256 65ZM287 67L300 61L310 72L300 67Z" fill="#A7BAFF" />
    <Path d={`M0 86Q53 82 110 121${hills(extra, 236, 49)}q116 0 210-42V160H0Z`} fill="#353A8D" />
    <Path d={`M0 106Q55 106 147 143${hills(extra, 301, 32)}q104-31 173-45V160H0Z`} fill="#172253" />
  </>;
}

function Frost({ extra = 0 }) {
  return <>
    <Circle cx={195 + extra * 0.6} cy={51} r={26} fill="#FFF2DA" />
    <Path d={`M0 74Q41 52 91 72T${165 + extra * 0.4} 74T${320 + extra} 61V160H0Z`} fill="#C7DFF0" />
    <Path d={`M0 82C76 72 83 94 167 91${hills(extra, 336, 17)}q74-1 153-21V160H0Z`} fill="#96BBD9" />
    {accents(extra, 228, (x, i) => <G key={i} transform={`translate(${x} 94) scale(${i % 2 ? -0.84 : 1} ${0.85 + 0.2 * Math.sin(i * 5)})`}>
      <Path d="M-56 0L-38-15L-36-34L-33-20L-26-22L-16-49L-12-32L-7-31L-3-38L10-14L19-21L24-33L29-19L57 0Z" fill="#84AAC8" />
      <Path d="M-33-18L-26-24L-16-51L-11-33L-15-37L-21-24ZM-4-40L4-21L-4-29L-9-26Z" fill="#EFF9FF" />
      <Path d="M-71-6L-30-11L-19-18L7-10L58-7L75 3H-72Z" fill="#7096BC" />
    </G>)}
    <Path d={`M0 84Q42 81 79 91C136 104 ${222 + extra} 91 ${320 + extra} 82V160H0Z`} fill="#FDFEFF" />
    <Path d={`M0 101Q25 96 108 100T${320 + extra} 96V160H0Z`} fill="#B2D9EE" />
    <Path d={`M0 112H${190 + extra * 0.6}Q${131 + extra * 0.6} 116 ${94 + extra * 0.45} 116H0Z`} fill="#8DBEDD" />
    <Path d={`M0 127C67 122 101 146 154 143${hills(extra, 412, 14)}c70-4 91-27 166-26V160H0Z`} fill="#7599C4" />
    <Path d={`M0 108C66 109 91 134 173 136${hills(extra, 313, 11)}c61 1 87-22 147-23V160H0Z`} fill="#FFFFFF" />
    <Path d={`M0 119C92 125 104 154 183 156${hills(extra, 398, 11)}c69 0 109-13 137-21V160H0Z`} fill="#BCD5ED" />
    <G transform={offset(extra)}>
      <Path d="M320 3Q312 26 310 40L287 28L275 11L283 29L262 25L285 32L310 48L305 72L272 52L267 39L269 53L249 51L273 56L303 79L292 120L300 122L314 66L320 53Z" fill="#6988AD" />
      <Path d="M320 15Q294 47 267 61L232 64L240 67L259 67L242 80L214 84L244 83L272 64L278 80L260 109L269 110L283 79L277 61L320 26Z" fill="#90AFCD" />
      <Path d="M320 25L301 55L283 57L269 47L279 60L248 67L227 61L242 69L229 75L249 70L300 61L284 91L266 90L253 82L263 94L285 95L299 79L289 135L302 133L313 60L320 48Z" fill="#385F89" />
      <Path d="M320 23Q309 30 300 53L283 55Q275 57 248 65Q270 63 284 58L302 57Z" fill="#FFFFFF" />
      <Path d="M296 113L304 70L302 96L307 95L306 101L301 102L299 113Z" fill="#D9ECF6" />
      <Path d="M221 109H258L239 111H215ZM133 124H171L163 125H147Z" fill="#FFFFFF" />
    </G>
    <Path d="M0 5Q12 22 23 35L24 10L27 39L65 68L85 67L113 55L127 41L118 54L137 51L115 58L93 70L125 68L143 62L129 71L78 76Q40 89 16 113L9 136L0 138V102L27 87L1 69L37 82L55 73L18 45L0 36Z" fill="#304D77" />
    <Path d="M0 5Q13 16 23 33L28 38L66 64Q75 65 85 64L111 54Q99 65 82 69L64 70L24 40L0 16ZM26 86Q50 70 73 70L125 66Q112 71 80 73Q57 75 26 89Z" fill="#FFFFFF" />
    <Path d="M0 130L65 137L18 137L0 144Z" fill="#95B3D8" />
    <Path transform={offset(extra)} d="M300 131L250 141L286 139L316 132Z" fill="#7FA2C6" />
    <Path d="M0 74L26 85L0 82ZM0 117L37 87Q14 109 13 127L0 131Z" fill="#759DC1" />
    <Path d="M114 71Q122 75 123 86M114 71L113 82M126 69L132 78" fill="none" stroke="#586E83" strokeWidth={1.3} />
    <G fill="#CE5241">
      <Circle cx={111} cy={83} r={4.1} />
      <Circle cx={122} cy={87} r={3.7} />
      <Circle cx={132} cy={80} r={3.3} />
    </G>
    <Path d="M75 59L74 68H77M84 58L84 67H87" stroke="#27394D" strokeWidth={2} />
    <Path d="M53 45L31 61L36 63L65 54Z" fill="#243955" />
    <Path d="M49 50Q62 28 78 29Q98 30 96 48Q94 64 73 62Q60 61 49 50Z" fill="#F47051" />
    <Path d="M49 50Q63 21 86 30L69 49L74 62Q56 61 49 50Z" fill="#8DABC4" />
    <Path d="M46 51Q67 33 79 39Q75 52 46 51ZM76 30C83 19 98 27 97 38L103 40L96 42L92 49L87 37Z" fill="#233751" />
    <Path d="M55 45Q67 39 75 42L73 45Q64 43 55 45Z" fill="#F7FAFC" />
    <Circle cx={92} cy={34} r={1.3} fill="#FFFFFF" />
  </>;
}

function Aurora({ extra = 0 }) {
  const id = React.useId();
  const bend = 186 + extra * 0.62;
  return <>
    <Defs>
      <LinearGradient id={id + 'veil'} x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor="#36509E" stopOpacity="0" />
        <Stop offset="0.48" stopColor="#3476B9" stopOpacity="0.5" />
        <Stop offset="0.88" stopColor="#56E2CB" stopOpacity="0.86" />
        <Stop offset="1" stopColor="#B2F5C9" />
      </LinearGradient>
      <LinearGradient id={id + 'mist'} x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor="#5A4ABD" stopOpacity="0" />
        <Stop offset="1" stopColor="#9885E5" stopOpacity="0.82" />
      </LinearGradient>
    </Defs>
    <Path d={`M0 78C97 96 ${bend - 8} 32 ${bend + 77} 60Q${280 + extra} 69 ${320 + extra} 50V0H0Z`} fill={`url(#${id}mist)`} />
    <Path d={`M0 39C82 94 ${bend - 87} 4 ${bend} 34S${extra + 267} 97 ${320 + extra} 69V0H0Z`} fill={`url(#${id}veil)`} opacity={0.76} />
    <Path d={`M0 67C60 98 ${bend + 64} 12 ${bend - 23} 29C${bend + 12} 17 ${bend + 42} 58 ${320 + extra} 41V0H0Z`} fill={`url(#${id}veil)`} />
    <Path d={`M0 66C57 98 ${bend + 53} 13 ${bend - 21} 29C${bend + 41} 18 60 77 0 57Z`} fill="#88F5CE" opacity={0.76} />
    {extra >= 225 && <Path d={`M${bend - 157} 45q102-46 164-10t${extra * 0.32 + 100} 3Q${bend + 66} 74 ${bend} 39Q${bend - 52} 9 ${bend - 157} 45Z`} fill={`url(#${id}veil)`} opacity={0.55} />}
    <Path d={`M0 75Q45 89 ${bend - 78} 65Q39 94 0 75Z`} fill="#58A6C8" />
    <G fill="#DAF6FF">
      <Circle cx={30} cy={38} r={1.3} />
      <Circle cx={103} cy={19} r={1} />
      <Circle cx={bend + 16} cy={56} r={1.25} />
      <Circle cx={extra + 282} cy={24} r={1.6} />
      <Path d="M61 12L62 17L66 18L62 19L61 24L60 19L56 18L60 17Z" />
      {accents(extra, 168, (x, i) => <Path key={i} transform={`translate(${x} ${11 + i % 4 * 12})`}
        d="M0 0h2v2h-2ZM42 28h1v1h-1ZM-41 7h1v1h-1Z" />)}
    </G>
    <Peaks extra={extra} y={60} fill="#455A90" snow="#869DDD" />
    <Path d={`M0 103L57 77L77 80L93 72L115 79L147 96${hills(extra, 216, 29)}l41-21 25 5 24-11 83 17V160H0Z`} fill="#505E9B" />
    <Path d={`M0 95L29 86L57 89L79 85L129 101${hills(extra, 297, 13)}l76-8 37-10 78 20V160H0Z`} fill="#293967" />
    <Path d={`M0 103H${320 + extra}V160H0Z`} fill="#345A85" />
    <Path d={`M0 103H${320 + extra}L${bend} 106H89ZM80 112H${bend}L${bend - 31} 114H65Z`} fill="#69C3BC" />
    <Path d={`M90 119H${bend - 5}L${bend - 61} 121H109ZM38 133H${bend - 12}L${bend - 92} 137H40Z`} fill="#4991A5" />
    <Path d={`M0 147H${320 + extra}V160H0Z`} fill="#254369" />
    <Path d="M0 42L17 69L27 73L42 93L85 107H0ZM0 108L74 110L50 114H0Z" fill="#192649" />
    <G transform={offset(extra)}>
      <Path d="M320 39L304 59L292 61L263 84L250 85L230 101L178 113H320ZM320 116L205 117L252 121H320Z" fill="#1B2450" />
      <Path d="M320 39L304 65L291 66L276 78L289 61L302 59Z" fill="#8094CD" />
      <Path d="M320 97L289 110L267 112L239 123L200 126H320ZM320 129H225L284 134H320Z" fill="#101B3D" />
      <Path d="M202 129H121L148 131H197ZM270 143H135L183 145H252Z" fill="#8288C4" />
    </G>
    <Path d="M0 75L11 85L23 109L36 113L44 124L84 128L98 135L134 141H0ZM0 144L104 146L43 150H0Z" fill="#101B36" />
    <Path d="M0 110Q16 104 32 115L50 124L77 126L58 130L43 127L34 119Z" fill="#516591" />
  </>;
}

function OldTown({ extra }) {
  const count = Math.floor(extra / 112);
  return Array.from({ length: count }, (_, i) => {
    const x = 142 + extra * (i + 0.5) / count;
    const y = 93 + 11 * Math.sin(i * 4);
    return <G key={i} transform={`translate(${x} ${y})`}>
      {i % 2 === 0 ? <>
        <Path d="M-42 70V0L-25-18L-8 1H6V-13H13V1L29 10V70Z" fill="#803044" />
        <Path d="M-45 4L-25-20L-7 0H24L-10 4L-25-15Z" fill="#FFD8B4" />
        <Path d="M-31 7h6v9h-6ZM-12 9h5v7h-5ZM2 9h5v7H2Z" fill="#FFB763" />
      </> : <>
        <Path d="M-51 70V3L-28-8H0L12-21H37L50-1V70Z" fill="#69243E" />
        <Path d="M-51 3L-28-10H-1L10-23H40L45-16L13-19L2-5H-29Z" fill="#F8B68F" />
        <Path d="M-30 4h5v10h-5ZM-18 4h5v10h-5ZM14-4h5v9h-5ZM28-4h5v9h-5Z" fill="#FFCF87" />
      </>}
    </G>;
  });
}

function Festive({ extra = 0 }) {
  const center = 160 + extra / 2;
  const lights = Math.ceil((extra + 97) / 41);
  return <>
    <G fill="#FFE9BC">
      <Circle cx={17} cy={47} r={1.6} />
      <Circle cx={99} cy={54} r={1.3} />
      <Circle cx={center + 24} cy={21} r={1.5} />
      <Circle cx={207 + extra} cy={71} r={1.7} />
      <Circle cx={290 + extra} cy={37} r={1.2} />
      <Circle cx={304 + extra} cy={59} r={1.9} />
    </G>
    <Path d={`M0 108Q35 94 85 103L117 87V76H125V84L151 79L170 93${hills(extra, 183, 34)}l24-6 23 8 41-21 11 5 51-11V160H0Z`} fill="#713345" />
    <Path d={`M0 129L128 107L153 96L173 108L${center + 32} 91L${extra + 238} 104L${extra + 320} 90V160H0Z`} fill="#A84D52" />
    <Path d={`M0 150Q${center} 96 ${320 + extra} 122V160H0Z`} fill="#E88467" />
    <OldTown extra={extra} />
    <G transform={offset(extra)}>
      <Path d="M227 131L229 57L244 42L260 56L262 129Z" fill="#E69061" />
      <Path d="M247 57L260 56L262 129H248ZM229 91H261V95H229Z" fill="#AC4850" />
      <Path d="M224 60Q241 45 243 20L244 9L246 28Q247 44 265 58L244 54Z" fill="#8E4358" />
      <Path d="M244 54V31Q250 51 265 58Z" fill="#5B243F" />
      <Path d="M223 59Q236 53 244 53L266 57L264 60L244 56L223 63Z" fill="#FFE6CB" />
      <Circle cx={244} cy={21} r={3} fill="#FFC874" />
      <Circle cx={242} cy={74} r={11} fill="#733044" />
      <Circle cx={242} cy={74} r={8.8} fill="#FFDC93" />
      <Path d="M242 67V74L237 71" stroke="#79313B" fill="none" strokeLinecap="round" strokeWidth={1.7} />
      <Path d="M234 113V100A3 3 0 0 1 240 100V113ZM245 113V100A3 3 0 0 1 251 100V113Z" fill="#79313B" />
      <Path d="M211 160V123L231 104L259 105L290 127V160Z" fill="#AF4E51" />
      <Path d="M210 129L230 104L248 125L295 128L261 103L230 100Z" fill="#682339" />
      <Path d="M207 127L229 98Q251 95 268 102L278 111L238 106L230 103Z" fill="#FFDFC6" />
      <Path d="M226 133V122A4 4 0 0 1 234 122V133Z" fill="#FFCB7C" />
      <Path d="M264 160V99L310 71L320 78V160Z" fill="#7C263E" />
      <Path d="M259 105L291 75L320 70V97L295 82L268 107Z" fill="#531D33" />
      <Path d="M252 107L286 74L289 59L297 57V72L320 66V74L291 79L261 107Z" fill="#FFE3C1" />
      <Path d="M277 111V101A5 6 0 0 1 287 101V111ZM300 124V105H310V124ZM279 141V125H288V141Z" fill="#FFBF69" />
      <Path d="M282 99V112M277 104H288M299 113H311M305 104V124M279 132H288" stroke="#87353C" strokeWidth={1.5} />
    </G>
    <Path d="M0 99L48 84L78 97V84H88V101L107 114V160H0Z" fill="#B7504D" />
    <Path d="M0 99L49 80L115 115L48 110L23 101Z" fill="#622542" />
    <Path d="M0 95Q41 78 49 78L118 115L97 108L47 85L0 100Z" fill="#FFDDC0" />
    <Path d="M0 137L36 102L57 119V160H0Z" fill="#742238" />
    <Path d="M0 115L35 98L62 122L36 105L0 128Z" fill="#FFF1D5" />
    <Path d="M31 143V124A6 6 0 0 1 43 124V143ZM68 132V117H76V132ZM89 129V118H95V129Z" fill="#FFCA71" />
    <Path d="M30 129H43M37 119V142M67 124H76" stroke="#89353B" strokeWidth={1.7} />
    <Path d={`M0 150L37 135L91 143L134 124L${center + 31} 132L${extra + 209} 126L${extra + 262} 143L${extra + 320} 129V160H0Z`} fill="#512035" />
    <Path d={`M0 151L37 132L88 141L134 122L${center + 31} 130L${extra + 209} 123L${extra + 263} 141L${extra + 320} 126V133L${extra + 257} 146L${extra + 209} 128L${center + 33} 135L134 126L92 146L37 137Z`} fill="#F4AA86" />
    <Path d={`M0 3Q72 37 147 11Q${center + 35.5} 51 ${extra + 244} 21M53 19V36M116 19V32`} stroke="#DC9D61" strokeWidth={1.25} fill="none" />
    {Array.from({ length: lights - 1 }, (_, i) => {
      const t = (i + 1) / lights;
      const x = 147 + t * (extra + 97);
      const y = 11 + t * (80 - 70 * t);
      return i % 4 === 2
        ? <Path key={i} transform={`translate(${x} ${y})`} d="M0 0L4 12L0 21L-4 12Z" fill="#FAAD63" />
        : <Circle key={i} cx={x} cy={y} r={2.1} fill="#FFE29C" />;
    })}
    <Path d="M116 29L121 40L116 51L111 40Z" fill="#F89757" />
    <Path d="M116 29V51L111 40Z" fill="#FFE096" />
    <G transform="translate(53 50)">
      {[0, 45, 90, 135, 180, 225, 270, 315].map(angle => <G key={angle} transform={`rotate(${angle})`}>
        <Path d="M0 1L-4.6-10L0-23L4.6-10Z" fill="#FFCF6A" />
        <Path d="M0 1V-23L4.6-10Z" fill="#F18F4A" />
      </G>)}
      <Circle r={7} fill="#B94639" />
      <Path d="M0-6L5 0L0 6L-5 0Z" fill="#FFF3B2" />
    </G>
    <Path d="M53 72V76M47 67V71M59 67V71" stroke="#FFB259" strokeWidth={1.3} />
    <G fill="#FFE29C">
      <Circle cx={22} cy={12} r={2} />
      <Circle cx={86} cy={22} r={2.2} />
      <Circle cx={147} cy={11} r={2} />
    </G>
  </>;
}

export const winterScenes = {
  frost: { Backdrop: Frost },
  aurora: { Backdrop: Aurora },
  festive: { Backdrop: Festive },
};

export const themeScenes = {
  sakura: { gradient: ['#E895C5', '#FFE4DA'], Backdrop: Sakura },
  linen: { gradient: ['#F9B267', '#FFF1C6'], Backdrop: Linen },
  lagoon: { gradient: ['#50BEF5', '#D2FFF3'], Backdrop: Lagoon },
  pine: { gradient: ['#22877E', '#CDF2B1'], Backdrop: Pine },
  dusk: { gradient: ['#8D447E', '#FF876C', '#FFD491'], Backdrop: Dusk },
  midnight: { gradient: ['#2D367F', '#8884EB', '#FCB1DC'], Backdrop: Midnight },
};

export default function ThemeLandscapeArt({ name, width }) {
  const { Backdrop } = themeScenes[name] ?? winterScenes[name];
  return <Svg width="100%" height="100%" viewBox={`0 0 ${width} 160`} preserveAspectRatio="xMidYMax meet">
    <Backdrop extra={width - 320} />
  </Svg>;
}
