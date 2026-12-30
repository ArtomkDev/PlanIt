import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { User } from 'phosphor-react-native';
import useAccountProfile, { isAvatarPreview } from '../../hooks/useAccountProfile';
import { avatarOwner } from '../../../shared/avatarContract.cjs';
import { storageBucketName } from '../../config/firebase';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import useAppTheme from '../../hooks/useAppTheme';

// Only photos published by the accountAvatar function after moderation.
export const getAvatarOwner = value => avatarOwner(value, storageBucketName)?.uid ?? null;
export const isAvatarUrl = value => !!getAvatarOwner(value);
export const isDisplayAvatar = value => isAvatarUrl(value)
  || (typeof __DEV__ !== 'undefined' && __DEV__ && isAvatarPreview(value));

// Expo Image's autoplay flag is native-only. Canvas keeps the first frame still on the web.
function GifAvatar({ uri, onError }) {
  const reduced = useReducedMotionPreference();
  const canvas = useRef(null);
  useEffect(() => {
    if (!canvas.current) return;
    const image = new window.Image();
    image.onload = () => {
      const node = canvas.current;
      if (node) node.getContext('2d')?.drawImage(image, 0, 0, node.width, node.height);
    };
    image.onerror = onError;
    image.src = uri;
    return () => { image.onload = image.onerror = null; };
  }, [uri, reduced, onError]);
  if (Platform.OS === 'web' && reduced) return <canvas ref={canvas} width={256} height={256}
    style={{ width: '100%', height: '100%' }} />;
  return <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="none"
    autoplay={!reduced} accessibilityIgnoresInvertColors onError={onError} />;
}

// The photo of an account, or its initial on the accent color while there is no photo or it fails to load.
// Callers name the account next to it, so the avatar itself stays hidden from screen readers.
export default function AccountAvatar({ name, photoURL, size = 40, themeColors, style }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const photo = isDisplayAvatar(photoURL) && photoURL !== failedUrl ? photoURL : null;
  const fail = useCallback(() => setFailedUrl(photoURL), [photoURL]);
  const initial = typeof name === 'string' ? Array.from(name.trim())[0]?.toLocaleUpperCase() : null;
  const frame = { width: size, height: size, borderRadius: size / 2 };

  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" aria-hidden
      style={[styles.avatar, frame, !photo && { backgroundColor: themeColors.accentColor }, style]}>
      {photo?.includes('.gif?') ? (
        <GifAvatar key={photo} uri={photo} onError={fail} />
      ) : photo ? (
        <Image key={photo} source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="none"
          accessibilityIgnoresInvertColors onError={fail} />
      ) : initial ? (
        <Text allowFontScaling={false} style={[styles.initial, { fontSize: size * 0.42, color: themeColors.textOnAccent }]}>{initial}</Text>
      ) : (
        <User size={size * 0.55} color={themeColors.textOnAccent} weight="bold" />
      )}
    </View>
  );
}

// The signed-in account in place of a line icon: a little larger, centered over the same slot so labels stay aligned.
export function CurrentAccountIcon({ size }) {
  const profile = useAccountProfile();
  const { colors } = useAppTheme();
  return <AccountAvatar name={profile?.name} photoURL={profile?.previewURL || profile?.photoURL}
    size={size + 4} themeColors={colors} style={styles.icon} />;
}

const styles = StyleSheet.create({
  icon: {
    margin: -2,
  },
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initial: {
    fontWeight: '700',
    includeFontPadding: false,
  },
});
