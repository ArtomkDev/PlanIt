import React, { useEffect, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { DURATION } from '../../config/motion';
import splash from '../../config/splash.cjs';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import { t } from '../../utils/i18n';

const useNativeDriver = Platform.OS !== 'web';

export default function StartupScreen({ lang, dark, hasFirstFrame, ready, onVisibilityChange }) {
  // Restoring the saved app theme can change Appearance while the splash is still visible.
  const [isDark] = useState(dark);
  const backgroundColor = isDark ? splash.dark.backgroundColor : splash.backgroundColor;
  const logo = isDark ? require('../../../assets/splash-icon-dark.png') : require('../../../assets/splash-icon.png');
  const reduceMotion = useReducedMotionPreference();
  const [logoLoaded, setLogoLoaded] = useState(false);
  const [presented, setPresented] = useState(false);
  const canPulse = Platform.OS === 'web' || presented;
  const opacity = useRef(new Animated.Value(1)).current;
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion || !canPulse) {
      pulse.setValue(0);
      return;
    }
    const animation = Animated.loop(Animated.timing(pulse, {
      toValue: 1, duration: 2200, useNativeDriver, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [pulse, reduceMotion, canPulse]);

  useEffect(() => {
    if (presented || !hasFirstFrame || (!logoLoaded && !ready)) return;
    const frame = requestAnimationFrame(() => {
      // Only one layer fades. If the logo hasn't decoded, let the system fade directly to content.
      const nativeFade = !logoLoaded && !reduceMotion;
      SplashScreen.setOptions({ fade: nativeFade, duration: nativeFade ? DURATION.slow : 0 });
      SplashScreen.hideAsync().catch(console.warn);
      setPresented(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [presented, hasFirstFrame, logoLoaded, ready, reduceMotion]);

  useEffect(() => {
    if (!presented || !ready) {
      opacity.setValue(1);
      return;
    }
    if (reduceMotion || !logoLoaded) {
      onVisibilityChange(false);
      return;
    }
    const transition = Animated.timing(opacity, {
      toValue: 0, duration: Platform.OS === 'web' ? DURATION.fast : DURATION.slow, useNativeDriver, isInteraction: false,
    });
    transition.start(({ finished }) => {
      if (finished) onVisibilityChange(false);
    });
    return () => transition.stop();
  }, [presented, ready, reduceMotion, logoLoaded, opacity, onVisibilityChange]);

  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityLabel={t('schedule.loading', lang)}
      accessibilityViewIsModal
      style={[styles.screen, { backgroundColor, opacity }]}
    >
      <Animated.Image
        accessible={false}
        source={logo}
        defaultSource={Platform.OS === 'web' ? logo : undefined}
        resizeMode="contain"
        fadeDuration={0}
        onLoad={() => setLogoLoaded(true)}
        style={[styles.logo, { opacity: pulse.interpolate({
          inputRange: [0, 0.35, 0.5, 0.65, 1], outputRange: [1, 0.8, 0.76, 0.8, 1],
        }) }]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  logo: { width: splash.imageWidth, height: splash.imageWidth },
  screen: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
