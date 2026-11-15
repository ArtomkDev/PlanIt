import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { EnvelopeSimple, LockKey, Trash, User } from 'phosphor-react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { GoogleAuthProvider, OAuthProvider, linkWithPopup } from 'firebase/auth';
import Constants from 'expo-constants';

import { auth } from '../../../../config/firebase';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../context/AppDialogContext';
import themes from '../../../../config/themes';
import { t } from '../../../../utils/i18n';
import AppButton from '../../../../components/ui/AppButton';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
import { AppleIcon, GoogleIcon } from '../../../../components/ui/BrandIcons';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import { getLinkedProviders, unlinkProvider, linkGoogleAccount, linkAppleAccount } from '../../../../auth/authServices';

import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';

const isExpoGo = Constants.appOwnership === 'expo';


if (Platform.OS !== 'web' && !isExpoGo) {
  const { GoogleSignin } = require('@react-native-google-signin/google-signin');
  GoogleSignin.configure({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    offlineAccess: true,
  });
}

export default function AccountSettings() {
  const { global, user: contextUser, lang } = useScheduleData();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const { embedded } = useSettingsPresentation();

  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const styles = getStyles(themeColors);

  const activeUser = isFocused ? auth.currentUser : contextUser;

  const [linkedProviders, setLinkedProviders] = useState([]);
  const [isProcessing, setIsProcessing] = useState(null);

  const isNativeDisabled = isExpoGo && Platform.OS !== 'web';
  const isSocialOnly = activeUser?.providerData?.every(p => p.providerId !== 'password');

  useEffect(() => {
    if (activeUser) {
      setLinkedProviders(getLinkedProviders());
    }
  }, [activeUser, isFocused]);

  const handleLinkGoogle = async () => {
    if (isNativeDisabled) {
      dialog.alert({
        title: t('auth.errors.expo_go_title', lang),
        message: t('auth.errors.expo_go_google_msg', lang),
      });
      return;
    }

    setIsProcessing('google.com');
    try {
      if (Platform.OS === 'web') {
        const provider = new GoogleAuthProvider();
        await linkWithPopup(activeUser, provider);
      } else {
        const { GoogleSignin } = require('@react-native-google-signin/google-signin');

        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
        const response = await GoogleSignin.signIn();

        const idToken = response?.data?.idToken || response?.idToken;

        if (!idToken) {
          throw new Error("No ID token returned");
        }

        await linkGoogleAccount(idToken);
      }
      setLinkedProviders(getLinkedProviders());
    } catch (error) {
      if (error.code !== 'ERR_REQUEST_CANCELED' && error.message !== 'Sign in action cancelled') {
        dialog.alert({ title: t('common.error', lang), message: t(error.code === 'auth/credential-already-in-use'
          ? 'auth.errors.provider_already_linked'
          : 'auth.errors.provider_link_failed', lang) });
      }
    } finally {
      setIsProcessing(null);
    }
  };

  const handleLinkApple = async () => {
    if (isNativeDisabled) {
      dialog.alert({
        title: t('auth.errors.expo_go_title', lang),
        message: t('auth.errors.expo_go_apple_msg', lang),
      });
      return;
    }

    setIsProcessing('apple.com');
    try {
      if (Platform.OS === 'web') {
        const provider = new OAuthProvider('apple.com');
        await linkWithPopup(activeUser, provider);
      } else {
        const AppleAuthentication = require('expo-apple-authentication');
        const credential = await AppleAuthentication.signInAsync({
          requestedScopes: [
            AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
            AppleAuthentication.AppleAuthenticationScope.EMAIL,
          ],
        });
        await linkAppleAccount(credential.identityToken);
      }
      setLinkedProviders(getLinkedProviders());
    } catch (error) {
      if (error.code !== 'ERR_REQUEST_CANCELED') {
        dialog.alert({ title: t('common.error', lang), message: t(error.code === 'auth/credential-already-in-use'
          ? 'auth.errors.provider_already_linked'
          : 'auth.errors.provider_link_failed', lang) });
      }
    } finally {
      setIsProcessing(null);
    }
  };

  const handleUnlink = async (providerId) => {
    if (activeUser.providerData.length <= 1) {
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

    const providerName = providerId === 'apple.com' ? 'Apple' : 'Google';
    if (isLinked) {
      return (
        <AppButton variant="dangerSoft" themeColors={themeColors} style={styles.providerAction} label={t('settings.account_settings.unlink_btn', lang)}
          accessibilityLabel={`${t('settings.account_settings.unlink_btn', lang)} ${providerName}`} onPress={() => handleUnlink(providerId)} />
      );
    }

    return (
      <AppButton themeColors={themeColors} label={t('settings.account_settings.link_btn', lang)}
        accessibilityLabel={`${t('settings.account_settings.link_btn', lang)} ${providerName}`}
        style={[styles.providerAction, isNativeDisabled && styles.unavailable]} onPress={onLink} />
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
        {Platform.OS !== 'android' && (
          <SettingsRow
            icon={AppleIcon}
            iconColor={themeColors.textColor}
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
