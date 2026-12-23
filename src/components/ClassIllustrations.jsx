import React from 'react';
import { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { characterIllustrations } from './CharacterClassIllustrations';
import { coastIllustrations } from './classIllustrations/Coast';
import { woodlandIllustrations } from './classIllustrations/Woodland';
import { cafeIllustrations } from './classIllustrations/Cafe';
import { journeysIllustrations } from './classIllustrations/Journeys';
import { workshopIllustrations } from './classIllustrations/Workshop';

function Spark({ x, y, size, color = '#FFF8D7' }) {
  return <Path transform={`translate(${x} ${y}) scale(${size / 10})`} fill={color}
    d="M0 -10 C1 -3 2 -1 8 0 C2 1 1 3 0 10 C-1 3 -2 1 -8 0 C-2 -1 -1 -3 0 -10Z" />;
}

function HideAndSeek({ compact, task }) {
  return <G transform={compact ? 'translate(0 -20)' : undefined}>
    <Path d="M140 105 Q207 97 234 40 Q264 -30 392 -135 V106Z" fill="#9978F4" opacity={0.14} />
    <Path d="M193 104 Q245 85 260 45 Q285 -12 395 -73 V111Z" fill="#9370FF" opacity={0.17} />
    <Path d="M310 105 Q315 60 358 37 V106Z" fill="#B79BFF" opacity={0.24} />
    <Spark x={203} y={31} size={10} color="#AB91FF" />
    <Spark x={222} y={24} size={4.6} color="#FFFAE3" />
    <Spark x={160} y={84} size={5} color="#AB91FF" />
    <Spark x={336} y={46} size={8} color="#DEFF65" />
    <Spark x={181} y={58} size={4} color="#FFFAE3" />
    <Path d="M193 74h.1 M233 11h.1 M152 34h.1 M177 16h.1 M325 37h.1 M210 48h.1 M108 15h.1 M334 67h.1 M226 87h.1" stroke="#AB91FF" strokeWidth={3} />
    <Path d="M169 103 Q200 93 212 69 M146 101 Q176 98 183 91" fill="none" stroke="#AB91FF" strokeWidth={1.4} opacity={0.38} />
    {!compact && !task && <G>
      <Path d="M251 112 C223 112 211 97 214 80 C218 59 200 59 198 71" fill="none" stroke="#0C0819" strokeWidth={12} />
      <Path d="M214 86 Q213 92 217 97 M214 78 Q215 67 207 65" fill="none" stroke="#342652" strokeWidth={4} />
      <Path d="M201 65 Q197 68 198 72" fill="none" stroke="#AB91FF" strokeWidth={9} />
    </G>}
    <Path d="M232 140 C226 94 228 82 236 68 Q231 36 235 33 Q238 30 261 49 Q278 44 296 48 Q317 31 320 34 Q323 36 319 65 C329 79 331 101 327 140Z" fill="#0C0819" />
    <Path d="M239 42 Q240 40 254 52 L242 59Z M313 42 L312 58 L302 51Z" fill="#F58EBE" />
    <Path d="M266 48 L270 57 L274 47 M277 46 L282 55 L285 46 M288 47 L292 54 L296 48" fill="#38275C" />
    <Ellipse cx={264} cy={72} rx={12.8} ry={15.7} fill="#DEFF65" transform="rotate(-9 264 72)" />
    <Ellipse cx={260} cy={71} rx={5} ry={10} fill="#0C0819" transform="rotate(-4.5 260 71)" />
    <Circle cx={262} cy={65} fill="#FFFFFF" r={2.3} />
    <Circle cx={258} cy={75} fill="#FFFAE3" r={1} />
    <Ellipse cx={294} cy={69} rx={12.8} ry={15.7} fill="#DEFF65" transform="rotate(7 294 69)" />
    <Ellipse cx={290} cy={68} rx={5} ry={10} fill="#0C0819" transform="rotate(3.5 290 68)" />
    <Circle cx={292} cy={62} fill="#FFFFFF" r={2.3} />
    <Circle cx={288} cy={72} fill="#FFFAE3" r={1} />
    <Path d="M276 83 Q276 81 282 82 Q284 82 280 86 Q279 87 276 83Z" fill="#FFA3BE" />
    <Path d="M279 86 Q276 91 273 87 M279 86 Q282 90 286 86" fill="none" stroke="#FFFAE3" strokeWidth={1.5} />
    <Path d="M246 80 L231 75 M245 84 L230 85 M313 78 L332 72 M314 82 L338 82" fill="none" stroke="#FFFAE3" strokeWidth={1.55} />
    <Path d="M249 86 L247 89 M253 87 L251 90 M307 85 L306 88 M311 84 L310 87" fill="none" stroke="#FF8AAE" strokeWidth={1.6} />
    <G transform={compact ? 'translate(0 20)' : undefined}>
      <Ellipse cx={251} cy={100} rx={12} ry={8} fill="#9381F7" />
      <Path d="M247 101v-4 M253 101v-4" fill="none" stroke="#0C0819" strokeWidth={1.4} />
      <Ellipse cx={310} cy={99} rx={12} ry={8} fill="#9381F7" />
      <Path d="M306 100v-4 M312 100v-4" fill="none" stroke="#0C0819" strokeWidth={1.4} />
    </G>
  </G>;
}

function Loop({ compact }) {
  return <>
    <Path d="M119 104 C225 89 189 43 276 7 Q352 -21 379 -82 V115Z" fill="#FE4D48" opacity={0.13} />
    <Path d="M167 105 Q205 97 229 59 T322 0 Q352 -10 380 -52 V112Z" fill="#E8373B" opacity={0.17} />
    <Path d="M130 95 Q191 90 210 51 Q229 14 266 -4 M172 109 Q204 89 219 63 M159 71 Q172 68 177 63" fill="none" stroke="#FF886B" strokeWidth={1.3} opacity={0.54} />
    <Path d="M167 36 L188 15 M174 38 L187 25 M153 37 L166 24" fill="none" stroke="#FF9568" strokeWidth={2} />
    <Spark x={227} y={14} size={7} color="#FFE696" />
    <Spark x={318} y={58} size={8} color="#FFF3B9" />
    <Spark x={306} y={47} size={4} color="#FFB450" />
    <Spark x={174} y={81} size={6} color="#FF8378" />
    <Path d="M174 55h.1 M237 32h.1 M337 45h.1 M147 15h.1 M213 11h.1 M185 55h.1 M319 83h.1" stroke="#FFBC64" strokeWidth={3} />
    <G transform={compact ? 'translate(200 34) rotate(13)' : 'translate(201 46) rotate(13)'}>
      <Path d="M1 28 L1 0" fill="none" stroke="#FFEDC3" strokeWidth={1.7} />
      <Circle cx={1} cy={0} fill="#FFF8D9" r={1.6} />
      <Path d="M2 1 C10 -3 16 6 25 1 V16 C16 21 10 12 2 16Z" fill="#FFF4CD" />
      <Path d="M2 1 Q5 0 8 .6 V5.6 Q5 5 2 6Z M14 2 Q17 3 20 2.6 V7.6 Q17 8 14 7Z M8 5.6 L14 7 V12 L8 10.6Z M20 7.6 Q23 7.4 25 6 V11 Q23 12.4 20 12.6Z M2 11 Q5 10 8 10.6 V15.6 Q5 15 2 16Z M14 12 Q17 13 20 12.6 V17.6 Q17 18 14 17Z" fill="#411C33" />
    </G>
    <Path d="M254 68 C260 87 318 85 371 25L371 35.25 C321.07 91.15 255.9 96.22 247.85 69.03Z" fill="#FF5361" stroke="#FF5361" strokeWidth={0.65} />
    <Path d="M248 69 C256 96 321 91 371 35L371 45.25 C324.07 97.15 251.9 105.22 241.85 70.03Z" fill="#FF8A45" stroke="#FF8A45" strokeWidth={0.65} />
    <Path d="M242 70 C252 105 324 97 371 45L371 55.25 C327.07 103.15 247.9 114.22 235.85 71.03Z" fill="#FFCF54" stroke="#FFCF54" strokeWidth={0.65} />
    <Path d="M236 71 C248 114 327 103 371 55L371 65.25 C330.07 109.15 243.9 123.22 229.85 72.03Z" fill="#FFF0C1" stroke="#FFF0C1" strokeWidth={0.65} />
    <Path d="M277 68 C286 48 248 49 254 68L247.85 69.03 C239.8 43.57 294.2 42.57 283.15 69.03Z" fill="#FF5361" stroke="#FF5361" strokeWidth={0.65} />
    <Path d="M283 69 C294 42.7 240 43.7 248 69L241.85 70.03 C231.8 38.27 302.2 37.27 289.15 70.03Z" fill="#FF8A45" stroke="#FF8A45" strokeWidth={0.65} />
    <Path d="M289 70 C302 37.4 232 38.4 242 70L235.85 71.03 C223.8 32.97 310.2 31.97 295.15 71.03Z" fill="#FFCF54" stroke="#FFCF54" strokeWidth={0.65} />
    <Path d="M295 71 C310 32.1 224 33.1 236 71L229.85 72.03 C215.8 27.67 318.2 26.67 301.15 72.03Z" fill="#FFF0C1" stroke="#FFF0C1" strokeWidth={0.65} />
    <Path d="M106 112 C169 81 263 105 277 68L283.15 69.03 C268.12 108.08 169 87.15 106 118.15Z" fill="#FF5361" stroke="#FF5361" strokeWidth={0.65} />
    <Path d="M106 118 C169 87 268 108 283 69L289.15 70.03 C273.12 111.08 169 93.15 106 124.15Z" fill="#FF8A45" stroke="#FF8A45" strokeWidth={0.65} />
    <Path d="M106 124 C169 93 273 111 289 70L295.15 71.03 C278.12 114.08 169 99.15 106 130.15Z" fill="#FFCF54" stroke="#FFCF54" strokeWidth={0.65} />
    <Path d="M106 130 C169 99 278 114 295 71L301.15 72.03 C283.12 117.08 169 105.15 106 136.15Z" fill="#FFF0C1" stroke="#FFF0C1" strokeWidth={0.65} />
  </>;
}

function PaperBoat() {
  return <>
    <Path d="M108 110 Q177 98 217 36 Q255 -10 290 -23 T380 -133 V110Z" fill="#137E94" opacity={0.29} />
    <Path d="M164 110 Q220 87 235 50 Q245 15 321 -8 Q352 -15 379 -77 V112Z" fill="#17B3C4" opacity={0.22} />
    <Circle cx={282} cy={67} fill="#59E6CF" opacity={0.18} r={31} />
    <Circle cx={282} cy={67} fill="#FFCE68" r={26} />
    <Path d="M258 57 A26 26 0 0 1 306 57Z" fill="#FFE295" />
    <Path d="M237 47 H250 M225 51 H243 M302 39 H329 M316 35 H335 M182 72 H205 M193 68 H213" fill="none" stroke="#9EEADB" strokeWidth={1.4} opacity={0.65} />
    <Path d="M180 35 Q186 33 190 39 Q190 32 197 30 M188 18 Q192 17 195 21 Q196 16 201 15 M214 34 Q218 32 220 36 Q221 32 225 31" fill="none" stroke="#E1FFFA" strokeWidth={2} />
    <Spark x={181} y={54} size={6} color="#C4FBD6" />
    <Spark x={323} y={52} size={5} color="#ECFFDC" />
    <Path d="M142 103 Q193 83 223 82 C268 81 303 87 334 63 Q348 53 363 56 V112H140Z" fill="#0A5773" />
    <Path d="M127 104 Q209 95 228 76 C246 58 236 49 224 58 C234 39 254 52 263 69 S320 97 365 61 V108Z" fill="#12B7BF" />
    <Path d="M222 58 C229 45 245 45 254 57 Q249 55 247 58 Q242 53 238 57 Q232 53 222 58Z" fill="#BFFBEC" />
    <Path d="M168 108 Q230 96 240 73 C249 52 255 92 303 88 Q340 81 366 47 V108Z" fill="#117A96" />
    <Path d="M200 94 Q222 87 232 76 M180 96 L192 93 M239 85 Q244 80 245 76" fill="none" stroke="#68F8DA" strokeWidth={1.8} />
    <G transform="translate(247 54) rotate(-9 33 15) scale(1.06)">
      <Path d="M0 14 L23 18 L33 0 L48 15 L69 12 L53 32 L18 32Z" fill="#FFF5D9" />
      <Path d="M23 18 L33 0 L34 25Z" fill="#FFC48C" />
      <Path d="M33 0 L48 15 L34 25Z" fill="#FFFDF0" />
      <Path d="M0 14 L49 26 L53 32 L18 32Z" fill="#FA533C" />
      <Path d="M69 12 L18 32 H53Z" fill="#FFFDF4" />
      <Path d="M18 32 L35 25 L49 26Z" fill="#DC554A" />
      <Path d="M0 14 L23 18 L34 23Z" fill="#BE4C42" />
      <Path d="M33 0 V-12" fill="none" stroke="#FFFAE9" strokeWidth={1.7} />
      <Path d="M33 -13 L17 -10 L33 -5Z" fill="#FF7059" />
    </G>
    <Path d="M174 104 C233 103 233 75 269 82 C288 86 308 85 322 70 Q342 51 365 65 V110Z" fill="#42E8CE" />
    <Path d="M200 106 C243 91 249 77 279 87 Q308 98 334 72 Q348 60 370 66 V108Z" fill="#00868D" />
    <Path d="M218 106 Q241 88 271 93 C302 98 303 106 342 83 L363 75 V106Z" fill="#09485E" />
    <Path d="M273 104 Q304 105 328 88 Q349 72 369 84 V108Z" fill="#10B9BA" />
    <Path d="M313 77 Q326 61 338 59 M275 87 L288 88 M254 95 Q265 93 272 96 M320 90 L328 85 M342 90 L355 85" fill="none" stroke="#B9FFF1" strokeWidth={1.75} />
    <Path d="M228 41h.1 M217 54h.1 M210 61h.1 M249 37h.1 M340 50h.1 M345 41h.1 M329 63h.1 M233 69h.1 M238 65h.1 M284 94h.1 M156 27h.1 M171 82h.1" stroke="#97F6E7" strokeWidth={3} />
  </>;
}

function Snow() {
  return <>
    <Path d="M147 80h.1M170 16h.1M205 48h.1M227 73h.1M246 26h.1M322 43h.1M343 67h.1M301 20h.1"
      stroke="#E6FDFF" strokeWidth={3.5} />
    <Path d="M151 106Q175 83 217 94T311 92Q350 76 364 88V110Z" fill="#86BAFA" />
    <Path d="M182 108Q214 87 245 96Q276 104 317 95T364 92V112Z" fill="#E6FBFF" />
    <Path d="M211 18V40M202 24L220 34M202 34L220 24M208 20L211 23L214 20M208 38L211 35L214 38"
      fill="none" stroke="#C6F8FF" strokeWidth={1.8} />
  </>;
}

function Glass({ id, tint }) {
  return <Defs>
    <LinearGradient id={id + 'glass'} x1="15%" y1="0%" x2="75%" y2="100%">
      <Stop offset="0%" stopColor="#FFFFFF" />
      <Stop offset="18%" stopColor={tint} stopOpacity={0.9} />
      <Stop offset="42%" stopColor="#FBF8FF" stopOpacity={0.46} />
      <Stop offset="48%" stopColor={tint} stopOpacity={0.28} />
      <Stop offset="75%" stopColor={tint} stopOpacity={0.65} />
      <Stop offset="100%" stopColor="#D2F9FF" />
    </LinearGradient>
  </Defs>;
}

function Fox() {
  return <>
    <Path fill="#BFF8FF" opacity={0.19} d="M132 108Q202 99 224 54T340 -9H360V108Z" />
    <Path fill="#9FE4FF" opacity={0.24} d="M180 104Q214 102 253 62T360 26V104Z" />
    <Snow />
    <Path fill="#FE7547" d="M264 110C265 82 313 93 333 48C357 86 324 110 302 113Z" />
    <Path fill="#FFF0CD" d="M333 48Q323 70 303 78L322 75L316 86L338 76Q341 61 333 48Z" />
    <Path fill="#DE482B" d="M252 108Q254 72 277 72Q303 72 306 108Z" />
    <Path fill="#FFB951" d="M260 90L278 108L293 88Z" />
    <Path fill="#FF822E" d="M239 65Q235 45 238 34Q257 39 265 48Q274 45 283 46Q295 35 309 34Q311 49 306 64L317 74Q302 86 276 94Q251 90 230 76Z" />
    <Path fill="#95353F" d="M243 42L258 51L245 58Z M303 41L290 49L301 56Z" />
    <Path fill="#FFF4DC" d="M230 76Q248 58 275 83Q292 59 317 74Q306 88 276 96Q247 89 230 76Z" />
    <Path d="M249 64q5 7 11 0M289 62q5 7 11 0" stroke="#3B1B2F" strokeWidth={3} fill="none" />
    <Path fill="#3B1B2F" d="M269 79Q276 76 281 79Q276 90 269 79Z" />
    <Path d="M250 84Q270 99 302 84L305 95Q267 109 246 93Z" fill="#DC284A" />
    <Path d="M254 89Q268 97 284 94M293 92L300 90" stroke="#FF9F9F" strokeWidth={2} fill="none" />
    <Path d="M211 55L192 79H201L187 95H234L221 77H229Z" fill="#133956" />
    <Path d="M211 55L194 76L207 73L212 79L217 72L228 77Z" fill="#D2F7FF" />
    <Spark x={178} y={38} size={6} />
    <Spark x={327} y={41} size={5} />
  </>;
}

function Frog() {
  return <>
    <Path d="M126 101Q197 98 253 39Q305 0 359 5V108Z" fill="#46DFB0" opacity={0.18} />
    <Path d="M162 94H208M184 87H218M310 82H349M197 30H223M181 35H205" stroke="#77EDCD" strokeWidth={2} opacity={0.64} />
    <Ellipse cx={277} cy={94} rx={76} ry={10} fill="#0C7067" />
    <Path d="M240 94L214 89C234 73 343 77 345 90C346 104 212 107 208 94Z" fill="#64CF67" />
    <Path d="M260 93L225 97M284 89L326 95M286 87L327 84" stroke="#339D63" strokeWidth={2} />
    <Ellipse cx={277} cy={78} rx={39} ry={16} fill="#45BC62" />
    <Ellipse cx={277} cy={78} rx={22} ry={14} fill="#FFF8A5" />
    <Path d="M241 59C234 39 256 27 268 44Q278 42 286 44C297 26 321 39 313 58C333 83 224 85 241 59Z" fill="#A9F058" />
    {[254, 300].map(x => <G key={x}>
      <Circle cx={x} cy={50} r={10} fill="#FAFFD9" />
      <Circle cx={x - 2} cy={50} r={6} fill="#102C32" />
      <Circle cx={x - 4} cy={48} r={2} fill="white" />
      <Ellipse cx={x} cy={65} rx={5} ry={2.5} fill="#FF8778" />
      <Path d={`M${x - 4} 87v6m4 -6v7m4 -7v6`} stroke="#CBFA7B" strokeWidth={3} />
    </G>)}
    <Path d="M267 62Q277 72 287 62" stroke="#17433B" strokeWidth={2.5} fill="none" />
    <Path d="M215 81Q200 79 197 65Q207 66 211 70Q209 61 216 55Q222 62 220 71Q225 66 235 66Q230 81 215 81Z" fill="#FF8BBC" />
    <Path d="M216 81Q206 71 216 60Q226 71 216 81" fill="#FFE4D6" />
    <Spark x={182} y={62} size={7} />
    <Spark x={225} y={43} size={5} />
    <Spark x={333} y={61} size={8} />
  </>;
}

function Jellyfish({ id }) {
  return <>
    <Glass id={id} tint="#FF80EE" />
    <Path d="M135 112C206 90 204 29 335 -112H364Q225 37 242 114M287 108Q294 29 385 -60V110Z" fill="#72B5FF" opacity={0.16} />
    <Path d="M268 61C247 77 277 84 249 103M284 65C298 77 263 91 280 109M300 61C326 72 290 96 315 110" fill="none" stroke="#C484FF" strokeWidth={5} />
    <Path d="M260 64C235 70 260 93 224 92M275 60C261 80 296 79 250 109M293 60C283 75 309 77 289 100M308 59C346 68 304 87 339 97" fill="none" stroke="#68F7FF" strokeWidth={2} />
    <G transform="rotate(-10 282 60)">
      <Path d="M250 62C255 23 313 23 317 62Q312 78 301 66Q291 80 282 66Q274 79 266 67Q251 73 250 62Z" fill={`url(#${id}glass)`} stroke="#FFCAFE" strokeWidth={1.5} />
      <Path d="M250 62C255 23 313 23 317 62Q303 49 250 62Z" fill="#FFF0FF" opacity={0.38} />
      <Path d="M262 49Q267 43 275 43" fill="none" stroke="#FFF3F7" strokeWidth={4} />
      <Path d="M271 55v4M292 55v4" stroke="#260F55" strokeWidth={4} />
      <Path d="M278 60q4 5 8 0" stroke="#752B85" strokeWidth={2} fill="none" />
    </G>
    <Path d="M184 77h.1M211 36h.1M221 85h.1M335 69h.1M229 59h.1" stroke="#87FEF9" strokeWidth={3} />
    <G stroke="#89D8FF" strokeWidth={1.5} fill="none">
      <Circle cx={212} cy={64} r={5} />
      <Circle cx={224} cy={28} r={9} />
      <Circle cx={331} cy={47} r={6} />
    </G>
    <Spark x={192} y={48} size={8} />
    <Spark x={238} y={43} size={5} />
  </>;
}

function Vinyl({ id }) {
  return <>
    <Glass id={id} tint="#FF86BD" />
    <Path d="M108 106Q211 90 252 25T399 -84V104Z" fill="#FF6CA9" opacity={0.2} />
    <Path d="M168 55Q223 34 255 60T361 62M170 64Q223 43 255 69T361 71M172 73Q223 52 255 78T361 80M174 82Q223 61 255 87T361 89" fill="none" stroke="#FF8BBA" opacity={0.52} strokeWidth={1.6} />
    <G transform="rotate(-13 208 53)" fill="#FFD866">
      <Path d="M199 57V32H225V55H221V40H203V57Z" />
      <Ellipse cx={196} cy={57} rx={7} ry={5} />
      <Ellipse cx={218} cy={55} rx={7} ry={5} />
    </G>
    <Circle cx={282} cy={76} r={41} fill={`url(#${id}glass)`} stroke="#FFC1EC" strokeWidth={2} />
    {[21, 25, 29, 33, 37].map(r => <Circle key={r} cx={282} cy={76} r={r} fill="none" stroke="#FFDEEF" opacity={0.55} />)}
    <Path d="M282 76L248 61Q255 46 271 40ZM282 76L318 89Q311 105 296 111Z" fill="#FFFBF5" opacity={0.4} />
    <Circle cx={282} cy={76} r={16} fill="#FF576D" />
    <Circle cx={282} cy={76} r={10} fill="#FFC55F" />
    <Circle cx={282} cy={76} r={3} fill="#21142F" />
    <Path d="M338 48L334 78L312 91" fill="none" stroke="#FFF3D5" strokeWidth={3} />
    <Circle cx={338} cy={48} r={7} fill="#FFF3D5" />
    <Rect x={303} y={87} width={17} height={10} rx={3} transform="rotate(-31 311 92)" fill="#FF7991" />
    <Spark x={227} y={83} size={9} />
    <Spark x={178} y={33} size={6} />
    <Spark x={243} y={31} size={5} />
  </>;
}

function FlyingSaucer({ id }) {
  return <>
    <Glass id={id} tint="#65F5F3" />
    <Path d="M136 102Q237 50 242 -6T360 -112V101Z" fill="#6E61FA" opacity={0.24} />
    <Path d="M161 95Q214 76 254 91T355 79V110H161Z" fill="#3D3586" />
    <Path d="M267 61L217 107H306L300 61Z" fill="#50F2C8" opacity={0.39} />
    <Path d="M275 64L250 103H291L294 62Z" fill="#97FFAD" opacity={0.5} />
    <G transform="rotate(10 284 58)">
      <Ellipse cx={284} cy={60} rx={46} ry={12} fill="#231E54" />
      <Ellipse cx={284} cy={56} rx={46} ry={11} fill="#A99AFB" />
      <Path d="M258 54C262 24 307 24 310 54Q285 62 258 54" fill={`url(#${id}glass)`} stroke="#BAFFF7" strokeWidth={1.5} />
      <Path d="M268 55C272 35 297 35 300 55Q285 59 268 55" fill="#5FE2B5" />
      <Path d="M266 45Q269 39 279 37" stroke="white" strokeWidth={2.5} fill="none" />
      <Path d="M279 49v3M291 49v3" stroke="#152841" strokeWidth={3.6} />
      <Path d="M250 62h.1M266 66h.1M284 68h.1M302 66h.1M318 62h.1" stroke="#E9FF9F" strokeWidth={4} />
    </G>
    <Path d="M269 73L273 80L281 82L275 88L276 96L268 92L260 95L262 87L256 80L265 80Z" fill="#FFF58A" />
    <Path d="M178 68h.1M185 22h.1M214 51h.1M333 84h.1M228 14h.1M194 79h.1" stroke="#B7B9FF" strokeWidth={3} />
    <Spark x={202} y={30} size={10} />
    <Spark x={225} y={65} size={5} />
    <Spark x={336} y={48} size={7} />
  </>;
}
function Rocket() {
  return <>
    <Path d="M109 107L404 -94H495L221 107Z" fill="#549BFF" opacity={0.23} />
    <Path d="M147 110L210 61L246 95L268 77L290 98L332 65L365 100V110Z" fill="#588ADB" />
    <Path d="M188 78L210 61L235 85L216 75L210 80L204 73ZM312 81L332 65L352 86L335 78L330 82L325 77Z" fill="#BCEDFF" />
    <Snow />
    <Path d="M195 101L264 73L273 85L239 107Z" fill="#FC6D51" />
    <Path d="M211 103L271 73L276 81Z" fill="#FFE45F" />
    <Path d="M147 89L214 55M207 75L228 64M240 104L250 97M308 88L337 72" stroke="#84C5FF" strokeWidth={2} />
    <G transform="rotate(52 286 61)">
      <Path d="M274 61Q259 69 261 92L278 80H294L311 92Q313 69 298 61Z" fill="#FF6851" />
      <Path d="M277 77V88H295V77Z" fill="#322F5A" />
      <Path d="M286 21Q261 44 274 82H298Q311 44 286 21Z" fill="#FFF6DB" />
      <Path d="M286 21Q306 48 286 82H298Q311 44 286 21" fill="#9FD5FF" />
      <Path d="M286 21Q276 30 273 42H299Q296 30 286 21" fill="#FC554F" />
      <Circle cx={286} cy={57} r={9} fill="#24518C" stroke="#4DA8CF" strokeWidth={3} />
      <Path d="M281 57L286 52" stroke="white" strokeWidth={2.5} />
    </G>
    <Circle cx={173} cy={44} r={10} fill="#C8F6FF" />
    <Ellipse cx={173} cy={44} rx={18} ry={4} transform="rotate(-26 173 44)" fill="none" stroke="#60C8FF" strokeWidth={2.5} />
    <Spark x={237} y={42} size={8} />
    <Spark x={331} y={57} size={6} />
    <Path d="M169 55h.1M216 11h.1M239 71h.1M317 94h.1M299 83h.1" stroke="#9FDEFF" strokeWidth={3} />
  </>;
}

function Blossom({ x, y, scale }) {
  return <G transform={`translate(${x} ${y}) scale(${scale})`}>
    {[0, 72, 144, 216, 288].map(angle => <Path key={angle} transform={`rotate(${angle})`}
      d="M0 1C-8 -5 -8 -14 -2 -15L0 -12L2 -15C8 -14 8 -5 0 1" fill="#FFD1DE" />)}
    <Circle r={5} fill="#FF779A" />
    <Circle r={2.5} fill="#FFE59B" />
  </G>;
}

function Sakura() {
  return <>
    <Circle cx={271} cy={63} r={44} fill="#FF9CA9" opacity={0.15} />
    <Circle cx={271} cy={63} r={29} fill="#FFE6BC" />
    <Path d="M150 101L222 63L239 76L258 67L288 85L338 52L360 67V104Z" fill="#903B69" />
    <Path d="M155 102Q236 68 265 89T357 82V110Z" fill="#542C59" />
    <Path d="M360 38Q307 91 217 98M296 77Q267 76 244 60M317 68Q307 58 311 43" stroke="#381938" fill="none" strokeWidth={5} />
    <Path d="M297 75L270 87M256 70L245 75M327 61L347 63" stroke="#381938" strokeWidth={2.5} />
    <Blossom x={313} y={48} scale={0.88} />
    <Blossom x={334} y={65} scale={0.62} />
    <Blossom x={292} y={78} scale={1.12} />
    <Blossom x={263} y={72} scale={0.58} />
    <Blossom x={246} y={58} scale={0.85} />
    <Blossom x={248} y={86} scale={0.7} />
    <Path d="M221 41q-18 0 -13 9q8 4 13 -9M198 74q-15 -7 -14 1q3 8 14 -1M220 15q-10 2 -6 8q6 1 6 -8M317 93q-9 -11 -13 -5q-1 7 13 5" fill="#FF99C0" />
    <Spark x={178} y={42} size={6} />
    <Spark x={230} y={28} size={7} />
  </>;
}

function Honeybee() {
  return <>
    <Path d="M150 105Q220 96 229 44Q244 -17 399 -49V110Z" fill="#FFC14E" opacity={0.16} />
    <Path d="M156 90C236 88 200 25 183 48S221 90 259 69" stroke="#FFDA88" strokeWidth={2} fill="none" strokeDasharray="4 6" />
    <G transform="rotate(16 277 65)">
      <Path d="M276 58C238 37 276 17 280 51C300 11 327 45 286 59Z" fill="#C5F9FF" />
      <Path d="M281 53Q287 39 299 36M275 50L267 41" stroke="#69C8D4" strokeWidth={2} fill="none" />
      <Path d="M259 60L252 51M266 56L265 46M304 64L316 67L303 71Z" stroke="#311B31" strokeWidth={2.8} />
      <Ellipse cx={281} cy={67} rx={27} ry={17} fill="#FFCE39" />
      <Path d="M275 50Q289 68 275 84H284Q298 64 284 50M294 52Q305 67 294 82Q321 67 294 52" fill="#342239" />
      <Circle cx={265} cy={65} r={3} fill="#35223D" />
      <Ellipse cx={267} cy={72} rx={4} ry={2} fill="#FF8353" />
    </G>
    <G transform="translate(321 94)">
      {[0, 45, 90, 135].map(a => <Ellipse key={a} rx={8} ry={25} fill="#FFFAE0" transform={`rotate(${a})`} />)}
      <Circle r={10} fill="#FFAD29" />
    </G>
    <Spark x={231} y={33} size={10} />
    <Spark x={214} y={20} size={4} />
    <Spark x={330} y={51} size={8} />
  </>;
}

function Headphones() {
  return <>
    <Path d="M143 103Q211 87 250 11T360 8V102Z" fill="#B06CF7" opacity={0.22} />
    <Path d="M161 66h.1M172 54v23M183 47v36M194 58v16M205 34v60M216 51v28M227 61v9M329 61v12M340 51v33M351 45v45" stroke="#ECA7FF" strokeWidth={5} opacity={0.5} />
    <Snow />
    <Path d="M248 67C248 23 309 23 309 67" fill="none" stroke="#FF9760" strokeWidth={7} />
    <Path d="M255 65C255 34 302 34 302 65Q301 86 320 87Q308 103 294 92Q283 104 272 93Q248 109 251 89Z" fill="#FFF7DB" />
    <Path d="M258 64Q259 48 274 45" fill="none" stroke="#FFFFFF" strokeWidth={4} />
    <Path d="M264 65v6M282 65v6" stroke="#372448" strokeWidth={5} />
    <Path d="M270 73q3 4 6 0" stroke="#372448" fill="none" strokeWidth={2} />
    <Path d="M259 74h3M285 74h3" stroke="#FF94A0" strokeWidth={3} />
    {[243, 300].map(x => <G key={x}>
      <Rect x={x} y={60} width={14} height={24} rx={6} fill="#FD6663" />
      <Rect x={x + 4} y={64} width={6} height={16} rx={3} fill="#FFCA6B" />
    </G>)}
    <Path d="M230 51V31L242 34" stroke="#62E8FF" strokeWidth={3} fill="none" />
    <Ellipse cx={226} cy={51} rx={6} ry={4} fill="#62E8FF" />
    <Spark x={183} y={26} size={7} />
    <Spark x={323} y={40} size={6} />
  </>;
}

function Koi() {
  return <>
    <Path d="M127 104Q212 93 243 29T356 17V106Z" fill="#66DEDB" opacity={0.14} />
    <G fill="none" stroke="#7FEEE4" opacity={0.56} strokeWidth={1.5}>
      <Ellipse cx={274} cy={78} rx={52} ry={13} />
      <Ellipse cx={274} cy={78} rx={70} ry={20} />
      <Circle cx={226} cy={39} r={6} />
      <Circle cx={212} cy={28} r={3} />
      <Circle cx={186} cy={68} r={8} />
    </G>
    <Path d="M313 60Q304 31 335 33Q335 51 320 57Q338 53 345 71Q325 80 313 60M279 59Q249 39 275 37L293 58M256 78L276 93Q285 90 281 77" fill="#FF7951" />
    <Path d="M236 79C242 45 294 63 316 51Q315 82 270 85Q245 87 236 79" fill="#FFF4DF" />
    <Path d="M247 62Q263 55 277 58Q280 67 269 68T261 84L252 83Q258 70 247 62M291 58L307 54Q301 67 309 68Q305 74 293 78Q280 75 286 70T291 58" fill="#FF603B" />
    <Path d="M273 75Q287 56 299 68Q288 82 273 75" fill="#FFAA65" />
    <Circle cx={248} cy={73} r={3} fill="#192339" />
    <Path d="M239 78Q229 74 227 82M240 81Q236 87 231 86" stroke="#FFF4DF" strokeWidth={1.6} fill="none" />
    <Spark x={203} y={52} size={7} />
    <Spark x={305} y={41} size={6} />
    <Spark x={331} y={86} size={7} />
  </>;
}

export const classIllustrations = {
  hideAndSeek: HideAndSeek, loop: Loop, paperBoat: PaperBoat, fox: Fox, frog: Frog,
  jellyfish: Jellyfish, vinyl: Vinyl, flyingSaucer: FlyingSaucer, rocket: Rocket,
  sakura: Sakura, honeybee: Honeybee, headphones: Headphones, koi: Koi,
  ...characterIllustrations,
  ...coastIllustrations,
  ...woodlandIllustrations,
  ...cafeIllustrations,
  ...journeysIllustrations,
  ...workshopIllustrations,
};
