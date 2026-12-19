import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { DURATION, motionDuration } from '../config/motion';
import { useScheduleData } from '../context/ScheduleProvider';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import { peekStudyBackground, readStudyBackground } from '../services/studyBackground';
import { resolveStudyBackground } from '../utils/studyBackground';

// The decoded image stays in expo-image's memory cache, so a page that shows the same photo draws it in its first frame.
export function StudyBackgroundImage({ uri, opacity, saturation = 1 }) {
  return <View pointerEvents="none" accessible={false} style={[StyleSheet.absoluteFill, { opacity },
    saturation !== 1 && { filter: `saturate(${saturation})` }]}>
    <Image source={{ uri }} contentFit="cover" cachePolicy="memory" style={StyleSheet.absoluteFill} />
  </View>;
}

// Undefined while the photo is being read, null when the slot has none.
function useStoredBackground(slot) {
  const { user } = useScheduleData();
  const uid = user?.uid;
  const uri = slot ? peekStudyBackground(uid, slot) : null;
  // Reading fills the shared cache; the state only renders the result.
  const [, setRead] = useState(null);
  useEffect(() => {
    if (uri !== undefined) return undefined;
    let active = true;
    readStudyBackground(uid, slot).then(value => { if (active) setRead(value); }, () => {});
    return () => { active = false; };
  }, [uid, slot, uri]);
  return uri;
}

// A page that slides over another carries its own copy of the photo.
export default function StudyBackground({ slot, opacity, saturation }) {
  const uri = useStoredBackground(slot);
  return uri ? <StudyBackgroundImage uri={uri} opacity={opacity} saturation={saturation} /> : null;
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
    <StudyBackgroundImage uri={layer.uri} opacity={1} saturation={layer.saturation} />
  </Animated.View>;
}

// One photo behind every tab. Switching tabs moves only the interface over it; a tab with another photo
// or another look fades over to it.
export function StudyBackdrop({ screen }) {
  const { global } = useScheduleData();
  const reduceMotion = useReducedMotionPreference();
  const background = resolveStudyBackground(global?.appearance, screen);
  const uri = useStoredBackground(background?.slot);
  const saturation = background?.saturation ?? 1;
  const opacity = background?.opacity ?? 0;
  const [layers, setLayers] = useState([]);
  const shown = useRef(false);

  useEffect(() => {
    // Keep the current photo until the next one has been read.
    if (uri === undefined) return;
    const appear = shown.current;
    if (uri) shown.current = true;
    setLayers(previous => {
      const top = previous[previous.length - 1];
      if (top && !top.leaving && top.uri === uri && top.saturation === saturation) {
        return top.opacity === opacity ? previous : [...previous.slice(0, -1), { ...top, opacity }];
      }
      const leaving = previous.map(layer => (layer.leaving ? layer : { ...layer, leaving: true }));
      return uri ? [...leaving, { key: ++nextLayerKey, uri, saturation, opacity, appear }] : leaving;
    });
  }, [uri, saturation, opacity]);

  const hide = key => setLayers(previous => previous.filter(layer => layer.key !== key));
  const duration = motionDuration(DURATION.page, reduceMotion);
  return layers.map(layer => <BackdropLayer key={layer.key} layer={layer} duration={duration} onHidden={hide} />);
}
