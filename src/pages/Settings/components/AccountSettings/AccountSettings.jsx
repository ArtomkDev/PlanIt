import { orbitEnabled } from '../../../../config/storeEdition.cjs';
import React, { useState, useEffect } from 'react';
import { AppState, View, Text, StyleSheet, Platform, Pressable } from 'react-native';
import { Camera, EnvelopeSimple, LockKey, Sparkle, Trash, User } from 'phosphor-react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAnimatedRef } from 'react-native-reanimated';
import Constants from 'expo-constants';

import { useAccountAccess } from '../../AccountAccessContext';
import { getSettingsColumnStyle, getSettingsHeaderHeight } from '../../../../config/layoutMetrics';
import { TYPE } from '../../../../config/uiTokens';
import { auth } from '../../../../config/firebase';
import { useScheduleData, useScheduleSync } from '../../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { useAppDialog } from '../../../../context/AppDialogContext';
import useAppTheme from '../../../../hooks/useAppTheme';
import useAccountProfile, { refreshAccountProfile } from '../../../../hooks/useAccountProfile';
import { getLocale, t } from '../../../../utils/i18n';
import AppButton from '../../../../components/ui/AppButton';
import AccountAvatar from '../../../../components/ui/AccountAvatar';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
import { AppleIcon, GoogleIcon, OrbitIcon } from '../../../../components/ui/BrandIcons';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import {
  consumeWebAuthRedirect,
  isAppleSignInAvailable,
  linkGoogleAccount,
  requestNativeGoogleIdToken,
  signInWithAppleNative,
  signInWithAppleWeb,
  signInWithGoogleWeb,
  unlinkProvider,
} from '../../../../auth/authServices';
import { getSocialAuthErrorKey, isCancelledSocialAuthError } from '../../../../auth/appleAuthUtils';
import { removeAccountAvatar, requestAvatarPalette } from '../../../../services/accountAvatarService';

import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import PublicIdRow from './components/PublicIdRow';
import PremiumBadge from './components/PremiumBadge';
import ProfileBanner from './components/ProfileBanner';
import { bannerHeaderColor, useAvatarColor } from './components/avatarColor';
import AccountAvatarSheet from './components/AccountAvatarSheet';

const isExpoGo = Constants.appOwnership === 'expo';

export default function AccountSettings() {
  const { user: contextUser, global, lang } = useScheduleData();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const { embedded } = useSettingsPresentation();

  const { colors: themeColors, colorScheme } = useAppTheme();
  const styles = getStyles(themeColors);

  const { isOnline } = useScheduleSync();
  const { adult, age, isPremium } = useAccountAccess();
  const [showAgeHistory, setShowAgeHistory] = useState(false);
  const clock = useTimeFormat();
  const ageEvent = event => t(event.confirmed ? 'recognition.age_confirmed' : 'recognition.age_revoked', lang, {
    time: clock.dateTime(event.at, getLocale(lang)),
  });
  const uid = contextUser?.uid;
  const activeUser = auth.currentUser?.uid === uid ? auth.currentUser : null;
  const profile = useAccountProfile();
  const current = uid && profile?.uid === uid ? profile : null;
  const photoURL = current?.previewURL || current?.photoURL;
  const hasPhoto = !!photoURL;
  const insets = useSafeAreaInsets();
  const headerHeight = embedded ? 0 : getSettingsHeaderHeight(insets.top);
  const palette = current?.previewURL ? null : current?.avatarColors;
  const avatarColor = useAvatarColor(photoURL, themeColors.accentColor, palette?.[0]);
  const headerColor = bannerHeaderColor(avatarColor);
  useEffect(() => {
    if (!current?.photoURL || current.avatarColors?.length || !isOnline || !isFocused) return;
    // A local sample still works if the server cannot backfill this older photo yet.
    requestAvatarPalette().catch(() => {});
  }, [current?.photoURL, current?.avatarColors, isOnline, isFocused]);
  const scrollRef = useAnimatedRef();
  const linkedProviders = current?.providers ?? [];
  const [isProcessing, setIsProcessing] = useState(null);
  const [avatarEditorUid, setAvatarEditorUid] = useState(null);
  const [appleAvailable, setAppleAvailable] = useState(Platform.OS !== 'android');

  const isNativeDisabled = isExpoGo && Platform.OS !== 'web';
  const isSocialOnly = !linkedProviders.includes('password');

  const getLinkErrorMessage = (error) => {
    const key = getSocialAuthErrorKey(error);
    if (!key) return null;
    return t(key === 'common.action_failed' ? 'auth.errors.provider_link_failed' : key, lang);
  };

  const confirmProviderLink = (provider) => dialog.confirm({
    title: t('settings.account_settings.link_provider_title', lang, { provider }),
    message: t('settings.account_settings.link_provider_message', lang, { provider }),
    confirmLabel: t('settings.account_settings.link_btn', lang),
  });

  useEffect(() => {
    if (!isFocused || !activeUser) return;
    refreshAccountProfile();
    if (!isOnline) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || auth.currentUser !== activeUser || ['background', 'inactive'].includes(AppState.currentState)) return;
      pending = true;
      try {
        await activeUser.reload();
        if (active && auth.currentUser === activeUser) refreshAccountProfile();
      } catch {
        // Keep the last profile during a network failure. Firebase handles session changes.
      } finally {
        pending = false;
      }
    };
    refresh();
    const timer = setInterval(refresh, 30000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => {
      active = false;
      clearInterval(timer);
      listener.remove();
    };
  }, [activeUser, isFocused, isOnline]);

  useEffect(() => {
    let active = true;
    if (Platform.OS === 'ios') {
      isAppleSignInAvailable().then((available) => {
        if (active) setAppleAvailable(available);
      });
    }
    if (Platform.OS === 'web') {
      consumeWebAuthRedirect('link', () => active).then((outcome) => {
        if (!active || !outcome) return;
        if (outcome.status === 'completed') {
          refreshAccountProfile();
        } else if (outcome.status === 'error' && !isCancelledSocialAuthError(outcome.error)) {
          const message = getLinkErrorMessage(outcome.error);
          if (message) {
            dialog.alert({ title: t('common.error', lang), message });
          }
        }
      });
    }
    return () => { active = false; };
  }, [dialog, lang]);

  const handleLinkGoogle = async () => {
    if (isProcessing || !activeUser) return;
    if (isNativeDisabled) {
      dialog.alert({
        title: t('auth.errors.expo_go_title', lang),
        message: t('auth.errors.expo_go_google_msg', lang),
      });
      return;
    }

    setIsProcessing('google.com');
    let redirecting = false;
    try {
      if (activeUser.providerData.some(({ providerId }) => providerId === 'apple.com')) {
        const confirmed = await confirmProviderLink('Google');
        if (!confirmed || auth.currentUser?.uid !== activeUser.uid) return;
      }

      if (Platform.OS === 'web') {
        const result = await signInWithGoogleWeb({ lang, isLinking: true, user: activeUser });
        if (result.status === 'redirecting') {
          redirecting = true;
          return;
        }
      } else {
        const idToken = await requestNativeGoogleIdToken();
        if (!idToken) return;

        await linkGoogleAccount(idToken);
      }
      refreshAccountProfile();
    } catch (error) {
      if (!isCancelledSocialAuthError(error)) {
        const message = getLinkErrorMessage(error);
        if (message) {
          dialog.alert({ title: t('common.error', lang), message });
        }
      }
    } finally {
      if (!redirecting) setIsProcessing(null);
    }
  };

  const handleLinkApple = async () => {
    if (isProcessing || !activeUser) return;
    if (isNativeDisabled) {
      dialog.alert({
        title: t('auth.errors.expo_go_title', lang),
        message: t('auth.errors.expo_go_apple_msg', lang),
      });
      return;
    }

    setIsProcessing('apple.com');
    let redirecting = false;
    try {
      const confirmed = await confirmProviderLink('Apple');
      if (!confirmed || auth.currentUser?.uid !== activeUser.uid) return;

      if (Platform.OS === 'web') {
        const result = await signInWithAppleWeb({ lang, isLinking: true, user: activeUser });
        if (result.status === 'redirecting') {
          redirecting = true;
          return;
        }
      } else {
        await signInWithAppleNative({ isLinking: true, user: activeUser });
      }
      refreshAccountProfile();
    } catch (error) {
      if (!isCancelledSocialAuthError(error)) {
        const message = getLinkErrorMessage(error);
        if (message) {
          dialog.alert({ title: t('common.error', lang), message });
        }
      }
    } finally {
      if (!redirecting) setIsProcessing(null);
    }
  };

  const handleUnlink = async (providerId) => {
    if (isProcessing || !activeUser) return;
    if ((activeUser.providerData?.length || 0) <= 1) {
      dialog.alert({ title: t('common.error', lang), message: t('auth.errors.cannot_unlink_only_provider', lang) });
      return;
    }

    setIsProcessing(providerId);
    try {
      await unlinkProvider(providerId);
      refreshAccountProfile();
    } catch (error) {
      dialog.alert({ title: t('common.error', lang), message: t('auth.errors.provider_unlink_failed', lang) });
    } finally {
      setIsProcessing(null);
    }
  };

  const removeAvatar = async () => {
    if (isProcessing || !activeUser) return;
    const confirmed = await dialog.confirm({
      title: t('settings.account_settings.photo_remove_title', lang),
      confirmLabel: t('settings.account_settings.photo_remove', lang),
      destructive: true,
    });
    if (!confirmed || auth.currentUser !== activeUser) return;
    setIsProcessing('avatar');
    try {
      await removeAccountAvatar();
      refreshAccountProfile();
    } catch (error) {
      dialog.alert({ title: t('common.error', lang),
        message: t(error.message === 'too_many_requests' ? 'settings.account_settings.photo_limit' : 'settings.account_settings.photo_failed', lang) });
    } finally {
      setIsProcessing(null);
    }
  };

  const openAvatar = () => {
    if (current?.avatarBlocked) {
      dialog.alert({ title: t('settings.account_settings.photo', lang), message: t('settings.account_settings.photo_blocked', lang) });
    } else {
      setAvatarEditorUid(activeUser.uid);
    }
  };

  const renderProviderStatus = (isLinked, providerId, onLink) => {
    if (isProcessing === providerId) {
      return <View style={styles.providerAction}><MorphingLoader size={24} color={themeColors.textColor2} /></View>;
    }

    const busy = Boolean(isProcessing);
    const providerName = providerId === 'apple.com' ? 'Apple' : 'Google';
    if (isLinked) {
      return (
        <AppButton variant="dangerSoft" themeColors={themeColors} style={styles.providerAction} label={t('settings.account_settings.unlink_btn', lang)}
          accessibilityLabel={`${t('settings.account_settings.unlink_btn', lang)} ${providerName}`} disabled={busy} onPress={() => handleUnlink(providerId)} />
      );
    }

    return (
      <AppButton themeColors={themeColors} label={t('settings.account_settings.link_btn', lang)}
        accessibilityLabel={`${t('settings.account_settings.link_btn', lang)} ${providerName}`}
        disabled={busy} style={[styles.providerAction, isNativeDisabled && styles.unavailable]} onPress={onLink} />
    );
  };

  const userName = current?.name || t('schedule.lesson_editor.not_specified', lang);
  const userEmail = current?.email || t('schedule.lesson_editor.not_specified', lang);

  const isGoogleLinked = linkedProviders.includes('google.com');
  const isAppleLinked = linkedProviders.includes('apple.com');

  return (
    <SettingsScreenLayout scrollRef={scrollRef} contentContainerStyle={styles.contentContainer}
      coverHeader={{ backgroundColor: headerColor, title: (
        <Text accessibilityRole="header" style={styles.headerTitle} numberOfLines={1} adjustsFontSizeToFit>
          {t('settings.menu.account_settings.title', lang)}
        </Text>
      ) }}>
      <View style={[styles.profile, { paddingTop: headerHeight + 40 }]}>
        <ProfileBanner photoURL={global?.blur === false ? null : photoURL} color={avatarColor} palette={palette}
          headerHeight={headerHeight} themeColors={themeColors} scrollRef={scrollRef} />
        <Pressable accessibilityRole="button" disabled={!activeUser || !!isProcessing}
          accessibilityLabel={t(hasPhoto ? 'settings.account_settings.photo_change' : 'settings.account_settings.photo_add', lang)}
          accessibilityState={{ busy: isProcessing === 'avatar', disabled: !activeUser || !!isProcessing }}
          onPress={openAvatar} style={({ pressed }) => [styles.avatar, pressed && styles.avatarPressed]}>
          <AccountAvatar name={current?.name} photoURL={photoURL} size={88} themeColors={themeColors} />
          <View style={styles.avatarBadge}>
            {isProcessing === 'avatar'
              ? <MorphingLoader size={14} color={themeColors.textColor} />
              : <Camera size={16} color={themeColors.textColor} weight="bold" />}
          </View>
        </Pressable>
        {!!activeUser && avatarEditorUid === uid && <AccountAvatarSheet key={uid} uid={uid} fileLibrary={global?.fileLibrary}
          hasGooglePhoto={current?.hasGooglePhoto} hasPhoto={hasPhoto} previewing={!!current?.previewURL} colors={themeColors} lang={lang}
          onClose={() => setAvatarEditorUid(null)} onRemove={removeAvatar} />}
        <Text style={styles.userName} numberOfLines={1} ellipsizeMode="tail">{current?.name || userEmail}</Text>
        {!!current?.name && !!current.email && (
          <Text style={styles.userEmail} numberOfLines={1} ellipsizeMode="middle">{current.email}</Text>
        )}
        {orbitEnabled && activeUser?.uid && <PremiumBadge lang={lang} themeColors={themeColors} color={avatarColor} scrollRef={scrollRef} />}
      </View>

      <View style={styles.details}>
        <SettingsGroup
          title={t('settings.account_settings.info_section', lang)}
          themeColors={themeColors}
        >
          {orbitEnabled && <SettingsRow icon={OrbitIcon} iconColor={themeColors.accentTextColor} label={t('premium.title', lang)} themeColors={themeColors}
            value={isPremium ? t('premium.active', lang) : undefined} onPress={() => navigation.navigate('Premium')} />}
          <SettingsRow
            icon={User}
            label={t('settings.account_settings.name', lang)}
            value={userName}
            themeColors={themeColors}
            onPress={() => navigation.navigate('ChangeName')}
          />
          <SettingsRow
            icon={EnvelopeSimple}
            label={t("auth.fields.email", lang)}
            value={userEmail}
            valuePosition={embedded ? 'trailing' : 'below'}
            themeColors={themeColors}
            onPress={() => {
              if (isSocialOnly) {
                dialog.alert({
                  title: t('settings.account_settings.change_email_screen.social_login_title', lang),
                  message: t('settings.account_settings.change_email_screen.social_login_desc', lang),
                });
              } else {
                navigation.navigate('ChangeEmail');
              }
            }}
          />
          {activeUser?.uid && (
            <PublicIdRow key={activeUser.uid} lang={lang} themeColors={themeColors} />
          )}
        </SettingsGroup>

        <SettingsGroup
          title={t('settings.account_settings.linked_accounts_section', lang)}
          themeColors={themeColors}
        >
          <SettingsRow
            icon={GoogleIcon}
            iconBgColor="transparent"
            label="Google"
            showCaret={false}
            themeColors={themeColors}
            rightContent={renderProviderStatus(isGoogleLinked, 'google.com', handleLinkGoogle)}
          />
          {(Platform.OS !== 'android' && (appleAvailable || isAppleLinked)) && (
            <SettingsRow
              icon={AppleIcon}
              iconColor={colorScheme === 'dark' ? '#fff' : '#000'}
              iconBgColor="transparent"
              label="Apple"
              showCaret={false}
              themeColors={themeColors}
              rightContent={renderProviderStatus(isAppleLinked, 'apple.com', handleLinkApple)}
            />
          )}
        </SettingsGroup>

        <SettingsGroup
          title={t('settings.account_settings.security_section', lang)}
          themeColors={themeColors}
        >
          {age.retry && <SettingsRow icon={Sparkle} themeColors={themeColors} label={t('recognition.age_history', lang)}
            desc={t('recognition.age_read_error', lang)} value={t('common.retry', lang)} onPress={age.retry} />}
          {!!age.history.length && <SettingsRow icon={Sparkle} themeColors={themeColors}
            label={t('recognition.age_history', lang)} value={ageEvent(age.history[0])} valuePosition="below"
            accessibilityState={{ expanded: showAgeHistory }} onPress={() => setShowAgeHistory(open => !open)} />}
          {showAgeHistory && age.history.slice(1).map((event, index) => <SettingsRow key={age.history.length - index}
            themeColors={themeColors} label={ageEvent(event)} />)}
          {showAgeHistory && adult && <SettingsRow themeColors={themeColors} disabled={age.pending}
            label={t('recognition.revoke_age', lang)} showCaret={false} onPress={() => age.setConfirmed(false)}
            desc={t(age.error ? 'recognition.age_error' : 'recognition.keep_history', lang)} />}
          <SettingsRow
            icon={LockKey}
            label={t("auth.fields.password", lang)}
            value={isSocialOnly
              ? t('settings.account_settings.password_not_set', lang)
              : '••••••••'}
            themeColors={themeColors}
            onPress={() => navigation.navigate('ChangePassword')}
          />
        </SettingsGroup>

        <SettingsGroup
          title={t('settings.account_settings.management_section', lang)}
          themeColors={themeColors}
        >
          <SettingsRow
            icon={Trash}
            label={t('settings.account_settings.delete_account', lang)}
            danger={true}
            showCaret={false}
            themeColors={themeColors}
            onPress={() => navigation.navigate('DeleteAccount')}
          />
        </SettingsGroup>
      </View>
    </SettingsScreenLayout>
  );
}

const getStyles = (themeColors) => StyleSheet.create({
  contentContainer: { maxWidth: '100%' },
  details: { ...getSettingsColumnStyle(), paddingHorizontal: 16 },
  headerTitle: { ...TYPE.title, color: '#FFFFFF', textAlign: 'center' },
  profile: {
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  avatar: {
    padding: 4,
    borderRadius: 48,
    backgroundColor: themeColors.backgroundColor2,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
    elevation: 5,
  },
  avatarPressed: { transform: [{ scale: 0.97 }] },
  avatarBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: themeColors.backgroundColor2,
    backgroundColor: themeColors.backgroundColor3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userName: {
    fontSize: 22,
    fontWeight: '700',
    color: themeColors.textColor,
    textAlign: 'center',
    width: '100%'
  },
  userEmail: {
    marginTop: 4,
    fontSize: 14,
    color: themeColors.textColor2,
    textAlign: 'center',
    width: '100%'
  },
  // Both actions share one width, so the buttons of the rows line up.
  providerAction: { width: 120, alignItems: 'center', justifyContent: 'center' },
  unavailable: {
    opacity: 0.5
  },
});
