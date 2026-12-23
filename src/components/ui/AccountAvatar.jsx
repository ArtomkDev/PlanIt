import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { User } from 'phosphor-react-native';
import useAccountProfile, { isAvatarPreview } from '../../hooks/useAccountProfile';
import useAppTheme from '../../hooks/useAppTheme';

// Only photos published by the accountAvatar function after moderation.
const AVATAR_URL = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[\w.-]+\/o\/avatars%2F([^/%?#]+)%2F[a-f0-9-]{36}\.jpg\?alt=media&token=[a-f0-9-]{36}$/;
export const isAvatarUrl = value => typeof value === 'string' && value.length <= 2048 && AVATAR_URL.test(value);
export const getAvatarOwner = value => (isAvatarUrl(value) ? AVATAR_URL.exec(value)[1] : null);
export const isDisplayAvatar = value => isAvatarUrl(value)
  || (typeof __DEV__ !== 'undefined' && __DEV__ && isAvatarPreview(value));

// The photo of an account, or its initial on the accent color while there is no photo or it fails to load.
// Callers name the account next to it, so the avatar itself stays hidden from screen readers.
export default function AccountAvatar({ name, photoURL, size = 40, themeColors, style }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const photo = isDisplayAvatar(photoURL) && photoURL !== failedUrl ? photoURL : null;
  const initial = typeof name === 'string' ? Array.from(name.trim())[0]?.toLocaleUpperCase() : null;
  const frame = { width: size, height: size, borderRadius: size / 2 };

  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" aria-hidden
      style={[styles.avatar, frame, !photo && { backgroundColor: themeColors.accentColor }, style]}>
      {photo ? (
        <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy={isAvatarUrl(photo) ? 'memory-disk' : 'none'}
          transition={120} accessibilityIgnoresInvertColors onError={() => setFailedUrl(photo)} />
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
