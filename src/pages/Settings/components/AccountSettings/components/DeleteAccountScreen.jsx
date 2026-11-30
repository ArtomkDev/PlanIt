import React, { useMemo, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import TextInput from '../../../../../components/ui/AppTextInput';
import { deleteUser, signOut } from 'firebase/auth';

import { auth } from '../../../../../config/firebase';
import {
  beginAccountDeletion,
  deleteAllUserData,
} from '../../../../../config/firestore';
import {
  getAccountDeletionProviders,
  isAccountDeletionVerificationValid,
  reauthenticateForAccountDeletion,
  revokeAppleAuthorizationForDeletion,
} from '../../../../../auth/authServices';
import { finishLocalAccountDeletion, prepareLocalAccountDeletion } from '../../../../../services/localAccountDataService';
import { setIgnoreDeviceRemoval } from '../../../../../utils/deviceService';
import { logCrashlyticsError } from '../../../../../utils/analytics/crashlytics';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../../context/AppDialogContext';
import AppButton from '../../../../../components/ui/AppButton';
import MorphingLoader from '../../../../../components/ui/MorphingLoader';
import themes from '../../../../../config/themes';
import { CONTROL_HEIGHT, TYPE } from '../../../../../config/uiTokens';
import { t } from '../../../../../utils/i18n';
import SettingsScreenLayout from '../../../../../layouts/SettingsScreenLayout';

const getDeletionErrorKey = (error) => {
  if (
    error?.code === 'auth/wrong-password' ||
    error?.code === 'auth/invalid-credential'
  ) {
    return 'wrong_password';
  }
  if (
    error?.code === 'auth/requires-recent-login' ||
    error?.code === 'account-deletion/verification-expired'
  ) {
    return 'verification_expired';
  }
  if (
    error?.code === 'auth/popup-closed-by-user' ||
    error?.code === 'auth/cancelled-popup-request' ||
    error?.code === 'ERR_REQUEST_CANCELED'
  ) {
    return 'verification_cancelled';
  }
  if (
    error?.code === 'account-deletion/provider-unavailable' ||
    error?.code === 'account-deletion/unsupported-provider'
  ) {
    return 'provider_unavailable';
  }
  if (error?.code === 'account-deletion/missing-provider-token') {
    return 'provider_token_missing';
  }
  if (error?.code === 'account-deletion/partial-failure') {
    return 'server_delete_failed';
  }
  if (error?.code?.startsWith('account-deletion/apple-revocation')) {
    return 'apple_revoke_failed';
  }
  return 'generic_error';
};

export default function DeleteAccountScreen() {
  const { global, lang } = useScheduleData();
  const dialog = useAppDialog();
  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const styles = getStyles(themeColors);

  const [password, setPassword] = useState('');
  const [verification, setVerification] = useState(null);
  const [verifyingProvider, setVerifyingProvider] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const user = auth.currentUser;
  const providers = useMemo(
    () => getAccountDeletionProviders(user),
    [user],
  );
  const verificationProviders = useMemo(
    () => (
      providers.includes('apple.com') ? ['apple.com'] : providers
    ),
    [providers],
  );
  const hasAvailableProvider = verificationProviders.some(
    (providerId) =>
      providerId !== 'apple.com' ||
      Platform.OS === 'web' ||
      Platform.OS === 'ios',
  );
  const busy = Boolean(verifyingProvider) || deleting;

  const setLocalizedError = (error) => {
    if (error?.code === 'auth/too-many-requests') {
      setErrorMsg(t('auth.errors.too_many_requests', lang));
      return;
    }
    if (error?.code === 'auth/network-request-failed') {
      setErrorMsg(t('auth.errors.network_failed', lang));
      return;
    }
    const key = getDeletionErrorKey(error);
    setErrorMsg(
      t(`settings.account_settings.delete_screen.${key}`, lang),
    );
  };

  const handleVerify = async (providerId) => {
    if (providerId === 'password' && !password.trim()) {
      setErrorMsg(
        t(
          'settings.account_settings.delete_screen.enter_password_req',
          lang,
        ),
      );
      return;
    }

    setVerifyingProvider(providerId);
    setVerification(null);
    setErrorMsg('');

    try {
      const nextVerification = await reauthenticateForAccountDeletion({
        providerId,
        password,
        user: auth.currentUser,
      });
      setVerification(nextVerification);
      setPassword('');
    } catch (error) {
      setLocalizedError(error);
    } finally {
      setVerifyingProvider(null);
    }
  };

  const executeDeletion = async (confirmedVerification) => {
    const currentUser = auth.currentUser;
    if (
      !currentUser ||
      !isAccountDeletionVerificationValid(
        confirmedVerification,
        currentUser,
      )
    ) {
      const error = new Error('Account deletion verification expired.');
      error.code = 'account-deletion/verification-expired';
      setVerification(null);
      setLocalizedError(error);
      return;
    }

    setDeleting(true);
    setErrorMsg('');
    setIgnoreDeviceRemoval(true);
    const releaseDeletionLock = beginAccountDeletion();

    try {
      const appleRevocation =
        await revokeAppleAuthorizationForDeletion(
          confirmedVerification,
          currentUser,
        );
      if (appleRevocation.status === 'revoked') {
        setVerification({
          ...confirmedVerification,
          appleAuthorizationRevoked: true,
        });
      }

      const receiptId = await prepareLocalAccountDeletion(currentUser.uid);
      const serverManaged = await deleteAllUserData(currentUser.uid, receiptId);
      if (serverManaged === true) {
        try {
          await finishLocalAccountDeletion(currentUser.uid);
        } finally {
          if (auth.currentUser?.uid === currentUser.uid) await signOut(auth);
        }
      } else {
        await finishLocalAccountDeletion(currentUser.uid);
        await deleteUser(currentUser);
      }
    } catch (error) {
      logCrashlyticsError(error, 'deleteAccount_Orchestration');
      if (
        error?.code === 'auth/requires-recent-login' ||
        error?.code?.startsWith('account-deletion/apple-revocation')
      ) {
        setVerification(null);
      }
      setLocalizedError(error);
    } finally {
      releaseDeletionLock();
      setIgnoreDeviceRemoval(false);
      setDeleting(false);
    }
  };

  const handleDelete = async () => {
    const currentUser = auth.currentUser;
    if (!isAccountDeletionVerificationValid(verification, currentUser)) {
      const error = new Error('Account deletion verification expired.');
      error.code = 'account-deletion/verification-expired';
      setVerification(null);
      setLocalizedError(error);
      return;
    }

    const confirmed = await dialog.confirm({
      title: t('settings.account_settings.delete_screen.alert_title', lang),
      message: t('settings.account_settings.delete_screen.alert_msg', lang),
      confirmLabel: t('settings.account_settings.delete_screen.confirm_btn', lang),
      destructive: true,
    });
    if (confirmed) executeDeletion(verification);
  };

  const renderProviderButton = (providerId) => {
    const loading = verifyingProvider === providerId;
    const label = providerId === 'password'
      ? t(
        'settings.account_settings.delete_screen.password_provider',
        lang,
      )
      : providerId === 'google.com'
        ? 'Google'
        : providerId === 'apple.com'
          ? 'Apple'
          : providerId;
    const isAppleUnavailable =
      providerId === 'apple.com' &&
      Platform.OS !== 'web' &&
      Platform.OS !== 'ios';

    if (providerId === 'apple.com' && Platform.OS === 'ios') {
      const AppleAuthentication = require('expo-apple-authentication');
      return (
        <View
          key={providerId}
          pointerEvents={busy ? 'none' : 'auto'}
          style={[styles.appleButtonWrapper, busy && styles.disabled]}
        >
          {loading ? (
            <View style={styles.appleLoadingOverlay}>
              <MorphingLoader size={24} />
            </View>
          ) : (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={
                AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
              }
              buttonStyle={
                mode === 'dark'
                  ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
                  : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
              }
              cornerRadius={12}
              style={styles.nativeAppleButton}
              onPress={() => handleVerify(providerId)}
            />
          )}
        </View>
      );
    }

    return (
      <AppButton
        key={providerId}
        variant="secondary"
        size="lg"
        fullWidth
        themeColors={themeColors}
        label={`${t('settings.account_settings.delete_screen.verify_with', lang)} ${label}`}
        loading={loading}
        disabled={busy || isAppleUnavailable}
        onPress={() => handleVerify(providerId)}
      />
    );
  };

  return (
    <SettingsScreenLayout contentContainerStyle={styles.contentContainer}>
      <View style={styles.warningBox}>
        <Text style={styles.warningTitle}>
          {t(
            "settings.sections.danger_zone",
            lang,
          )}
        </Text>
        <Text style={styles.warningText}>
          {t(
            'settings.account_settings.delete_screen.warning_desc',
            lang,
          )}
        </Text>
        <Text style={styles.scopeText}>
          {t(
            'settings.account_settings.delete_screen.deletion_scope',
            lang,
          )}
        </Text>
      </View>

      <Text style={styles.sectionTitle}>
        {t(
          'settings.account_settings.delete_screen.verify_identity',
          lang,
        )}
      </Text>
      <Text style={styles.sectionDescription}>
        {t(
          'settings.account_settings.delete_screen.verify_identity_desc',
          lang,
        )}
      </Text>

      {verificationProviders.includes('password') ? (
        <>
          <Text style={styles.inputLabel}>
            {t(
              'settings.account_settings.delete_screen.confirm_password',
              lang,
            )}
          </Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('settings.account_settings.delete_screen.confirm_password', lang)}
            placeholder={t('auth.fields.password', lang)}
            placeholderTextColor={themeColors.textColor2}
            secureTextEntry
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              setVerification(null);
              if (errorMsg) setErrorMsg('');
            }}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            textContentType="password"
            autoComplete="current-password"
            accessibilityState={{ disabled: busy }} aria-disabled={busy}
          />
        </>
      ) : null}

      <View style={styles.providerList}>
        {verificationProviders.map(renderProviderButton)}
      </View>

      {!hasAvailableProvider ? (
        <Text style={styles.errorText}>
          {t(
            'settings.account_settings.delete_screen.no_supported_provider',
            lang,
          )}
        </Text>
      ) : null}

      {verification ? (
        <View style={styles.verifiedBox}>
          <Text accessibilityRole="alert" style={styles.verifiedText}>
            {t(
              'settings.account_settings.delete_screen.identity_verified',
              lang,
            )}
          </Text>
        </View>
      ) : null}

      {errorMsg ? <Text accessibilityRole="alert" style={styles.errorText}>{errorMsg}</Text> : null}

      <AppButton
        variant="danger"
        size="lg"
        fullWidth
        themeColors={themeColors}
        label={t('settings.account_settings.delete_account', lang)}
        loading={deleting}
        disabled={!verification || busy}
        onPress={handleDelete}
        style={styles.deleteButton}
      />
    </SettingsScreenLayout>
  );
}

const getStyles = (themeColors) => StyleSheet.create({
  contentContainer: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 32,
  },
  warningBox: {
    backgroundColor: themeColors.dangerSoft,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: themeColors.dangerColor + '4D',
    marginBottom: 24,
  },
  warningTitle: {
    ...TYPE.title,
    color: themeColors.dangerColor,
    marginBottom: 8,
  },
  warningText: {
    fontSize: 14,
    color: themeColors.textColor,
    lineHeight: 20,
  },
  scopeText: {
    fontSize: 13,
    color: themeColors.textColor2,
    lineHeight: 19,
    marginTop: 10,
  },
  sectionTitle: {
    ...TYPE.subtitle,
    color: themeColors.textColor,
    marginBottom: 6,
  },
  sectionDescription: {
    fontSize: 14,
    color: themeColors.textColor2,
    lineHeight: 20,
    marginBottom: 18,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: themeColors.textColor2,
    marginBottom: 8,
    marginLeft: 4,
  },
  input: {
    backgroundColor: themeColors.backgroundColor2,
    borderWidth: 1,
    borderColor: themeColors.borderColor,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    color: themeColors.textColor,
    marginBottom: 12,
  },
  providerList: {
    gap: 10,
  },
  appleButtonWrapper: {
    height: CONTROL_HEIGHT.lg,
    borderRadius: 12,
    overflow: 'hidden',
  },
  nativeAppleButton: {
    width: '100%',
    height: CONTROL_HEIGHT.lg,
  },
  appleLoadingOverlay: {
    height: CONTROL_HEIGHT.lg,
    backgroundColor: themeColors.backgroundColor2,
    borderWidth: 1,
    borderColor: themeColors.borderColor,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifiedBox: {
    backgroundColor: 'rgba(52, 199, 89, 0.12)',
    borderColor: 'rgba(52, 199, 89, 0.35)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 16,
  },
  verifiedText: {
    color: '#2FA84F',
    fontSize: 14,
    fontWeight: '700',
  },
  errorText: {
    color: themeColors.dangerColor,
    fontSize: 14,
    marginTop: 14,
    marginHorizontal: 4,
    lineHeight: 20,
  },
  deleteButton: {
    marginTop: 20,
  },
  disabled: {
    opacity: 0.5,
  },
});
