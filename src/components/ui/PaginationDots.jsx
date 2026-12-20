import React, { useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { CONTROL_HEIGHT, RADIUS } from '../../config/uiTokens';

const PITCH = 28;
const DOT = 8;
const PILL = 22;

export const paginationWidth = count => count * PITCH;

// Two overlapping pills keep the ends round as the leading edge pulls ahead of the trailing edge.
function markerEdges(position, count) {
  const inputRange = Array.from({ length: (count - 1) * 4 + 1 }, (_, i) => i / 4);
  return [-1, 1].map(direction => position.interpolate({
    inputRange,
    outputRange: inputRange.map(page => {
      const fraction = page % 1;
      return PITCH * (page + direction * fraction * (1 - fraction));
    }),
    extrapolate: 'clamp',
  }));
}

export default function PaginationDots({ labels, activeIndex, position, onSelect, themeColors, disabled }) {
  const buttons = useRef([]);
  if (labels.length < 2) return null;
  const edges = position ? markerEdges(position, labels.length) : [activeIndex * PITCH];

  function handleKey(event, index) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    const last = labels.length - 1;
    let next;
    switch (event.key) {
      case 'ArrowLeft': next = index ? index - 1 : last; break;
      case 'ArrowRight': next = index === last ? 0 : index + 1; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons.current[next]?.focus({ preventScroll: true });
    onSelect(next);
  }

  return <View style={styles.row}>
    {labels.map((label, index) => (
      <Pressable key={index} accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ selected: index === activeIndex, disabled: !!disabled }}
        disabled={disabled} onPress={() => onSelect(index)}
        {...(Platform.OS === 'web' && {
          'aria-pressed': index === activeIndex,
          ref: node => { buttons.current[index] = node; },
          onKeyDown: event => handleKey(event, index),
        })}
        style={styles.target}>
        {({ hovered, pressed }) => <View style={[styles.dot, { backgroundColor: themeColors.textColor2 },
          index !== activeIndex && (hovered || pressed) && styles.highlight]} />}
      </Pressable>
    ))}
    {edges.map((translateX, index) => <Animated.View key={index} pointerEvents="none"
      style={[styles.marker, { backgroundColor: themeColors.accentColor, transform: [{ translateX }] }]} />)}
  </View>;
}

const styles = StyleSheet.create({
  row: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center' },
  target: { width: PITCH, height: CONTROL_HEIGHT.md, justifyContent: 'center', alignItems: 'center' },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, opacity: 0.5 },
  highlight: { opacity: 1 },
  marker: { position: 'absolute', left: (PITCH - PILL) / 2, width: PILL, height: DOT, borderRadius: RADIUS.pill },
});
