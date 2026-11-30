import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import TextInput from '../../../../../components/ui/AppTextInput';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { reauthenticateWithCredential, EmailAuthProvider, updatePassword } from 'firebase/auth';

import { auth } from '../../../../../config/firebase';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../../context/AppDialogContext';
import AppButton from '../../../../../components/ui/AppButton';
import themes from '../../../../../config/themes';
import SettingsScreenLayout from '../../../../../layouts/SettingsScreenLayout';
import { t } from '../../../../../utils/i18n';
import {
  hasPasswordProvider,
  requestAddPasswordEmail,
  requestPasswordResetEmail,
} from '../../../../../auth/accountEmailService';
import PasswordStrengthBar from '../../../../../auth/components/PasswordStrengthBar';
import {
  getPasswordPolicyMessage,
  isPasswordAllowed,
} from '../../../../../auth/passwordPolicy';

export default function ChangePasswordScreen() {
  const { global, lang } = useScheduleData();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  useIsFocused();
  
  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const styles = getStyles(themeColors);

  const user = auth.currentUser;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verificationSent, setVerificationSent] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);

  const hasPassword = hasPasswordProvider(user);
  useEffect(() => {
    if (resetCooldown <= 0) return undefined;
    const timer = setTimeout(
      () => setResetCooldown((seconds) => Math.max(0, seconds - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [resetCooldown]);


  const handleEmailVerification = async () => {
    if (resetCooldown > 0 || loading) {
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      const email = await (hasPassword
        ? requestPasswordResetEmail({ user, lang })
        : requestAddPasswordEmail({ user, lang }));
      setVerificationSent(true);
      setResetCooldown(60);
      dialog.alert({
        title: t('settings.account_settings.change_password.email_sent_title', lang),
        message: t(hasPassword
            ? 'settings.account_settings.change_password.reset_email_sent_desc'
            : 'settings.account_settings.change_password.add_email_sent_desc', lang, { email: email }),
      });
    } catch (error) {
      if (
        error.code === 'auth/too-many-requests'
        || error.code === 'account-email/too-many-requests'
      ) {
        setResetCooldown(60);
        setErrorMsg(t('settings.account_settings.change_password.too_many_requests', lang));
      } else if (error.code === 'account-email/email-unavailable') {
        setErrorMsg(t('settings.account_settings.change_password.email_unavailable', lang));
      } else {
        setErrorMsg(t('settings.account_settings.change_password.email_failed', lang));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async () => {
    if (loading || !user) return;
    if (!currentPassword.trim() || !newPassword || !confirmPassword) {
      setErrorMsg(t('settings.account_settings.change_password.req_empty', lang));
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMsg(t('auth.password_reset.passwords_mismatch', lang));
      return;
    }

    if (!isPasswordAllowed(newPassword)) {
      setErrorMsg(getPasswordPolicyMessage(lang));
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);
      
      await updatePassword(user, newPassword);
      
      dialog.alert({
        title: t('common.success', lang),
        message: t('settings.account_settings.change_password.success_msg', lang),
      }).then(() => navigation.goBack());
    } catch (error) {
      if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
        setErrorMsg(t('settings.account_settings.change_password.wrong_password', lang));
      } else if (error.code === 'auth/weak-password') {
        setErrorMsg(getPasswordPolicyMessage(lang));
      } else if (error.code === 'auth/too-many-requests') {
        setErrorMsg(t('auth.errors.too_many_requests', lang));
      } else if (error.code === 'auth/network-request-failed') {
        setErrorMsg(t('auth.errors.network_failed', lang));
      } else {
        setErrorMsg(t('auth.errors.update_failed', lang));
      }
    } finally {
      setLoading(false);
    }
  };

  if (!user) return null;

  return (
    <SettingsScreenLayout
      title={t(
        hasPassword
          ? 'settings.account_settings.change_password.title'
          : 'settings.account_settings.change_password.add_password_title',
        lang,
      )}
      contentContainerStyle={styles.contentContainer}
    >
      {!hasPassword ? (
        <>
          <View style={styles.infoBox}>
            <Text style={styles.infoTitle}>
              {t('settings.account_settings.change_password.add_password_title', lang)}
            </Text>
            <Text style={styles.infoText}>
              {t('settings.account_settings.change_password.add_password_desc', lang, { email: user.email || '' })}
            </Text>
          </View>

          {verificationSent ? (
            <Text accessibilityRole="alert" style={styles.successText}>
              {t('settings.account_settings.change_password.check_email', lang)}
            </Text>
          ) : null}
          {errorMsg ? <Text accessibilityRole="alert" style={styles.errorText}>{errorMsg}</Text> : null}

          <AppButton size="lg" fullWidth themeColors={themeColors} loading={loading} disabled={resetCooldown > 0}
            label={resetCooldown > 0
              ? `${t("auth.verify.resend_btn", lang)} (${resetCooldown})`
              : verificationSent
                ? t("auth.verify.resend_btn", lang)
                : t('settings.account_settings.change_password.send_email_btn', lang)}
            accessibilityLabel={verificationSent ? t("auth.verify.resend_btn", lang) : t('settings.account_settings.change_password.send_email_btn', lang)}
            onPress={handleEmailVerification} style={styles.actionButton} />
        </>
      ) : (
        <>
          <View style={styles.infoBox}>
            <Text style={styles.infoTitle}>
              {t('settings.account_settings.change_password.title', lang)}
            </Text>
            <Text style={styles.infoText}>
              {t('settings.account_settings.change_password.desc', lang)}
            </Text>
          </View>

          <Text style={styles.inputLabel}>
            {t('settings.account_settings.change_password.current_password_label', lang)}
          </Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('settings.account_settings.change_password.current_password_label', lang)}
            placeholder={t('settings.account_settings.change_password.current_password_placeholder', lang)}
            placeholderTextColor={themeColors.textColor2}
            secureTextEntry
            value={currentPassword}
            onChangeText={(text) => {
              setCurrentPassword(text);
              if (errorMsg) setErrorMsg('');
            }}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="password"
            autoComplete="current-password"
          />

          <AppButton variant="ghost" themeColors={themeColors} disabled={loading || resetCooldown > 0}
            label={resetCooldown > 0
              ? `${t('settings.account_settings.change_password.forgot_password', lang)} (${resetCooldown})`
              : t('settings.account_settings.change_password.forgot_password', lang)}
            accessibilityLabel={t('settings.account_settings.change_password.forgot_password', lang)}
            onPress={handleEmailVerification} style={styles.forgotPasswordButton} />

          {verificationSent ? (
            <Text accessibilityRole="alert" style={styles.successText}>
              {t('settings.account_settings.change_password.check_email', lang)}
            </Text>
          ) : null}

          <Text style={styles.inputLabel}>
            {t("auth.password_reset.new_password_label", lang)}
          </Text>
          <View style={styles.passwordFieldGroup}>
            <TextInput
              style={[styles.input, styles.passwordInput]}
              accessibilityLabel={t("auth.password_reset.new_password_label", lang)}
              placeholder={t("auth.password_reset.new_password_placeholder", lang)}
              placeholderTextColor={themeColors.textColor2}
              secureTextEntry
              value={newPassword}
              onChangeText={(text) => {
                setNewPassword(text);
                if (errorMsg) setErrorMsg('');
              }}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
              autoComplete="new-password"
            />
            <PasswordStrengthBar
              password={newPassword}
              isDark={mode === 'dark'}
            />
          </View>

          <Text style={styles.inputLabel}>
            {t('auth.password_reset.confirm_password_label', lang)}
          </Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('auth.password_reset.confirm_password_label', lang)}
            placeholder={t('auth.password_reset.confirm_password_placeholder', lang)}
            placeholderTextColor={themeColors.textColor2}
            secureTextEntry
            value={confirmPassword}
            onChangeText={(text) => {
              setConfirmPassword(text);
              if (errorMsg) setErrorMsg('');
            }}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="newPassword"
            autoComplete="new-password"
          />

          {errorMsg ? <Text accessibilityRole="alert" style={styles.errorText}>{errorMsg}</Text> : null}

          <AppButton size="lg" fullWidth label={t('common.save', lang)} themeColors={themeColors}
            loading={loading} onPress={handleChangePassword} style={styles.actionButton} />
        </>
      )}
    </SettingsScreenLayout>
  );
}

const getStyles = (themeColors) => StyleSheet.create({
  contentContainer: { paddingHorizontal: 16, paddingTop: 20 },
  infoBox: { backgroundColor: themeColors.backgroundColor2, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: themeColors.borderColor, marginBottom: 24 },
  infoTitle: { fontSize: 18, fontWeight: 'bold', color: themeColors.textColor, marginBottom: 8 },
  infoText: { fontSize: 14, color: themeColors.textColor2, lineHeight: 20 },
  inputLabel: { fontSize: 14, fontWeight: '600', color: themeColors.textColor2, marginBottom: 8, marginLeft: 4 },
  input: { backgroundColor: themeColors.backgroundColor2, borderWidth: 1, borderColor: themeColors.borderColor, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16, color: themeColors.textColor, marginBottom: 16 },
  passwordFieldGroup: { marginBottom: 16 },
  passwordInput: { marginBottom: 0 },
  errorText: { color: themeColors.dangerColor, fontSize: 14, marginBottom: 16, marginLeft: 4 },
  successText: { color: '#34C759', fontSize: 14, marginBottom: 16, marginLeft: 4 },
  forgotPasswordButton: { alignSelf: 'flex-end', marginTop: -8, marginBottom: 8 },
  actionButton: { marginTop: 8 },
});
