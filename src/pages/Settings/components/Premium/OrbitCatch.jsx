import React, { useEffect, useId, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  cancelAnimation, Easing, interpolate, useAnimatedStyle,
  useDerivedValue, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import DialogCard from '../../../../components/ui/DialogCard';
import { SPACE, SURFACE, TYPE } from '../../../../config/uiTokens';
import { triggerHaptic } from '../../../../utils/haptics';
import { t } from '../../../../utils/i18n';
import {
  ClosedEyes, flightTransform, MovingPlanet, OpenPaw, OrbitRing, Paw, Plum, PlumMarkings, PlumPupils, PlumSmile,
  lidsVisible, pupilPose, Spark, Star, StarEyes, Tail,
} from './OrbitIllustrations';
import { FlightArt, FlightLayer, flightPose, layeredFlight, useFlightMotion } from './OrbitVectorMotion';
import { CATCH_MS, END_MS, frames } from './orbitCatchFrames';

const times = frames.map(frame => frame.ms);
const ENTRY_MS = 280;
const JUMP_MS = 1720;
const REVEAL_MS = 2420;
const IDLE_MS = 4800;
const ENTRY_LIFT = 68;
const GRIP_SCALE = `scale(${44 / 38})`;

function curve(clock, input, output) {
  'worklet';
  return interpolate(clock.value, input, output, 'clamp');
}

function Track({ clock, part, radius, children }) {
  const channels = React.useMemo(() => frames[0][part].map((_, index) =>
    frames.map(frame => frame[part][index])), [part]);
  const motion = useFlightMotion(() => {
    'worklet';
    const x = curve(clock, times, channels[0]);
    const y = curve(clock, times, channels[1]);
    const angle = curve(clock, times, channels[2]);
    const sx = channels[3] ? curve(clock, times, channels[3]) : 1;
    const sy = channels[4] ? curve(clock, times, channels[4]) : sx;
    return flightPose(x, y, angle, sx, sy);
  });
  return <FlightLayer motion={motion} radius={radius}>{children}</FlightLayer>;
}

function ArrivalStreaks({ clock }) {
  const motion = useAnimatedStyle(() => ({
    opacity: curve(clock, [0, 95, 210, 480], [0, .94, .78, 0]),
    transform: [{ scale: curve(clock, [0, 110, ENTRY_MS, 480], [.26, .66, 1.08, 1.55]) }],
  }));
  return <Animated.View style={[StyleSheet.absoluteFill, motion]}>
    <Svg width="100%" height="100%" viewBox="0 0 360 420" preserveAspectRatio="xMidYMid slice">
      <G transform="translate(180 210)">
        {[0, 90, 180, 270].map(angle => <G key={angle} transform={`rotate(${angle})`}>
          <Path fill="#BAFFF2" d="M25-83L44-158Q46-164 49-157Z" opacity={.65} />
          <Path fill="#EBC9FF" d="M63-75L137-169Q141-172 140-167ZM126-35L189-55Q194-53 190-51Z" opacity={.5} />
          <Spark x={118} y={-87} size={7} color="#FFF3BF" />
          <Circle cx={-9} cy={-145} r={2.5} fill="#FFFFFF" />
        </G>)}
      </G>
    </Svg>
  </Animated.View>;
}

function Galaxy({ clock, idle }) {
  const id = 'nebula' + useId().replace(/\W/g, '');
  const drift = useAnimatedStyle(() => ({
    opacity: curve(clock, [0, 1400, 1750, 2080, END_MS], [.7, .92, .74, 1, .83]),
    transform: [{ translateY: curve(clock, [0, 1500, 2250, END_MS], [6, -3, -11, -6]) }],
  }));
  const pan = useAnimatedStyle(() => ({
    transform: [{ translateX: curve(clock, [0, 1700, 2220, END_MS], [14, 0, -19, -24]) }],
  }));
  const near = useAnimatedStyle(() => ({
    opacity: curve(clock, [0, 600, 1200, 1900, 2400, 2970, END_MS], [.56, 1, .4, .88, .55, 1, .87])
      * (.68 + .32 * Math.cos(idle.value * 4 * Math.PI)),
  }));
  const far = useAnimatedStyle(() => ({
    opacity: curve(clock, [0, 500, 1080, 1670, 2100, 2670, END_MS], [.95, .45, 1, .55, 1, .43, .92])
      * (.72 + .28 * Math.cos(idle.value * 6 * Math.PI)),
  }));
  const fade = useAnimatedStyle(() => ({ opacity: curve(clock, [2070, 2630], [0, 1]) }));
  return <View style={[StyleSheet.absoluteFill, styles.galaxy]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Svg width="100%" height="100%" viewBox="0 0 360 440" preserveAspectRatio="none">
      <Defs>
        <RadialGradient id={id} cx="52%" cy="34%" r="65%">
          <Stop offset="0" stopColor="#9565FB" />
          <Stop offset={0.45} stopColor="#5333A3" />
          <Stop offset="1" stopColor="#1E1646" />
        </RadialGradient>
      </Defs>
      <Path fill={'url(#' + id + ')'} d="M0 0H360V440H0Z" />
    </Svg>
    <Animated.View style={[StyleSheet.absoluteFill, drift]}>
      <Svg width="100%" height="100%" viewBox="0 0 360 440" preserveAspectRatio="none">
        <G transform="rotate(-24 180 172)" fill="none" stroke="#E8C1FF">
          <Ellipse cx={180} cy={172} rx={274} ry={92} strokeWidth={14} opacity={.05} />
          <Ellipse cx={180} cy={172} rx={274} ry={110} opacity={.23} />
        </G>
      </Svg>
    </Animated.View>
    <Animated.View style={[StyleSheet.absoluteFill, pan]}>
      <Svg width="100%" height="100%" viewBox="0 0 360 440" preserveAspectRatio="xMidYMin slice">
        <Path d="M37 22h1M98 80h1M170 19h1M225 41h1M321 30h1M295 62h1M26 146h1M82 171h1M145 136h1M303 188h1M54 260h1M83 314h1M344 290h1M303 231h1"
          stroke="#EFE1FF" strokeWidth={2.5} strokeLinecap="round" opacity={.64} />
        <Path d="M210 46l68-31M228 45l25-12M13 217l40-18M319 210l59-28" stroke="#CEC1FF" strokeLinecap="round" strokeWidth={2} opacity={.4} />
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, near]}>
        <Svg width="100%" height="100%" viewBox="0 0 360 440" preserveAspectRatio="xMidYMin slice">
          <Spark x={60} y={95} size={7} color="#FFDF8E" />
          <Spark x={331} y={138} size={10} color="#BAFFF2" />
          <Spark x={304} y={252} size={6} color="#FFF9EA" />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, far]}>
        <Svg width="100%" height="100%" viewBox="0 0 360 440" preserveAspectRatio="xMidYMin slice">
          <Spark x={211} y={46} size={6} color="#FFF9EA" />
          <Spark x={111} y={233} size={5} color="#FFE589" />
        </Svg>
      </Animated.View>
    </Animated.View>
    <ArrivalStreaks clock={clock} />
    <Animated.View style={[StyleSheet.absoluteFill, fade]}>
      <Svg width="100%" height="100%" viewBox="0 0 360 440" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id + 'Fade'} x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset={0.4} stopColor="#1E1646" stopOpacity={0} />
            <Stop offset={0.66} stopColor="#1E1646" />
          </LinearGradient>
        </Defs>
        <Path fill={'url(#' + id + 'Fade)'} d="M0 0H360V440H0Z" />
      </Svg>
    </Animated.View>
  </View>;
}

function MascotTail({ clock, idle }) {
  const swish = useFlightMotion(() => {
    'worklet';
    return flightPose(0, 0,
      curve(clock, [0, 530, 890, 1310, 1680, 2110, 2530, 2890, END_MS], [-28, 12, -16, 10, -22, 13, -10, 14, 8])
        - 7 * Math.sin(idle.value * 2 * Math.PI));
  });
  return <Track clock={clock} part="body">
    <FlightLayer motion={swish} radius={106}>
      <Tail d="M-23 30C-61 68-83 36-82 6" tip="translate(-82 6) rotate(2)" />
    </FlightLayer>
  </Track>;
}

function eyelids(clock, idle) {
  'worklet';
  if (clock.value < END_MS) {
    return curve(clock, [690, 745, 810, 900, 1540, 1600, 1710, 1790, 2430, 2490, 2660, 2790],
      [0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0]);
  }
  return interpolate(idle.value * IDLE_MS, [1040, 1100, 1150, 1240, 3390, 3460, 3550, 3650],
    [0, 1, 1, 0, 0, 1, 1, 0], 'clamp');
}

function Mascot({ clock, idle, children }) {
  const surprise = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(clock.value < 2470) };
  });
  const grin = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(clock.value >= 2710) };
  });
  const smile = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(clock.value >= 2470 && clock.value < 2710) };
  });
  const lids = useFlightMotion(() => {
    'worklet';
    return {
      opacity: Number(lidsVisible(eyelids(clock, idle))),
    };
  });
  const pupils = useFlightMotion(() => {
    'worklet';
    const gaze = [0, 460, 820, 1350, 1870, 2030, 2240, 2450, 2780];
    const x = curve(clock, gaze, [7, 8, 8, 6, 5, 8, 7, 3, 0]);
    const y = curve(clock, gaze, [-14, -11, -13, -16, -17, -13, -6, -2, -3]);
    const closed = eyelids(clock, idle);
    const glance = [.19, .25, .41, .49, .7, .76, .88, 1];
    const dx = curve(idle, glance, [0, 7, 7, 0, 0, -1, -1, 0]);
    const dy = curve(idle, glance, [0, -3, -3, -6, -6, 0, 0, 0]);
    return pupilPose(x + dx, y + dy, closed);
  });
  const nod = useFlightMotion(() => {
    'worklet';
    const lean = curve(idle, [.22, .32, .4, .55, .72, .82, 1], [0, 1, 1, 0, 0, -.45, 0]);
    const lift = 1.5 * (1 - Math.cos(idle.value * 4 * Math.PI));
    return flightPose(1.8 * lean, 1.1 * eyelids(clock, idle) - lift, 4 * lean);
  });
  const kick = useFlightMotion(() => {
    'worklet';
    return flightPose(0, 0,
      curve(clock, [0, 510, 920, 1350, 1700, 2000, 2300, 2600, END_MS], [18, -9, 4, 19, -12, 28, 8, -6, 0]));
  });
  return <>
    <Track clock={clock} part="body">
      <FlightLayer motion={kick} radius={76}>
        <Path fill="#332236" d="M-30 28Q-37 72-22 72Q-10 72-9 34M9 34Q10 72 24 70Q36 70 29 28" />
      </FlightLayer>
      <FlightLayer motion={nod}>
        <FlightArt radius={60}><Plum mirrored markings={false}>{false}</Plum></FlightArt>
        <FlightLayer motion={pupils} radius={22}><PlumPupils /></FlightLayer>
        <FlightLayer motion={lids} radius={27}><ClosedEyes /></FlightLayer>
        <FlightLayer motion={surprise} radius={29}><Ellipse cx={5} cy={21} rx={4.5} ry={6} fill="#180D26" /></FlightLayer>
        <FlightLayer motion={smile} radius={30}><PlumSmile toothTransform="scale(-1 1)" /></FlightLayer>
        <FlightLayer motion={grin} radius={34}><PlumSmile open toothTransform="scale(-1 1)" /></FlightLayer>
      </FlightLayer>
    </Track>
    {children}
    {/* Keep the markings above the upper arms but behind the gripping paws. */}
    <Track clock={clock} part="body">
      <FlightLayer motion={nod} radius={48}><PlumMarkings /></FlightLayer>
    </Track>
  </>;
}

function FlyingStar({ clock, idle }) {
  const expression = useDerivedValue(() => {
    const ms = clock.value;
    if (ms >= 2600 && ms < 3050) return 'joy';
    if ((ms >= 990 && ms < 1110) || (ms >= 2020 && ms < 2270)
      || (idle.value >= .696 && idle.value < .726)) return 'sleeping';
    return 'open';
  });
  const awake = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(expression.value === 'open') };
  });
  const sleepy = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(expression.value === 'sleeping') };
  });
  const joy = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(expression.value === 'joy') };
  });
  const halo = useFlightMotion(() => {
    'worklet';
    // Ready, jump and celebrate. Only the light pulses, never Blym.
    const signal = curve(clock, [1230, 1380, 1540, JUMP_MS, 1880, 2540, 2730, 3050],
      [0, .72, 0, 1, 0, 0, 1, 0]);
    return { ...flightPose(0, 0, 0, 1 + .18 * signal), opacity: .38 + .62 * signal };
  });
  const float = useFlightMotion(() => {
    'worklet';
    const t = idle.value * 2 * Math.PI;
    return flightPose(4 * (1 - Math.cos(t)), 5 * (Math.cos(t * 2) - 1), 12 * Math.sin(t * 2));
  });
  return <Track clock={clock} part="star">
    <FlightLayer motion={float}>
      <FlightLayer motion={halo} radius={34}>
        <Circle r={32} fill="#FFDF73" opacity={.24} />
        <Circle r={25} fill="#FFEA96" opacity={.37} />
      </FlightLayer>
      <FlightArt radius={24}><Star>{false}</Star></FlightArt>
      <FlightLayer motion={awake} radius={11}><StarEyes expression="open" /></FlightLayer>
      <FlightLayer motion={sleepy} radius={11}><StarEyes expression="sleeping" /></FlightLayer>
      <FlightLayer motion={joy} radius={11}><StarEyes expression="joy" /></FlightLayer>
    </FlightLayer>
  </Track>;
}

function StarTrail({ clock, delay, size }) {
  const path = times.map(ms => ms + delay);
  const x = frames.map(frame => frame.star[0]);
  const y = frames.map(frame => frame.star[1]);
  const trail = useFlightMotion(() => {
    'worklet';
    return {
      ...flightPose(curve(clock, path, x), curve(clock, path, y), 0),
      opacity: curve(clock, [340, 580, 900, 1060, 1360, 1720, 1920, 2490, 2820], [0, 1, .55, 0, 1, 0, 1, 1, 0]),
    };
  });
  return <FlightLayer motion={trail} radius={9}><Spark x={0} y={0} size={size} color="#FFF2B4" /></FlightLayer>;
}

function StarSpray({ clock, bottom }) {
  const start = CATCH_MS + (bottom ? 70 : 0);
  const motion = useAnimatedStyle(() => {
    const ms = clock.value - start;
    const tilt = interpolate(ms, [0, 360, 920], bottom ? [188, 181, 175] : [-6, 0, 3], 'clamp');
    return {
      opacity: interpolate(ms, [0, 110, 490, 920], [0, 1, .92, 0], 'clamp'),
      transform: [
        { rotate: tilt + 'deg' },
        { translateY: interpolate(ms, [0, 150, 350, 570, 920], [95, 25, -4, -8, 14], 'clamp') },
        { scale: interpolate(ms, [0, 160, 450, 920], [.53, .87, 1, 1.15], 'clamp') },
      ],
    };
  });
  return <Animated.View style={[styles.spray, bottom ? styles.lower : styles.upper, motion]}>
    <Svg width="100%" height="100%" viewBox="0 0 360 112">
      <Spark x={39} y={76} size={12} color="#FFE592" />
      <Spark x={125} y={35} size={9} color="#A4FFE6" />
      <Spark x={243} y={59} size={14} color="#FFF3B3" />
      <Spark x={320} y={88} size={8} color="#FFACCF" />
      <Path d="M76 58l-8-13M195 43l2-15M287 70l9-12" stroke="#C8ADFF" strokeWidth={5} strokeLinecap="round" />
      <Path d="M99 87l-5-6M215 84l4-8M272 30l5-7" stroke="#FF92AC" strokeWidth={4} strokeLinecap="round" />
      <Circle cx={161} cy={70} r={3} fill="#FFE592" />
      <Circle cx={309} cy={42} r={2.5} fill="#A4FFE6" />
    </Svg>
  </Animated.View>;
}

function OrbitAura({ clock }) {
  const id = 'halo' + useId().replace(/\W/g, '');
  const glow = useAnimatedStyle(() => ({ opacity: curve(clock, [0, ENTRY_MS, 700, JUMP_MS, CATCH_MS, CATCH_MS + 110, 2820, END_MS],
    [0, .82, .33, .19, .52, 1, .54, .32]) }));
  return <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Animated.View style={[styles.halo, glow]}>
      <Svg width="100%" height="100%" viewBox="0 0 360 360" preserveAspectRatio="none">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset={0.52} stopColor="#BC91FF" />
            <Stop offset={0.75} stopColor="#8140FE" stopOpacity={.48} />
            <Stop offset="1" stopColor="#672CF2" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={180} cy={180} r={180} fill={'url(#' + id + ')'} />
      </Svg>
    </Animated.View>
    <StarSpray clock={clock} />
    <StarSpray clock={clock} bottom />
  </View>;
}

function Burst({ clock, at, x, y, size }) {
  const burst = useFlightMotion(() => {
    'worklet';
    return {
      ...flightPose(x, y, 0, size * curve(clock, [at, at + 95, at + 235, at + 525], [.36, .78, 1.08, 1.28])),
      opacity: curve(clock, [at, at + 65, at + 240, at + 525], [0, 1, .86, 0]),
    };
  });
  return <FlightLayer motion={burst} radius={112}>
    <Circle r={73} fill="none" stroke="#FFF2D7" strokeWidth={2} opacity={.65} />
    {[0, 45, 90, 135, 180, 225, 270, 315].map(angle => <G key={angle} transform={'rotate(' + angle + ')'}>
      <Spark x={0} y={-93} size={angle % 90 ? 10 : 16} color={angle % 90 ? '#98FFDD' : '#FFF3AC'} />
      <Path d="M23-73L32-94" stroke="#FFF3D9" strokeWidth={3} strokeLinecap="round" />
    </G>)}
  </FlightLayer>;
}

// Two revolutions on approach, then one per idle loop. Both clocks meet at the same angle.
function orbitAngle(clock, idle) {
  'worklet';
  return (clock.value * 2 / END_MS + idle.value) * 2 * Math.PI;
}

function PlanetLight({ clock, idle }) {
  const id = 'sunrise' + useId().replace(/\W/g, '');
  const glow = useFlightMotion(() => {
    'worklet';
    const pulse = 1 - Math.cos(2 * orbitAngle(clock, idle));
    const flash = curve(clock, [CATCH_MS, CATCH_MS + 90, 2360, 2540, 2710, END_MS], [0, 1, 0, 0, .55, 0]);
    return { ...flightPose(0, 0, 0, 1 + .06 * pulse + .4 * flash), opacity: .6 + .1 * pulse + .2 * flash };
  });
  return <FlightLayer motion={glow} radius={80}>
    <Defs>
      <RadialGradient id={id} cx="50%" cy="50%" r="50%">
        <Stop offset={.4} stopColor="#FFE5A0" stopOpacity={.95} />
        <Stop offset={.63} stopColor="#FF9B83" stopOpacity={.45} />
        <Stop offset={1} stopColor="#FF679A" stopOpacity={0} />
      </RadialGradient>
    </Defs>
    <Circle r={78} fill={'url(#' + id + ')'} />
  </FlightLayer>;
}

function PlanetLayer({ clock, idle, motion, back = false }) {
  const tilt = useFlightMotion(() => {
    'worklet';
    return flightPose(0, 0, 4 * Math.sin(motion.value.phase));
  });
  return <Track clock={clock} part="planet">
    <FlightLayer motion={tilt}>
      {back ? <>
        <PlanetLight clock={clock} idle={idle} />
        <FlightArt radius={66}><OrbitRing /></FlightArt>
      </> : <MovingPlanet motion={motion} />}
    </FlightLayer>
  </Track>;
}

function ReachingPaw({ clock }) {
  // Close the fingers at the narrowest point. Crossfading would let the ring show through the paw.
  const stretch = useFlightMotion(() => {
    'worklet';
    const pinch = curve(clock, [810, 865, 935, 1430, 1495, 1560, 1700, 1750, 1800, CATCH_MS, CATCH_MS + 30, CATCH_MS + 115],
      [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    return flightPose(0, 0, 0, 1 - .13 * pinch, 1 + .07 * pinch);
  });
  const reach = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(openPaw(clock.value)) };
  });
  const grip = useFlightMotion(() => {
    'worklet';
    return { opacity: Number(!openPaw(clock.value)) };
  });
  return <Track clock={clock} part="right">
    <FlightLayer motion={stretch}>
      <FlightLayer motion={grip} radius={22}><Paw transform={GRIP_SCALE} /></FlightLayer>
      <FlightLayer motion={reach} radius={27}><G transform="rotate(122)"><OpenPaw /></G></FlightLayer>
    </FlightLayer>
  </Track>;
}

function openPaw(ms) {
  'worklet';
  return (ms >= 865 && ms < 1495) || (ms >= 1750 && ms < CATCH_MS + 30);
}

function Arm({ clock, part }) {
  return <Track clock={clock} part={part} radius={16}>
    <Path d="M-10-7C-5-16 5-16 10-7C13-1 12 9 9 8Q0 4-9 8C-12 9-13-1-10-7Z" fill="#332236" />
  </Track>;
}

const CatchScene = React.memo(function CatchScene({ clock, idle, scale }) {
  const orbit = useDerivedValue(() => ({
    phase: orbitAngle(clock, idle),
    // As Plum wraps his paws around the ring, ease into the gap between them.
    travel: curve(clock, [CATCH_MS + 90, 2400], [42, 10]),
    flare: curve(clock, [CATCH_MS, CATCH_MS + 90, 2310], [0, .45, 0]),
  }));
  const streak = useFlightMotion(() => {
    'worklet';
    return {
      ...flightPose(curve(clock, [JUMP_MS, 2100], [88, 14]), 158, 0),
      opacity: curve(clock, [JUMP_MS, 1820, CATCH_MS, 2110], [0, 1, 1, 0]),
    };
  });
  const camera = useFlightMotion(() => {
    'worklet';
    const zoom = curve(clock, [0, 400, 1260, 1650, CATCH_MS, 2060, 2330, 2620, 2820],
      [1.08, 1, 1.045, .98, 1.075, 1.10, 1, 1.025, 1]);
    const lift = curve(clock, [0, 2100, 2390, 2650, 2850], [ENTRY_LIFT, ENTRY_LIFT, ENTRY_LIFT / 2, -3, 0]) / scale;
    const bob = 3.5 * (Math.cos(idle.value * 2 * Math.PI) - 1);
    // Leave room for the tail as Plum winds up for each leap.
    const pan = curve(clock, [0, 420, 690, 850, 1120, 1450, 1650, 1840], [0, 14, 12, 20, 0, 0, 7, 0]);
    return flightPose(180 * (1 - zoom) + pan, 130 * (1 - zoom) + lift + bob, 0, zoom);
  });
  // The entrance moves by a fixed number of points even when the artwork shrinks in landscape.
  const canvasHeight = 310 * scale + ENTRY_LIFT;
  const scene = <FlightLayer motion={camera}>
    <FlightLayer motion={streak} radius={66}>
      <Path transform="translate(-58 -158)" d="M27 187l43-20M41 193l17-8M65 220l46-21M5 130l50-23M41 98l16-7"
        stroke="#B3FFF8" strokeWidth={3} strokeLinecap="round" opacity={.84} />
    </FlightLayer>
    <Burst clock={clock} at={CATCH_MS} x={269} y={86} size={1} />
    <Burst clock={clock} at={2540} x={180} y={141} size={.83} />
    <PlanetLayer clock={clock} idle={idle} motion={orbit} back />
    <FlyingStar clock={clock} idle={idle} />
    <MascotTail clock={clock} idle={idle} />
    <StarTrail clock={clock} delay={210} size={4} />
    <StarTrail clock={clock} delay={110} size={7} />
    <Mascot clock={clock} idle={idle}>
      <PlanetLayer clock={clock} idle={idle} motion={orbit} />
      <Arm clock={clock} part="rightArm" />
      <Arm clock={clock} part="leftArm" />
    </Mascot>
    <ReachingPaw clock={clock} />
    <Track clock={clock} part="left" radius={22}><Paw transform={GRIP_SCALE} /></Track>
  </FlightLayer>;
  if (layeredFlight) return <View style={[styles.stage, { width: 360, height: canvasHeight / scale,
    transformOrigin: 'center top', transform: [{ scaleX: -scale }, { scaleY: scale }] }]}>
    {scene}
  </View>;
  return <Svg style={styles.stage} width="100%" height={canvasHeight} viewBox={`0 0 360 ${canvasHeight / scale}`}>
    <G transform={flightTransform}>{scene}</G>
  </Svg>;
});

function cardMotion(clock) {
  'worklet';
  const recoil = [CATCH_MS, CATCH_MS + 40, CATCH_MS + 95, CATCH_MS + 155, CATCH_MS + 220, CATCH_MS + 310];
  return { transform: [
    { translateX: curve(clock, recoil, [0, -6, 4, -2.5, 1, 0]) },
    { translateY: curve(clock, [0, ENTRY_MS, 500, 1280, 1650, ...recoil], [18, -4, 0, -2, 4, 0, -5, 3, -2, 1, 0]) },
    { rotate: curve(clock, [0, ENTRY_MS, 500, 1280, 1650, ...recoil],
      [2.5, -.6, 0, -.65, 1, 0, -1.25, .8, -.45, .15, 0]) + 'deg' },
    { scale: curve(clock, [0, 130, ENTRY_MS, 460, 1450, 1650, CATCH_MS, CATCH_MS + 70, 2190, 2390],
      [.85, .98, 1.02, 1, 1, .965, 1, 1.045, .994, 1]) },
  ] };
}

export default function OrbitCatch({ started, active, reduced, lang, title, children }) {
  const { height, width } = useWindowDimensions();
  const sceneWidth = Math.max(1, Math.min(SURFACE.dialogWidth.sm, width - 2 * SPACE.xl));
  const scale = Math.min(sceneWidth / 360, Math.max(88, height * .9 - 200) / 260);
  const clock = useSharedValue(reduced ? END_MS : 0);
  const idle = useSharedValue(0);
  const [settled, setSettled] = useState(false);
  const [skipped, setSkipped] = useState(reduced);
  const [revealed, setRevealed] = useState(false);
  const caught = useRef(false);
  const showResult = reduced || skipped || revealed;

  useEffect(() => {
    if (!started) return;
    const catchPlanet = () => {
      if (!caught.current) triggerHaptic('success');
      caught.current = true;
    };
    if (reduced || skipped) {
      clock.value = END_MS;
      setSkipped(true);
      catchPlanet();
      return;
    }
    clock.value = withTiming(END_MS, { duration: END_MS, easing: Easing.linear }, finished => {
      if (finished) scheduleOnRN(setSettled, true);
    });
    const start = Date.now();
    // Drop late cues instead of playing them together when the app resumes.
    const cue = (ms, play) => setTimeout(() => {
      if (AppState.currentState === 'active' && Date.now() - start < ms + 120) play();
    }, ms);
    const entryTimer = cue(ENTRY_MS, () => triggerHaptic('open'));
    const jumpTimer = cue(JUMP_MS, () => triggerHaptic('swipe'));
    const catchTimer = cue(CATCH_MS, catchPlanet);
    const revealTimer = setTimeout(() => setRevealed(true), REVEAL_MS);
    return () => {
      clearTimeout(entryTimer);
      clearTimeout(jumpTimer);
      clearTimeout(catchTimer);
      clearTimeout(revealTimer);
      cancelAnimation(clock);
    };
  }, [clock, reduced, skipped, started]);

  useEffect(() => {
    if (!started || !active || reduced || !(settled || skipped)) return;
    idle.value = 0;
    idle.value = withRepeat(withTiming(1, { duration: IDLE_MS, easing: Easing.linear }), -1);
    return () => cancelAnimation(idle);
  }, [active, idle, reduced, settled, skipped, started]);

  const card = useAnimatedStyle(() => cardMotion(clock));
  const result = useAnimatedStyle(() => ({
    opacity: curve(clock, [REVEAL_MS, 2680], [0, 1]),
    transform: [{ translateY: curve(clock, [REVEAL_MS, 2570, 2680, 2820], [22, 3, -2, 0]) }],
  }));
  const skip = useAnimatedStyle(() => ({ opacity: curve(clock, [2130, REVEAL_MS], [1, 0]) }));
  return <>
    {!reduced && <OrbitAura clock={clock} />}
    <DialogCard as={Animated.View} surface modal wide={false} aria-label={title}
      style={[styles.card, !reduced && card]}>
      <Galaxy clock={clock} idle={idle} />
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={[styles.scene, { height: 260 * scale }]}>
        <CatchScene clock={clock} idle={idle} scale={scale} />
      </View>
      <Animated.View style={[styles.result, result]}
        pointerEvents={showResult ? 'auto' : 'none'} accessibilityElementsHidden={!showResult}
        importantForAccessibility={showResult ? 'auto' : 'no-hide-descendants'}
        {...(Platform.OS === 'web' && { inert: !showResult })}>
        {children}
      </Animated.View>
      {!showResult && <Pressable style={styles.skip} accessibilityRole="button" accessibilityLabel={t('common.skip', lang)}
        onPress={() => setSkipped(true)}>
        <Animated.Text style={[styles.skipText, skip]}>
          {t('common.skip', lang)}
        </Animated.Text>
      </Pressable>}
    </DialogCard>
  </>;
}

const styles = StyleSheet.create({
  card: { flexShrink: 1, backgroundColor: '#1E1646', borderColor: '#8F79D3' },
  galaxy: { transform: [{ scaleX: -1 }] },
  halo: { position: 'absolute', top: '-36%', bottom: '-36%', left: '-40%', right: '-40%' },
  spray: { position: 'absolute', width: '100%', height: 112 },
  upper: { top: -112 },
  lower: { bottom: -112 },
  scene: { alignItems: 'center', justifyContent: 'center' },
  stage: { position: 'absolute', top: 0 },
  result: { flexShrink: 1 },
  skip: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end', alignItems: 'center', paddingBottom: SPACE.xl },
  skipText: { ...TYPE.label, color: '#DEDCF6' },
});
