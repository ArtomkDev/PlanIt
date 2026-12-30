import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Svg, { Path } from 'react-native-svg';
import { OrbitIcon } from '../../../../components/ui/BrandIcons';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';

function ShootingStar({ progress, color, size, x, y, delay }) {
  const travel = progress.interpolate({ inputRange: [delay, delay + 0.5], outputRange: [0, 1], extrapolate: 'clamp' });
  const opacity = travel.interpolate({ inputRange: [0, 0.25, 0.6, 1], outputRange: [0, 1, 1, 0] });
  const distance = to => travel.interpolate({ inputRange: [0, 0.5, 1], outputRange: [to * 0.42, to * 0.82, to] });
  return <Animated.View style={[StyleSheet.absoluteFill, styles.star, { opacity, transform: [
    { translateX: distance(x) },
    { translateY: distance(y) },
    { rotate: travel.interpolate({ inputRange: [0, 1], outputRange: ['-40deg', '50deg'] }) },
  ] }]}>
    <Svg width={size} height={size} viewBox="-10 -10 20 20">
      <Path fill={color} d="M0-10Q1-1 9 0Q1 1 0 10Q-1 1-9 0Q-1-1 0-10Z" />
    </Svg>
  </Animated.View>;
}

export default function OrbitMenuIcon({ size, color }) {
  const focused = useIsFocused();
  const reduced = useReducedMotionPreference();
  const play = focused && !reduced;
  const progress = useRef(new Animated.Value(play ? 0 : 1)).current;
  useEffect(() => {
    if (!play) return;
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1, duration: 680, easing: Easing.linear,
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    animation.start();
    return () => {
      animation.stop();
      progress.setValue(1);
    };
  }, [play, progress]);

  const arc = outputRange => progress.interpolate({ inputRange: [0, 0.19, 0.35, 0.62, 1], outputRange });
  return <View pointerEvents="none" accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants">
    <Animated.View style={play && { transform: [
      { translateY: arc([1, -1.5, -2, 0.5, 0]) },
      { rotate: arc(['-14deg', '3deg', '7deg', '-2deg', '0deg']) },
      { scale: arc([0.88, 1.04, 1.08, 0.99, 1]) },
    ] }}>
      <OrbitIcon size={size} color={color} />
    </Animated.View>
    {play && <ShootingStar progress={progress} color={color} size={8} x={11} y={-11} delay={0.32} />}
  </View>;
}

const styles = StyleSheet.create({
  star: { justifyContent: 'center', alignItems: 'center' },
});
