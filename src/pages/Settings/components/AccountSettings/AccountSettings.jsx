import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { EnvelopeSimple, LockKey, Trash, User } from 'phosphor-react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import Constants from 'expo-constants';

import { auth } from '../../../../config/firebase';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../context/AppDialogContext';
import useAppTheme from '../../../../hooks/useAppTheme';
import { t } from '../../../../utils/i18n';
import AppButton from '../../../../components/ui/AppButton';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
import { AppleIcon, GoogleIcon } from '../../../../components/ui/BrandIcons';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import {
  consumeWebAuthRedirect,
  getLinkedProviders,
  isAppleSignInAvailable,
  linkGoogleAccount,
  requestNativeGoogleIdToken,
  signInWithAppleNative,
  signInWithAppleWeb,
  signInWithGoogleWeb,
  unlinkProvider,
} from '../../../../auth/authServices';
import { getSocialAuthErrorKey, isCancelledSocialAuthError } from '../../../../auth/appleAuthUtils';

import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';

const isExpoGo = Constants.appOwnership === 'expo';

export default function AccountSettings() {
  const { user: contextUser, lang } = useScheduleData();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const { embedded } = useSettingsPresentation();

  const { colors: themeColors, colorScheme } = useAppTheme();
  const styles = getStyles(themeColors);

  const activeUser = isFocused ? auth.currentUser : contextUser;

  const [linkedProviders, setLinkedProviders] = useState([]);
  const [isProcessing, setIsProcessing] = useState(null);
  const [appleAvailable, setAppleAvailable] = useState(Platform.OS !== 'android');

  const isNativeDisabled = isExpoGo && Platform.OS !== 'web';
  const isSocialOnly = activeUser?.providerData?.every(p => p.providerId !== 'password');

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
    if (activeUser) {
      setLinkedProviders(getLinkedProviders());
    }
  }, [activeUser, isFocused]);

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
          setLinkedProviders(getLinkedProviders());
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
      setLinkedProviders(getLinkedProviders());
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
      setLinkedProviders(getLinkedProviders());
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
      setLinkedProviders(getLinkedProviders());
    } catch (error) {
      dialog.alert({ title: t('common.error', lang), message: t('auth.errors.provider_unlink_failed', lang) });
    } finally {
      setIsProcessing(null);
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

  const userName = activeUser?.displayName || t('schedule.lesson_editor.not_specified', lang);
  const userEmail = activeUser?.email || t('schedule.lesson_editor.not_specified', lang);

  const initial = userName !== t('schedule.lesson_editor.not_specified', lang)
    ? userName.charAt(0).toUpperCase()
    : '?';

  const isGoogleLinked = linkedProviders.includes('google.com');
  const isAppleLinked = linkedProviders.includes('apple.com');

  return (
    <SettingsScreenLayout contentContainerStyle={styles.contentContainer}>
      <View style={[styles.header, embedded && styles.profileCard]}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <Text style={styles.userName} numberOfLines={1} ellipsizeMode="tail">{userName}</Text>
        <Text style={styles.userEmail} numberOfLines={1} ellipsizeMode="tail">{userEmail}</Text>
      </View>

      <SettingsGroup
        title={t('settings.account_settings.info_section', lang)}
        themeColors={themeColors}
      >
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
    borderRadius: 18,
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
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
    shadowColor: themeColors.accentColor,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  avatarText: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#FFFFFF'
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
