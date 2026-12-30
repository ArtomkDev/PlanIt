import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { DURATION, motionDuration } from '../config/motion';
import { useScheduleData, useScheduleLayout } from '../context/ScheduleProvider';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import { peekStudyBackground, readStudyBackground } from '../services/studyBackground';
import { resolveStudyBackground } from '../utils/studyBackground';
import ThemeLandscape from './ThemeLandscape';

// The decoded image stays in expo-image's memory cache, so a page that shows the same photo draws it in its first frame.
export function StudyBackgroundImage({ uri, opacity, saturation = 1 }) {
  return <View pointerEvents="none" accessible={false} style={[StyleSheet.absoluteFill, { opacity },
    saturation !== 1 && { filter: `saturate(${saturation})` }]}>
    <Image source={{ uri }} contentFit="cover" cachePolicy="memory" style={StyleSheet.absoluteFill} />
  </View>;
}

export function StudyLandscape({ name, opacity, saturation = 1 }) {
  const { orbitAnimations } = useScheduleLayout();
  const style = useMemo(() => [{ opacity }, saturation !== 1 && { filter: `saturate(${saturation})` }],
    [opacity, saturation]);
  return <ThemeLandscape name={name} animate={orbitAnimations} style={style} />;
}

// Undefined while the photo is being read, null when the slot has none.
function useStoredBackground(slot) {
  const { user } = useScheduleData();
  const uid = user?.uid;
  const uri = slot ? peekStudyBackground(uid, slot) : null;
  // Reading fills the shared cache; the state only renders the result.
  const [read, setRead] = useState(null);
  useEffect(() => {
    if (uri !== undefined) return undefined;
    let active = true;
    const finish = () => { if (active) setRead({ uid, slot }); };
    readStudyBackground(uid, slot).then(finish, finish);
    return () => { active = false; };
  }, [uid, slot, uri]);
  return uri === undefined && read?.uid === uid && read?.slot === slot ? null : uri;
}

// A page that slides over another carries its own copy of the background.
export default function StudyBackground({ slot, landscape, opacity, saturation }) {
  const uri = useStoredBackground(slot);
  if (uri) return <StudyBackgroundImage uri={uri} opacity={opacity} saturation={saturation} />;
  return uri === null && landscape ? <StudyLandscape name={landscape} opacity={opacity} saturation={saturation} /> : null;
}

let nextLayerKey = 0;

function BackdropLayer({ layer, duration, onHidden }) {
  const fade = useRef(new Animated.Value(layer.appear ? 0 : 1)).current;
  const look = useRef(new Animated.Value(layer.opacity)).current;
  const opacity = useMemo(() => Animated.multiply(fade, look), [fade, look]);
  const useNativeDriver = Platform.OS !== 'web';
  useEffect(() => {
    Animated.timing(fade, { toValue: layer.leaving ? 0 : 1, duration, useNativeDriver }).start(({ finished }) => {
      if (finished && layer.leaving) onHidden(layer.key);
    });
  }, [layer.leaving]);
  useEffect(() => {
    Animated.timing(look, { toValue: layer.opacity, duration, useNativeDriver }).start();
  }, [layer.opacity]);
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity }]}>
    {layer.uri
      ? <StudyBackgroundImage uri={layer.uri} opacity={1} saturation={layer.saturation} />
      : <StudyLandscape name={layer.landscape} opacity={1} saturation={layer.saturation} />}
  </Animated.View>;
}

// Keep a shared photo or landscape mounted while the interface switches tabs.
export function StudyBackdrop({ screen, landscape }) {
  const { global } = useScheduleData();
  const reduceMotion = useReducedMotionPreference();
  const background = resolveStudyBackground(global?.appearance, screen, landscape);
  const uri = useStoredBackground(background?.slot);
  const scene = uri ? undefined : background?.landscape;
  const saturation = background?.saturation ?? 1;
  const opacity = background?.opacity ?? 0;
  const [layers, setLayers] = useState([]);
  const shown = useRef(false);

  useEffect(() => {
    // Keep the current background until the next photo has been read.
    if (uri === undefined) return;
    const appear = shown.current;
    if (uri || scene) shown.current = true;
    setLayers(previous => {
      const top = previous[previous.length - 1];
      if (top && !top.leaving && top.uri === uri && top.landscape === scene && top.saturation === saturation) {
        return top.opacity === opacity ? previous : [...previous.slice(0, -1), { ...top, opacity }];
      }
      const leaving = previous.map(layer => (layer.leaving ? layer : { ...layer, leaving: true }));
      return uri || scene ? [...leaving, { key: ++nextLayerKey, uri, landscape: scene, saturation, opacity, appear }] : leaving;
    });
  }, [uri, scene, saturation, opacity]);

  const hide = key => setLayers(previous => previous.filter(layer => layer.key !== key));
  const duration = motionDuration(DURATION.page, reduceMotion);
  return layers.map(layer => <BackdropLayer key={layer.key} layer={layer} duration={duration} onHidden={hide} />);
}
