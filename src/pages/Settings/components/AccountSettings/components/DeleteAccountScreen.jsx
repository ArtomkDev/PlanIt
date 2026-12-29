import { orbitEnabled } from '../../../../../config/storeEdition.cjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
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
  consumeWebAuthRedirect,
  getAccountDeletionProviders,
  isAccountDeletionVerificationValid,
  isAppleSignInAvailable,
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
import useAppTheme from '../../../../../hooks/useAppTheme';
import { getAccountFormStyles } from './accountFormStyles';
import { CONTROL_HEIGHT, TYPE } from '../../../../../config/uiTokens';
import { t } from '../../../../../utils/i18n';
import { useAccountAccess } from '../../../AccountAccessContext';
import { platformStore, manageWebSubscription, subscriptionManagementUrl } from '../../../../../services/accountAccessService';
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
    error?.code === 'ERR_REQUEST_CANCELED' ||
    error?.code === 'ERR_CANCELED'
  ) {
    return 'verification_cancelled';
  }
  if (error?.code === 'auth/user-mismatch') {
    return 'wrong_account';
  }
  if (
    error?.code === 'auth/operation-not-allowed' ||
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
  const { lang } = useScheduleData();
  const { account } = useAccountAccess();
  const deletionMessage = orbitEnabled ? 'settings.account_settings.delete_screen.alert_msg'
    : 'settings.account_settings.delete_screen.free_alert';
  const subscriptionUrl = subscriptionManagementUrl(account);
  const paddle = account?.subscriptionStore === 'paddle';
  const managedHere = !!subscriptionUrl || (paddle && platformStore === 'paddle');
  const dialog = useAppDialog();
  const { colors: themeColors, colorScheme } = useAppTheme();
  const styles = useMemo(() => getStyles(themeColors), [themeColors]);

  const [password, setPassword] = useState('');
  const [verification, setVerification] = useState(null);
  const [verifyingProvider, setVerifyingProvider] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [appleAvailable, setAppleAvailable] = useState(
    Platform.OS === 'web' || Platform.OS === 'ios',
  );
  const langRef = useRef(lang);
  langRef.current = lang;
  const mountedRef = useRef(false);
  const deleteInFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const user = auth.currentUser;
  const providers = useMemo(
    () => getAccountDeletionProviders(user),
    [user],
  );
  const hasAppleProvider = providers.includes('apple.com');
  const verificationProviders = hasAppleProvider && appleAvailable
    ? ['apple.com']
    : providers.filter((providerId) => providerId !== 'apple.com');
  const needsManualAppleRevocation = hasAppleProvider && !appleAvailable && verificationProviders.length > 0;
  const busy = Boolean(verifyingProvider) || deleting || openingPortal;

  const manageSubscription = async () => {
    if (!managedHere) return;
    setOpeningPortal(true);
    setErrorMsg('');
    try {
      if (paddle) await manageWebSubscription(user.uid);
      else await Linking.openURL(subscriptionUrl);
    } catch (error) {
      const message = error.message === 'portal_blocked' ? 'premium.portal_blocked'
        : paddle ? 'premium.portal_error' : 'premium.store_error';
      if (mountedRef.current) setErrorMsg(t(message, lang));
    } finally {
      if (mountedRef.current) setOpeningPortal(false);
    }
  };

  const setLocalizedError = useCallback((error) => {
    const lang = langRef.current;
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
  }, []);

  useEffect(() => {
    let active = true;
    if (Platform.OS === 'ios') {
      isAppleSignInAvailable().then((available) => {
        if (active) setAppleAvailable(available);
      });
    }
    if (Platform.OS === 'web') {
      consumeWebAuthRedirect('reauth', () => active).then((outcome) => {
        if (!active || !outcome) return;
        if (outcome.status === 'completed' && outcome.verification) {
          setVerification(outcome.verification);
          setErrorMsg('');
        } else if (outcome.status === 'error') {
          setLocalizedError(outcome.error);
        }
      });
    }
    return () => { active = false; };
  }, [setLocalizedError]);

  const handleVerify = async (providerId) => {
    if (busy || deleteInFlightRef.current) return;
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
    let redirecting = false;

    try {
      const nextVerification = await reauthenticateForAccountDeletion({
        providerId,
        password,
        lang,
        user: auth.currentUser,
      });
      if (!mountedRef.current) return;
      if (nextVerification?.redirecting) {
        redirecting = true;
        return;
      }
      setVerification(nextVerification);
      setPassword('');
    } catch (error) {
      if (mountedRef.current) setLocalizedError(error);
    } finally {
      if (mountedRef.current && !redirecting) setVerifyingProvider(null);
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
      if (mountedRef.current && appleRevocation.status === 'revoked') {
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
      if (!mountedRef.current) return;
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
      if (mountedRef.current) setDeleting(false);
    }
  };

  const handleDelete = async () => {
    if (busy || deleteInFlightRef.current) return;
    const currentUser = auth.currentUser;
    if (!isAccountDeletionVerificationValid(verification, currentUser)) {
      const error = new Error('Account deletion verification expired.');
      error.code = 'account-deletion/verification-expired';
      setVerification(null);
      setLocalizedError(error);
      return;
    }

    deleteInFlightRef.current = true;
    try {
      const confirmed = await dialog.confirm({
        title: t('settings.account_settings.delete_screen.alert_title', lang),
        message: needsManualAppleRevocation
          ? `${t(deletionMessage, lang)}\n\n${t('settings.account_settings.delete_screen.apple_manual_revoke', lang)}`
          : t(deletionMessage, lang),
        confirmLabel: t('settings.account_settings.delete_screen.confirm_btn', lang),
        destructive: true,
      });
      if (confirmed && mountedRef.current) await executeDeletion(verification);
    } finally {
      deleteInFlightRef.current = false;
    }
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
              <MorphingLoader size={24} color={themeColors.textColor} />
            </View>
          ) : (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={
                AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
              }
              buttonStyle={
                colorScheme === 'dark'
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
        disabled={busy}
        onPress={() => handleVerify(providerId)}
      />
    );
  };

  if (!user) return null;

  return (
    <SettingsScreenLayout contentContainerStyle={styles.contentContainer}>
      {(account?.hasExternalRenewal || paddle || ['app_store', 'play_store'].includes(account?.subscriptionStore)) && <View style={styles.warningBox}>
        <Text style={styles.warningText}>{t(paddle ? 'premium.web_delete_notice' : 'premium.delete_notice', lang)}</Text>
        {managedHere && <AppButton label={t(paddle ? 'premium.web_manage' : 'premium.manage', lang)}
          variant="secondary" themeColors={themeColors} disabled={busy} loading={openingPortal} onPress={manageSubscription} />}
      </View>}
      <View style={styles.warningBox}>
        <Text style={styles.warningTitle}>
          {t(
            "settings.sections.danger_zone",
            lang,
          )}
        </Text>
        <Text style={styles.warningText}>
          {t(
            orbitEnabled ? 'settings.account_settings.delete_screen.warning_desc' : 'settings.account_settings.delete_screen.free_warning',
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

      {verificationProviders.length === 0 ? (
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

const getStyles = (themeColors) => {
  const { contentContainer, inputLabel, input, errorText } = getAccountFormStyles(themeColors);
  return StyleSheet.create({
    contentContainer: { ...contentContainer, paddingBottom: 32 },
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
    inputLabel,
    input: { ...input, marginBottom: 12 },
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
      color: errorText.color,
      fontSize: errorText.fontSize,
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
};
