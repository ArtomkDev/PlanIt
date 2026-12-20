import React, { useRef, useState, useEffect } from 'react';
import { AppState, View, Text, StyleSheet, Platform, Pressable } from 'react-native';
import { Camera, EnvelopeSimple, ImageSquare, LockKey, Sparkle, Trash, User } from 'phosphor-react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import Constants from 'expo-constants';

import { useAccountAccess } from '../../AccountAccessContext';
import { auth } from '../../../../config/firebase';
import { useScheduleData, useScheduleSync } from '../../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { useAppDialog } from '../../../../context/AppDialogContext';
import useAppTheme from '../../../../hooks/useAppTheme';
import useAccountProfile, { refreshAccountProfile } from '../../../../hooks/useAccountProfile';
import { getLocale, t } from '../../../../utils/i18n';
import AppButton from '../../../../components/ui/AppButton';
import AccountAvatar from '../../../../components/ui/AccountAvatar';
import ContextMenu from '../../../../components/ui/ContextMenu';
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
import {
  applyGoogleAccountAvatar, pickAccountAvatar, removeAccountAvatar, uploadAccountAvatar,
} from '../../../../services/accountAvatarService';

import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import PublicIdRow from './components/PublicIdRow';
import PremiumBadge from './components/PremiumBadge';

const isExpoGo = Constants.appOwnership === 'expo';

export default function AccountSettings() {
  const { user: contextUser, lang } = useScheduleData();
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
  const hasPhoto = !!current?.photoURL;
  const linkedProviders = current?.providers ?? [];
  const [isProcessing, setIsProcessing] = useState(null);
  const [avatarMenuVisible, setAvatarMenuVisible] = useState(false);
  const avatarRef = useRef(null);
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

  const photoErrors = {
    rejected: 'photo_rejected',
    avatar_blocked: 'photo_blocked',
    too_many_requests: 'photo_limit',
    no_google_photo: 'photo_google_missing',
  };
  const showPhotoError = error => dialog.alert({
    title: t('common.error', lang),
    message: t('settings.account_settings.' + (photoErrors[error?.message] ?? 'photo_failed'), lang),
  });

  const runAvatarChange = async (change) => {
    if (auth.currentUser !== activeUser) return;
    setIsProcessing('avatar');
    try {
      await change();
      refreshAccountProfile();
    } catch (error) {
      showPhotoError(error);
    } finally {
      setIsProcessing(null);
    }
  };

  const changeAvatar = async () => {
    if (isProcessing || !activeUser) return;
    let image;
    try {
      image = await pickAccountAvatar();
    } catch (error) {
      showPhotoError(error);
      return;
    }
    if (image) await runAvatarChange(() => uploadAccountAvatar(image));
  };

  const applyGooglePhoto = async () => {
    if (isProcessing || !activeUser) return;
    const confirmed = await dialog.confirm({
      title: t('settings.account_settings.photo_google_title', lang),
      message: t('settings.account_settings.photo_google_message', lang),
      confirmLabel: t('settings.account_settings.photo_google_confirm', lang),
    });
    if (confirmed) await runAvatarChange(applyGoogleAccountAvatar);
  };

  const removeAvatar = async () => {
    if (isProcessing || !activeUser) return;
    const confirmed = await dialog.confirm({
      title: t('settings.account_settings.photo_remove_title', lang),
      confirmLabel: t('settings.account_settings.photo_remove', lang),
      destructive: true,
    });
    if (confirmed) await runAvatarChange(removeAccountAvatar);
  };

  const openAvatar = () => {
    if (current?.avatarBlocked) {
      dialog.alert({ title: t('settings.account_settings.photo', lang), message: t('settings.account_settings.photo_blocked', lang) });
    } else if (hasPhoto || current?.hasGooglePhoto) {
      setAvatarMenuVisible(true);
    } else {
      changeAvatar();
    }
  };

  const renderProviderStatus = (isLinked, providerId, onLink) => {
    if (isProcessing === providerId) {
      return <View style={styles.providerAction}><MorphingLoader size={24} /></View>;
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
    <SettingsScreenLayout contentContainerStyle={styles.contentContainer}>
      <View style={[styles.header, embedded && styles.profileCard]}>
        <Pressable ref={avatarRef} accessibilityRole="button" disabled={!activeUser || !!isProcessing}
          accessibilityLabel={t(hasPhoto ? 'settings.account_settings.photo_change' : 'settings.account_settings.photo_add', lang)}
          accessibilityState={{ busy: isProcessing === 'avatar', disabled: !activeUser || !!isProcessing }}
          onPress={openAvatar} style={styles.avatar}>
          <AccountAvatar name={current?.name} photoURL={current?.photoURL} size={80} themeColors={themeColors} />
          <View style={[styles.avatarBadge, embedded && styles.embeddedAvatarBadge]}>
            {isProcessing === 'avatar'
              ? <MorphingLoader size={18} />
              : <Camera size={16} color={themeColors.textColor} weight="bold" />}
          </View>
        </Pressable>
        <ContextMenu visible={avatarMenuVisible} anchorRef={avatarRef} themeColors={themeColors}
          accessibilityLabel={t('settings.account_settings.photo', lang)} onClose={() => setAvatarMenuVisible(false)}
          items={[
            { key: 'change', label: t(hasPhoto ? 'settings.account_settings.photo_change' : 'settings.account_settings.photo_add', lang),
              icon: ImageSquare, onPress: changeAvatar },
            current?.hasGooglePhoto && { key: 'google', label: t('settings.account_settings.photo_google', lang), icon: GoogleIcon, onPress: applyGooglePhoto },
            hasPhoto && { key: 'remove', label: t('settings.account_settings.photo_remove', lang), icon: Trash, destructive: true, onPress: removeAvatar },
          ].filter(Boolean)} />
        <Text style={styles.userName} numberOfLines={1} ellipsizeMode="tail">{userName}</Text>
        <Text style={styles.userEmail} numberOfLines={1} ellipsizeMode="tail">{userEmail}</Text>
        {activeUser?.uid && <PremiumBadge lang={lang} themeColors={themeColors} />}
      </View>

      <SettingsGroup
        title={t('settings.account_settings.info_section', lang)}
        themeColors={themeColors}
      >
        <SettingsRow icon={OrbitIcon} iconColor={themeColors.accentTextColor} label={t('premium.title', lang)} themeColors={themeColors}
          value={isPremium ? t('premium.active', lang) : undefined} onPress={() => navigation.navigate('Premium')} />
        <SettingsRow
          icon={User}
          label={t('settings.account_settings.name', lang)}
          value={userName}
          themeColors={themeColors}
          onPress={() => navigation.navigate('ChangeName')}
        />
        {isFocused && activeUser?.uid && (
          <PublicIdRow key={activeUser.uid} lang={lang} themeColors={themeColors} />
        )}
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
    </SettingsScreenLayout>
  );
}

const getStyles = (themeColors) => StyleSheet.create({
  contentContainer: {
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  header: {
    alignItems: 'center',
    marginBottom: 32,
    paddingHorizontal: 20
  },
  profileCard: {
    borderRadius: themeColors.radius ?? 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: themeColors.borderColor,
    backgroundColor: themeColors.backgroundColor2,
    paddingVertical: 24,
    marginBottom: 20,
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: themeColors.accentColor,
    marginBottom: 16,
    shadowColor: themeColors.accentColor,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: themeColors.backgroundColor,
    backgroundColor: themeColors.backgroundColor2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Inside the profile card the badge cuts out of the card's surface instead of the page.
  embeddedAvatarBadge: {
    borderColor: themeColors.backgroundColor2,
    backgroundColor: themeColors.backgroundColor,
  },
  userName: {
    fontSize: 22,
    fontWeight: '700',
    color: themeColors.textColor,
    marginBottom: 4,
    textAlign: 'center',
    width: '100%'
  },
  userEmail: {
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
