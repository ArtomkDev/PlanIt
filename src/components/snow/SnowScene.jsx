import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { useIsFocused, useRoute } from '@react-navigation/native';
import { Asset } from 'expo-asset';
import { Image } from 'expo-image';
import Animated, {
  cancelAnimation, createAnimatedComponent, Easing, measure, runOnJS, useAnimatedProps,
  useAnimatedRef, useAnimatedStyle, useFrameCallback, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useScheduleLayout } from '../../context/ScheduleProvider';
import { SnowEdgeContext } from '../../context/SnowEdgeContext';
import useAppTheme from '../../hooks/useAppTheme';
import useWinterSeason from '../../hooks/useWinterSeason';
import { prefersLightweightSnow } from '../../utils/devicePerformance';
import { advanceSnowfall, createSnowfall, flakeCount, refreshEdge, resizeSnowfall } from './snowfall';
import useSnowTilt from './useSnowTilt';

const AnimatedPath = createAnimatedComponent(Path);
const darkSnow = { far: require('../../../assets/snow/far.png'), near: require('../../../assets/snow/near.png') };
const lightSnow = { far: require('../../../assets/snow/far-light.png'), near: require('../../../assets/snow/near-light.png') };

function SnowMarker({ edges, color, inset = 0, top = 0, viewport = false, inside = false }) {
  const { name: tab } = useRoute();
  const ref = useAnimatedRef();
  const id = React.useId();
  const path = useSharedValue('');
  const dots = useAnimatedProps(() => ({ d: path.value }));
  useEffect(() => {
    edges.modify(list => {
      'worklet';
      return [...list, { id, tab, ref, viewport, path }];
    });
    return () => edges.modify(list => {
      'worklet';
      return list.filter(edge => edge.id !== id);
    });
  }, [edges, id, path, ref, tab, viewport]);
  return <View ref={ref} collapsable={false} pointerEvents="none" accessible={false} aria-hidden
    style={[styles.marker, { top, left: inset, right: inset }, viewport ? { bottom: 0 } : styles.rim]}>
    {!viewport && (
      <Svg width="100%" height={3} style={{ position: 'absolute', left: 0, top: inside ? -0.6 : -2.1 }}>
        <AnimatedPath animatedProps={dots} strokeLinecap="round" fill="none" stroke={color} strokeWidth={1.45} opacity={0.47} />
      </Svg>
    )}
  </View>;
}

// Only recheck a candidate on contact. It may have scrolled away since the last sample.
function isCurrentEdge(edge) {
  'worklet';
  const rect = measure(edge.ref);
  return rect && rect.pageY === edge.pageY && rect.pageX === edge.pageX && rect.width === edge.width;
}

function visibleEdges(markers, frame, field) {
  'worklet';
  const visible = [];
  if (!frame) return visible;
  const viewports = [];
  for (const marker of markers) {
    if (!marker.viewport || marker.tab !== field.tab) continue;
    const bounds = measure(marker.ref);
    if (bounds) viewports.push(bounds);
  }
  if (!viewports.length) return visible;
  for (const edge of markers) {
    if (edge.viewport || edge.tab !== field.tab) continue;
    const rect = measure(edge.ref);
    if (!rect || rect.width < 8) continue;
    const center = rect.pageX + rect.width / 2;
    const viewport = viewports.find(box => center >= box.pageX && center <= box.pageX + box.width);
    if (!viewport || rect.pageY < viewport.pageY || rect.pageY >= viewport.pageY + viewport.height) continue;
    edge.pageX = rect.pageX;
    edge.pageY = rect.pageY;
    edge.x = edge.pageX - frame.pageX;
    edge.y = edge.pageY - frame.pageY;
    refreshEdge(edge, rect.width, field.time, field.wind);
    visible.push(edge);
  }
  return visible;
}

// Each layer repeats a cached texture. The pre-coloured variants avoid a tint filter per tile.
const SnowLayer = React.memo(function SnowLayer({ width, height, near, dark, drift, sparse }) {
  const progress = useSharedValue(0);
  const webTile = React.useRef(null);
  const side = (near ? 317 : 353) + (sparse ? 72 : 0);
  const amplitude = near ? 7 : -6;
  useEffect(() => {
    const duration = side * (near ? 32 : 51);
    if (Platform.OS === 'web' && webTile.current?.animate) {
      // Let the compositor keep falling snow moving while JS mounts a screen or sheet.
      const frames = Array.from({ length: 17 }, (_, i) => {
        const t = i / 16;
        const x = amplitude * Math.sin(t * Math.PI * 2);
        return { transform: `translate(${x}px, ${t * side}px)` };
      });
      const animation = webTile.current.animate(frames, { duration, iterations: Infinity });
      return () => animation.cancel();
    }
    progress.value = withRepeat(withTiming(1, { duration, easing: Easing.linear }), -1);
    return () => cancelAnimation(progress);
  }, [amplitude, near, progress, side]);
  const motion = useAnimatedStyle(() => {
    const wave = amplitude * Math.sin(progress.value * Math.PI * 2);
    const shift = wave + drift.value * (near ? 1.15 : 0.7);
    return { transform: [
      { translateY: side * (progress.value - 1) },
      { translateX: ((shift % side + side) % side) - side },
    ] };
  });
  const palette = dark ? darkSnow : lightSnow;
  const source = near ? palette.near : palette.far;
  const size = { width: width + side, height: height + side };
  if (Platform.OS === 'web') {
    const background = {
      ...StyleSheet.absoluteFill, left: -7, right: -7,
      backgroundImage: 'url("' + Asset.fromModule(source).uri + '")',
      backgroundSize: side + 'px ' + side + 'px',
      backgroundRepeat: 'repeat',
      willChange: 'transform',
    };
    return <Animated.View style={[styles.layer, size, motion]}>
      <View ref={webTile} style={background} />
    </Animated.View>;
  }
  const tiles = [];
  for (let y = 0; y < height + side; y += side) {
    for (let x = 0; x < width + side; x += side) {
      tiles.push(<Image key={x + '-' + y} source={source} contentFit="fill" cachePolicy="memory"
        style={{ position: 'absolute', left: x, top: y, width: side, height: side }} />);
    }
  }
  return <Animated.View style={[styles.layer, size, motion]}>
    {tiles}
  </Animated.View>;
});

function ForegroundFlake({ positions, index, color }) {
  const motion = useAnimatedStyle(() => {
    const point = positions.value[index];
    return { transform: [{ translateX: point?.x ?? -3 }, { translateY: point?.y ?? -3 }] };
  });
  return <Animated.View style={[styles.flake, { backgroundColor: color }, motion]} />;
}

function SnowPerformance({ mode, onChange }) {
  const sample = useSharedValue({ elapsed: 0, frames: 0, stalled: 0, smooth: 0, slow: 0, reported: false });
  const native = Platform.OS !== 'web';
  const detailed = mode === 'detailed';
  const physicsMinimum = native ? 40 : 24;
  useFrameCallback(useCallback(({ timeSincePreviousFrame, timeSinceFirstFrame }) => {
    'worklet';
    // Sample actual UI frames after startup. A single stall must not decide the preset.
    if (timeSinceFirstFrame < 1500 || !timeSincePreviousFrame) return;
    const stats = sample.value;
    if (stats.reported) return;
    const ms = Math.min(timeSincePreviousFrame, 100);
    stats.elapsed += ms;
    if (ms >= 40) stats.stalled += ms;
    stats.frames++;
    if (stats.elapsed < 1200) return;

    const fps = stats.frames * 1000 / stats.elapsed;
    // Fast displays can average over 60 fps despite spending a fifth of the time in long frames.
    const stuttering = native && stats.stalled >= stats.elapsed * 0.2;
    const slow = detailed ? fps < physicsMinimum || stuttering : fps < 20;
    stats.elapsed = 0;
    stats.frames = 0;
    stats.stalled = 0;
    stats.smooth = fps >= 52 && !stuttering ? stats.smooth + 1 : 0;
    stats.slow = slow ? stats.slow + 1 : 0;
    if (mode === 'checking' && stats.smooth >= 2) {
      stats.reported = true;
      runOnJS(onChange)('detailed');
    } else if (stats.slow >= (detailed ? 2 : 4)) {
      stats.reported = true;
      runOnJS(onChange)(detailed ? 'simple' : 'off');
    }
  }, [detailed, mode, native, onChange, physicsMinimum, sample]));
  return null;
}

function DetailedSnow({ width, height, color, frame, edges, drift, activeTab }) {
  const tilt = useSnowTilt();
  const field = useSharedValue(null);
  const positions = useSharedValue([]);
  const lastDraw = useSharedValue(0);
  useFrameCallback(useCallback(({ timestamp }) => {
    'worklet';
    const elapsed = timestamp - lastDraw.value;
    if (elapsed < 32) return;
    lastDraw.value = timestamp;
    if (!field.value) field.value = createSnowfall(width, height, timestamp / 1000);
    const snow = field.value;
    if (snow.width !== width || snow.height !== height) resizeSnowfall(snow, width, height);
    // Retain each tab's snow, but never let hidden cards catch flakes from another tab.
    if (snow.tab !== activeTab.value || snow.markers !== edges.value || timestamp >= snow.nextMeasure) {
      snow.tab = activeTab.value;
      snow.markers = edges.value;
      snow.surfaces = visibleEdges(snow.markers, measure(frame), snow);
      snow.nextMeasure = timestamp + 500;
    }
    advanceSnowfall(snow, elapsed, tilt.value, snow.surfaces, isCurrentEdge);
    drift.value = snow.drift;
    positions.value = snow.flakes.slice();
  }, [activeTab, drift, edges, field, frame, height, lastDraw, positions, tilt, width]));

  return Array.from({ length: flakeCount(width, height) }, (_, index) => (
    <ForegroundFlake key={index} positions={positions} index={index} color={color} />
  ));
}

const Snowfall = React.memo(function Snowfall({ mode, edges, onModeChange, dark, color, activeTab, left, bottom }) {
  const frame = useAnimatedRef();
  // Keep the same tiles in flight when physics starts or stops.
  const [sparse] = useState(mode === 'simple');
  const drift = useSharedValue(0);
  const [size, setSize] = useState(null);
  const layout = ({ nativeEvent: { layout: { width, height } } }) => {
    setSize(previous => previous?.width === width && previous?.height === height ? previous : { width, height });
  };
  return <View ref={frame} testID="snowfall" pointerEvents="none" aria-hidden accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants" onLayout={layout} style={[styles.overlay, { left, bottom }]}>
    {size?.width > 0 && size.height > 0 && <>
      <SnowLayer {...size} dark={dark} drift={drift} sparse={sparse} near={false} />
      <SnowLayer {...size} dark={dark} drift={drift} sparse={sparse} near />
      {(Platform.OS !== 'web' || mode === 'detailed') && (
        <SnowPerformance key={mode} mode={mode} onChange={onModeChange} />
      )}
      {mode === 'detailed' && <DetailedSnow {...size} color={color} drift={drift} activeTab={activeTab}
        frame={frame} edges={edges} />}
    </>}
  </View>;
});

// Native AppState can be unknown while the first screen is already visible.
const isForeground = state => state == null || state === 'unknown' || state === 'active';

export default function SnowScene({ children, tab, reduceMotion, left = 0, bottom = 0 }) {
  const winter = useWinterSeason();
  const focused = useIsFocused();
  const { snowEnabled, pauseSnow } = useScheduleLayout();
  const { colorScheme } = useAppTheme();
  const dark = colorScheme === 'dark';
  const color = dark ? '#EFF8FF' : '#5188BC';
  const [active, setActive] = useState(() => isForeground(AppState.currentState));
  const [mode, setMode] = useState(() => {
    if (!tab || prefersLightweightSnow()) return 'simple';
    return Platform.OS === 'web' ? 'detailed' : 'checking';
  });
  const changeMode = useCallback(next => {
    if (next === 'off') pauseSnow();
    else setMode(next);
  }, [pauseSnow]);
  const edges = useSharedValue([]);
  const activeTab = useSharedValue(tab);
  useEffect(() => { activeTab.value = tab; }, [activeTab, tab]);
  const snowEdge = useCallback(props => <SnowMarker edges={edges} color={color} {...props} />, [edges, color]);
  const enabled = focused && tab !== 'SettingsTab' && winter && snowEnabled && !reduceMotion;
  useEffect(() => {
    if (!enabled) return undefined;
    setActive(isForeground(AppState.currentState));
    const subscription = AppState.addEventListener('change', state => setActive(isForeground(state)));
    return () => subscription.remove();
  }, [enabled]);

  return <SnowEdgeContext.Provider value={enabled && active && mode === 'detailed' ? snowEdge : null}>
    {children}
    {enabled && active && <Snowfall mode={mode} edges={edges} onModeChange={changeMode} dark={dark}
      color={color} activeTab={activeTab} left={left} bottom={bottom} />}
  </SnowEdgeContext.Provider>;
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  layer: { position: 'absolute', top: 0, left: 0 },
  marker: { position: 'absolute' },
  rim: { height: 3, zIndex: 2 },
  flake: { position: 'absolute', left: -1, top: -1, width: 1.9, height: 1.9, borderRadius: 1, opacity: 0.5 },
});
