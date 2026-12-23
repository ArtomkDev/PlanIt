import React, { useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import CardPattern from '../../../../../components/CardPattern';
import { PATTERN_LIMITS, patternContrast } from '../../../../../config/classPatterns';
import { RADIUS, SPACE, TYPE } from '../../../../../config/uiTokens';

const limit = (key, number) => {
  const [low, high] = PATTERN_LIMITS[key];
  return Math.round(Math.max(low, Math.min(high, number)));
};

export default function PatternPreview({ pattern, setPattern, title, hint }) {
  const [size, setSize] = useState({ width: 300, height: 100 });
  const current = useRef(pattern);
  current.current = pattern;
  const start = useRef({});
  const gesture = useMemo(() => {
    const pan = Gesture.Pan().runOnJS(true).minDistance(2).maxPointers(1)
      .onBegin(() => { start.current.pan = current.current; })
      .onUpdate(({ translationX, translationY, numberOfPointers }) => {
        if (numberOfPointers > 1) return;
        const { x, y } = start.current.pan;
        setPattern(prev => ({
          ...prev,
          x: limit('x', x + translationX * 100 / size.height),
          y: limit('y', y + translationY * 100 / size.height),
        }));
      });
    const pinch = Gesture.Pinch().runOnJS(true)
      .onStart(() => { start.current.zoom = current.current.zoom; })
      .onUpdate(({ scale }) => {
        const zoom = limit('zoom', start.current.zoom * scale);
        setPattern(prev => ({ ...prev, zoom }));
      });
    const turn = Gesture.Rotation().runOnJS(true)
      .onStart(() => { start.current.rotation = current.current.rotation; })
      .onUpdate(event => {
        const degrees = start.current.rotation + event.rotation * 180 / Math.PI;
        const rotation = (Math.round(degrees) % 360 + 360) % 360;
        setPattern(prev => ({ ...prev, rotation }));
      });
    return Gesture.Simultaneous(pan, pinch, turn);
  }, [setPattern, size.height]);

  const { foreground, shade } = useMemo(() => patternContrast(pattern), [pattern.base, pattern.ink]);
  return <GestureDetector gesture={gesture} touchAction="none">
    <View style={styles.card} testID="pattern-preview" accessible accessibilityLabel={title} accessibilityHint={hint}
      onLayout={({ nativeEvent: { layout } }) => {
        if (layout.width && layout.height) setSize({ width: layout.width, height: layout.height });
      }}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <CardPattern pattern={pattern} ratio={size.width / size.height} shade={shade} />
      </View>
      <Text numberOfLines={2} style={[styles.name, { color: foreground }]}>{title}</Text>
    </View>
  </GestureDetector>;
}

const styles = StyleSheet.create({
  card: { height: 92, borderRadius: RADIUS.card, overflow: 'hidden', justifyContent: 'center', cursor: 'grab' },
  name: { ...TYPE.subtitle, width: '64%', paddingLeft: SPACE.lg, userSelect: 'none' },
});
