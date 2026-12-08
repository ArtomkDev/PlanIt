import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import Constants from 'expo-constants';
import { AppleIcon, GoogleIcon } from '../../components/ui/BrandIcons';
import useAppTheme from '../../hooks/useAppTheme';
import { useAppDialog } from '../../context/AppDialogContext';
import { useScheduleData } from '../../context/ScheduleProvider';
import MorphingLoader from '../../components/ui/MorphingLoader';
import { CONTROL_HEIGHT, RADIUS } from '../../config/uiTokens';
import { t } from '../../utils/i18n';
import { setManualLogin } from '../../utils/authFlags';
import { triggerHaptic } from '../../utils/haptics';

import { auth } from '../../config/firebase';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import {
  consumeWebAuthRedirect,
  isAppleSignInAvailable,
  linkGoogleAccount,
  signInWithAppleNative,
  signInWithAppleWeb,
  signInWithGoogleWeb,
} from '../authServices';
import { isCancelledSocialAuthError } from '../appleAuthUtils';

const isExpoGo = Constants.appOwnership === 'expo';
const AppleAuthentication = Platform.OS === 'ios'
  ? require('expo-apple-authentication')
  : null;

if (Platform.OS !== 'web' && !isExpoGo) {
  const { GoogleSignin } = require('@react-native-google-signin/google-signin');
  GoogleSignin.configure({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    offlineAccess: true,
  });
}

const SocialAuthButtons = ({ onAuthSuccess, onAuthError, onBeforeAuth, disabled = false, isLinking = false }) => {
  const { colors, colorScheme } = useAppTheme();
  const isDark = colorScheme === 'dark';
  const { lang } = useScheduleData();
  const dialog = useAppDialog();
  const [loadingProvider, setLoadingProvider] = useState(null);
  const [appleAvailable, setAppleAvailable] = useState(
    Platform.OS === 'web' || (Platform.OS === 'ios' && Boolean(AppleAuthentication)),
  );
  const busyRef = useRef(false);
  const authCallbacksRef = useRef({ onAuthError, onAuthSuccess });
  authCallbacksRef.current = { onAuthError, onAuthSuccess };
  const providerPrefix = isLinking ? t('auth.settings.link_with', lang) : t('auth.common.continue_with', lang);
  const googleAccessibilityLabel = `${providerPrefix} Google`;
  const appleAccessibilityLabel = `${providerPrefix} Apple`;

  useEffect(() => {
    let active = true;
    if (Platform.OS === 'ios') {
      isAppleSignInAvailable().then((available) => {
        if (active) setAppleAvailable(available);
      });
    }
    if (Platform.OS === 'web') {
      consumeWebAuthRedirect(isLinking ? 'link' : 'sign-in', () => active).then((outcome) => {
        if (!active || !outcome) return;
        if (outcome.status === 'error') {
          if (!isCancelledSocialAuthError(outcome.error)) {
            triggerHaptic("error");
            authCallbacksRef.current.onAuthError?.(outcome.error);
          }
        } else if (outcome.status === 'completed') {
          triggerHaptic("success");
          authCallbacksRef.current.onAuthSuccess?.();
        }
      });
    }
    return () => { active = false; };
  }, [isLinking]);

  const handleGoogleAuth = async () => {
    if (disabled || busyRef.current) return;
    if (isExpoGo && Platform.OS !== 'web') {
      triggerHaptic("warning");
      dialog.alert({
        title: t('auth.errors.expo_go_title', lang),
        message: t('auth.errors.expo_go_google_msg', lang),
      });
      return;
    }

    triggerHaptic("open");
    busyRef.current = true;
    setLoadingProvider('google');
    const shouldTrackLogin = !isLinking;
    let redirecting = false;
    try {
      if (await onBeforeAuth?.() === false) return;
      if (shouldTrackLogin) setManualLogin(true);

      if (Platform.OS === 'web') {
        const result = await signInWithGoogleWeb({
          lang,
          isLinking,
          user: auth.currentUser,
        });
        if (result.status === 'redirecting') {
          redirecting = true;
          return;
        }
      } else {
        const { GoogleSignin } = require('@react-native-google-signin/google-signin');

        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
        const response = await GoogleSignin.signIn();

        const idToken = response?.data?.idToken || response?.idToken;

        if (!idToken) {
          if (shouldTrackLogin) setManualLogin(false);
          setLoadingProvider(null);
          return;
        }

        if (isLinking) {
          await linkGoogleAccount(idToken);
        } else {
          const credential = GoogleAuthProvider.credential(idToken);
          await signInWithCredential(auth, credential);
        }
      }
      triggerHaptic("success");
      onAuthSuccess?.();
    } catch (error) {
      if (shouldTrackLogin) setManualLogin(false);
      if (!isCancelledSocialAuthError(error)) {
        triggerHaptic("error");
        onAuthError?.(error);
      }
    } finally {
      if (!redirecting) {
        busyRef.current = false;
        setLoadingProvider(null);
      }
    }
  };

  const handleAppleAuth = async () => {
    if (disabled || busyRef.current) return;
    if (isExpoGo && Platform.OS !== 'web') {
      triggerHaptic("warning");
      dialog.alert({
        title: t('auth.errors.expo_go_title', lang),
        message: t('auth.errors.expo_go_apple_msg', lang),
      });
      return;
    }

    triggerHaptic("open");
    busyRef.current = true;
    setLoadingProvider('apple');
    const shouldTrackLogin = !isLinking;
    let redirecting = false;
    try {
      if (await onBeforeAuth?.() === false) return;
      if (shouldTrackLogin) setManualLogin(true);

      if (Platform.OS === 'web') {
        const result = await signInWithAppleWeb({
          lang,
          isLinking,
          user: auth.currentUser,
        });
        if (result.status === 'redirecting') {
          redirecting = true;
          return;
        }
      } else {
        await signInWithAppleNative({ isLinking });
      }
      triggerHaptic("success");
      onAuthSuccess?.();
    } catch (error) {
      if (shouldTrackLogin) setManualLogin(false);
      if (!isCancelledSocialAuthError(error)) {
        triggerHaptic("error");
        onAuthError?.(error);
      }
    } finally {
      if (!redirecting) {
        busyRef.current = false;
        setLoadingProvider(null);
      }
    }
  };

  const isNativeDisabled = isExpoGo && Platform.OS !== 'web';

  return (
    <View style={styles.container}>
      <View style={styles.dividerContainer}>
        <View style={[styles.divider, { backgroundColor: colors.borderColor }]} />
        <Text style={[styles.dividerText, { color: colors.textColor2 }]}>
          {isLinking ? t('auth.settings.link_with', lang) : t('auth.common.continue_with', lang)}
        </Text>
        <View style={[styles.divider, { backgroundColor: colors.borderColor }]} />
      </View>

      <View style={styles.buttonsRow}>
        <TouchableOpacity
          style={[
            styles.socialButton,
            { backgroundColor: isDark ? '#131314' : '#fff', borderColor: colors.borderColor },
            isNativeDisabled && { opacity: 0.5 }
          ]}
          onPress={handleGoogleAuth}
          disabled={disabled || !!loadingProvider}
          accessibilityRole="button"
          accessibilityLabel={googleAccessibilityLabel}
          accessibilityState={{ disabled: disabled || !!loadingProvider, busy: loadingProvider === 'google' }} aria-disabled={disabled || !!loadingProvider} aria-busy={loadingProvider === 'google'}
          activeOpacity={isNativeDisabled ? 1 : 0.7}
        >
          {loadingProvider === 'google' ? (
            <>
              <MorphingLoader size={24} />
              <Text style={[styles.socialButtonText, { color: isDark ? '#e3e3e3' : '#1f1f1f' }]}>Google</Text>
            </>
          ) : (
            <>
              <GoogleIcon size={20} />
              <Text style={[styles.socialButtonText, { color: isDark ? '#e3e3e3' : '#1f1f1f' }]}>Google</Text>
            </>
          )}
        </TouchableOpacity>

        {Platform.OS === 'ios' && AppleAuthentication && appleAvailable ? (
          <View
            pointerEvents={disabled || loadingProvider || isNativeDisabled ? 'none' : 'auto'}
            style={[
              styles.nativeAppleButtonWrapper,
              isNativeDisabled && { opacity: 0.5 },
            ]}
          >
            {loadingProvider === 'apple' ? (
              <View
                accessibilityRole="button"
                accessibilityLabel={appleAccessibilityLabel}
                accessibilityState={{ disabled: true, busy: true }} aria-disabled={true} aria-busy={true}
                style={[
                styles.nativeAppleLoading,
                { backgroundColor: isDark ? '#fff' : '#000' },
              ]}>
                <MorphingLoader size={24} />
                <Text style={[styles.socialButtonText, { color: isDark ? '#000' : '#fff' }]}>Apple</Text>
              </View>
            ) : (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={
                  AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
                }
                buttonStyle={
                  isDark
                    ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
                    : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
                }
                cornerRadius={RADIUS.button}
                style={styles.nativeAppleButton}
                onPress={handleAppleAuth}
              />
            )}
          </View>
        ) : Platform.OS === 'web' && appleAvailable ? (
          <TouchableOpacity
            style={[
              styles.socialButton,
              { backgroundColor: isDark ? '#fff' : '#000', borderColor: isDark ? '#fff' : '#000' },
              isNativeDisabled && { opacity: 0.5 }
            ]}
            onPress={handleAppleAuth}
            disabled={disabled || !!loadingProvider}
            accessibilityRole="button"
            accessibilityLabel={appleAccessibilityLabel}
            accessibilityState={{ disabled: disabled || !!loadingProvider, busy: loadingProvider === 'apple' }} aria-disabled={disabled || !!loadingProvider} aria-busy={loadingProvider === 'apple'}
            activeOpacity={isNativeDisabled ? 1 : 0.7}
          >
            {loadingProvider === 'apple' ? (
              <>
                <MorphingLoader size={24} />
                <Text style={[styles.socialButtonText, { color: isDark ? '#000' : '#fff' }]}>Apple</Text>
              </>
            ) : (
              <>
                <AppleIcon size={20} color={isDark ? '#000' : '#fff'} />
                <Text style={[styles.socialButtonText, { color: isDark ? '#000' : '#fff' }]}>Apple</Text>
              </>
            )}
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { width: '100%', marginTop: 20 },
  dividerContainer: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 },
  divider: { flex: 1, height: 1 },
  dividerText: { marginHorizontal: 15, fontSize: 14, fontWeight: '500' },
  buttonsRow: { flexDirection: 'row', gap: 12 },
  socialButton: {
    flex: 1, height: CONTROL_HEIGHT.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    borderRadius: RADIUS.button, borderWidth: 1, gap: 10,
    ...Platform.select({
      web: { cursor: 'pointer', transition: 'opacity 160ms ease, transform 160ms ease' },
    })
  },
  socialButtonText: { fontSize: 16, fontWeight: '600' },
  nativeAppleButtonWrapper: {
    flex: 1,
    height: CONTROL_HEIGHT.lg,
    borderRadius: RADIUS.button,
    overflow: 'hidden',
  },
  nativeAppleButton: {
    width: '100%',
    height: CONTROL_HEIGHT.lg,
  },
  nativeAppleLoading: {
    width: '100%',
    height: CONTROL_HEIGHT.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.button,
  },
});

export default SocialAuthButtons;
