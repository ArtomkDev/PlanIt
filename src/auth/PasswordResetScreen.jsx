import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Text,
  View,
} from 'react-native';
import TextInput from '../components/ui/AppTextInput';
import { useNavigation, useRoute } from '@react-navigation/native';

import AppButton from '../components/ui/AppButton';
import useAppTheme from '../hooks/useAppTheme';
import { getAccountFormStyles } from '../pages/Settings/components/AccountSettings/components/accountFormStyles';
import { useScheduleData } from '../context/ScheduleProvider';
import SettingsScreenLayout from '../layouts/SettingsScreenLayout';
import { t } from '../utils/i18n';
import {
  completePasswordReset,
  PASSWORD_ACTION_ADD,
  verifyPasswordResetRequest,
} from './accountEmailService';
import PasswordStrengthBar from './components/PasswordStrengthBar';
import {
  getPasswordPolicyMessage,
  isPasswordAllowed,
} from './passwordPolicy';

export default function PasswordResetScreen({ fallbackRoute = 'Auth' }) {
  const navigation = useNavigation();
  const route = useRoute();
  const { lang: appLang } = useScheduleData();
  const { colors: themeColors, colorScheme } = useAppTheme();
  const styles = useMemo(() => getAccountFormStyles(themeColors), [themeColors]);

  const oobCode = route.params?.oobCode;
  const isAddingPassword = route.params?.purpose === PASSWORD_ACTION_ADD;
  const requestedLang = route.params?.lang;
  const lang = requestedLang === 'uk' || requestedLang === 'en'
    ? requestedLang
    : appLang;
  const langRef = useRef(lang);
  langRef.current = lang;
  const actionTranslationKey = (suffix) => (
    'auth.' + (isAddingPassword ? 'password_add' : 'password_reset') + '.' + suffix
  );
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [status, setStatus] = useState('verifying');
  const [errorMsg, setErrorMsg] = useState('');
  const [verifyAttempt, setVerifyAttempt] = useState(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (oobCode && typeof window !== 'undefined' && typeof document !== 'undefined') {
      const { pathname, search, hash } = window.location;
      if (/^\/password-reset\/?$/.test(pathname) && (search || hash)) {
        window.history.replaceState(window.history.state, '', pathname);
      }
    }

    const verifyRequest = async () => {
      if (!oobCode) {
        setStatus('invalid');
        setErrorMsg(t('auth.password_reset.invalid_link', langRef.current));
        return;
      }
      setStatus('verifying');
      setErrorMsg('');

      try {
        const email = await verifyPasswordResetRequest(oobCode);
        if (!active) return;
        setVerifiedEmail(email);
        setStatus('ready');
      } catch (error) {
        if (!active) return;
        const isInvalidCode = !error?.code
          || error.code === 'auth/expired-action-code'
          || error.code === 'auth/invalid-action-code'
          || error.code === 'auth/user-disabled'
          || error.code === 'auth/user-not-found';
        if (isInvalidCode) {
          setStatus('invalid');
          setErrorMsg(t('auth.password_reset.invalid_link', langRef.current));
        } else {
          setStatus('error');
          setErrorMsg(t(actionTranslationKey('failed'), langRef.current));
        }
      }
    };

    verifyRequest();
    return () => {
      active = false;
    };
  }, [isAddingPassword, oobCode, verifyAttempt]);

  const closeResetFlow = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }

    navigation.replace(fallbackRoute);
  };

  const handleSavePassword = async () => {
    if (status !== 'ready') return;
    if (!isPasswordAllowed(newPassword)) {
      setErrorMsg(getPasswordPolicyMessage(lang));
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg(t('auth.password_reset.passwords_mismatch', lang));
      return;
    }

    setStatus('saving');
    setErrorMsg('');

    try {
      await completePasswordReset(oobCode, newPassword);
      if (mountedRef.current) setStatus('complete');
    } catch (error) {
      if (!mountedRef.current) return;
      setStatus('ready');
      if (error.code === 'auth/weak-password') {
        setErrorMsg(getPasswordPolicyMessage(langRef.current));
      } else if (
        error.code === 'auth/expired-action-code'
        || error.code === 'auth/invalid-action-code'
      ) {
        setStatus('invalid');
        setErrorMsg(t('auth.password_reset.invalid_link', langRef.current));
      } else {
        setErrorMsg(t(actionTranslationKey('failed'), langRef.current));
      }
    }
  };

  const isBusy = status === 'verifying' || status === 'saving';

  return (
    <SettingsScreenLayout
      title={t(actionTranslationKey('title'), lang)}
      contentContainerStyle={styles.contentContainer}
    >
      <View style={styles.infoBox}>
        <Text style={styles.infoTitle}>
          {status === 'invalid'
            ? t('auth.password_reset.invalid_title', lang)
            : status === 'complete'
              ? t('common.success', lang)
            : t(actionTranslationKey('verified_title'), lang)}
        </Text>
        <Text style={styles.infoText}>
          {status === 'verifying'
            ? t('auth.password_reset.verifying', lang)
            : status === 'invalid'
              ? t(actionTranslationKey('invalid_desc'), lang)
              : status === 'complete'
                ? t(actionTranslationKey('success_msg'), lang)
              : t(actionTranslationKey('verified_desc'), lang, { email: verifiedEmail })}
        </Text>
      </View>

      {status === 'ready' || status === 'saving' ? (
        <>
          <Text style={styles.inputLabel}>
            {t('auth.password_reset.new_password_label', lang)}
          </Text>
          <View style={styles.passwordFieldGroup}>
            <TextInput
              style={[styles.input, styles.passwordInput]}
              accessibilityLabel={t('auth.password_reset.new_password_label', lang)}
              placeholder={t('auth.password_reset.new_password_placeholder', lang)}
              placeholderTextColor={themeColors.textColor2}
              secureTextEntry
              value={newPassword}
              onChangeText={(text) => {
                setNewPassword(text);
                if (errorMsg) setErrorMsg('');
              }}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
            />
            <PasswordStrengthBar
              password={newPassword}
              isDark={colorScheme === 'dark'}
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
            autoComplete="new-password"
            textContentType="newPassword"
          />
        </>
      ) : null}

      {errorMsg ? (
        <Text
          style={styles.errorText}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {errorMsg}
        </Text>
      ) : null}

      {status === 'ready' || status === 'saving' || status === 'verifying' ? (
        <AppButton
          label={t(actionTranslationKey('save_btn'), lang)}
          accessibilityLabel={t(actionTranslationKey('save_btn'), lang)}
          themeColors={themeColors}
          size="lg"
          fullWidth
          loading={isBusy}
          style={styles.actionButton}
          onPress={handleSavePassword}
        />
      ) : status === 'error' ? (
        <>
          <AppButton
            label={t('common.retry', lang)}
            accessibilityLabel={t('common.retry', lang)}
            themeColors={themeColors}
            size="lg"
            fullWidth
            style={styles.actionButton}
            onPress={() => setVerifyAttempt((count) => count + 1)}
          />
          <AppButton
            variant="secondary"
            label={t('auth.password_reset.back_btn', lang)}
            accessibilityLabel={t('auth.password_reset.back_btn', lang)}
            themeColors={themeColors}
            size="lg"
            fullWidth
            style={styles.actionButton}
            onPress={closeResetFlow}
          />
        </>
      ) : (
        <AppButton
          label={status === 'complete' ? t('common.done', lang) : t('auth.password_reset.back_btn', lang)}
          accessibilityLabel={status === 'complete' ? t('common.done', lang) : t('auth.password_reset.back_btn', lang)}
          themeColors={themeColors}
          size="lg"
          fullWidth
          style={styles.actionButton}
          onPress={closeResetFlow}
        />
      )}
    </SettingsScreenLayout>
  );
}
