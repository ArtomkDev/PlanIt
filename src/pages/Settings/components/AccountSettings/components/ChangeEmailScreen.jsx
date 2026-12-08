import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text } from 'react-native';
import TextInput from '../../../../../components/ui/AppTextInput';
import { useNavigation } from '@react-navigation/native';
import { reauthenticateWithCredential, EmailAuthProvider } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';

import { db, auth } from '../../../../../config/firebase';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../../context/AppDialogContext';
import AppButton from '../../../../../components/ui/AppButton';
import useAppTheme from '../../../../../hooks/useAppTheme';
import { getAccountFormStyles } from './accountFormStyles';
import SettingsScreenLayout from '../../../../../layouts/SettingsScreenLayout';
import { t } from '../../../../../utils/i18n';
import { requestEmailChange } from '../../../../../auth/accountEmailService';

export default function ChangeEmailScreen() {
  const { lang } = useScheduleData();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  
  const { colors: themeColors } = useAppTheme();
  const styles = useMemo(() => getAccountFormStyles(themeColors), [themeColors]);

  const [password, setPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const user = auth.currentUser;
  const email = user?.email;

  const isSocialLogin = !user?.providerData.some(provider => provider.providerId === 'password');

  const handleChangeEmail = async () => {
    if (loading || !user) return;
    if (!email) {
      setErrorMsg(t('settings.account_settings.change_password.email_unavailable', lang));
      return;
    }
    if (!password.trim()) {
      setErrorMsg(t('settings.account_settings.change_email_screen.req_password', lang));
      return;
    }
    if (!newEmail.trim() || !newEmail.includes('@')) {
      setErrorMsg(t('settings.account_settings.change_email_screen.req_valid_email', lang));
      return;
    }
    if (newEmail.trim().toLowerCase() === email.toLowerCase()) {
      setErrorMsg(t('settings.account_settings.change_email_screen.req_different_email', lang));
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      const credential = EmailAuthProvider.credential(email, password);
      await reauthenticateWithCredential(user, credential);
      if (!mountedRef.current) return;
      
      const normalizedEmail = await requestEmailChange({ user, newEmail, lang });

      try {
        const userRef = doc(db, 'users', user.uid);
        await setDoc(userRef, { pendingEmail: normalizedEmail }, { merge: true });
      } catch (pendingError) {
        console.warn('Could not persist pending email marker:', pendingError);
      }

      if (!mountedRef.current) return;
      const alertMsg = t('settings.account_settings.change_email_screen.alert_msg', lang, { newEmail: normalizedEmail });

      await dialog.alert({
        title: t('settings.account_settings.change_email_screen.alert_title', lang),
        message: alertMsg,
      });
      if (mountedRef.current && navigation.canGoBack()) navigation.goBack();

    } catch (error) {
      if (!mountedRef.current) return;
      if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
        setErrorMsg(t('settings.account_settings.change_email_screen.wrong_password', lang));
      } else if (error.code === 'auth/invalid-email' || error.code === 'account-email/invalid-email') {
        setErrorMsg(t("auth.errors.invalid_email", lang));
      } else if (error.code === 'auth/email-already-in-use' || error.code === 'account-email/email-already-in-use') {
        setErrorMsg(t("auth.errors.email_in_use", lang));
      } else if (error.code === 'auth/requires-recent-login' || error.code === 'account-email/recent-reauthentication-required') {
        setErrorMsg(t('settings.account_settings.change_email_screen.req_recent_login', lang));
      } else if (error.code === 'account-email/too-many-requests' || error.code === 'auth/too-many-requests') {
        setErrorMsg(t('auth.errors.too_many_requests', lang));
      } else if (error.code === 'auth/network-request-failed') {
        setErrorMsg(t('auth.errors.network_failed', lang));
      } else {
        setErrorMsg(t('auth.errors.update_failed', lang));
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  if (!user) return null;

  return (
    <SettingsScreenLayout contentContainerStyle={styles.contentContainer}>
      {isSocialLogin ? (
        <View style={styles.infoBox}>
          <Text style={styles.infoTitle}>{t('settings.account_settings.change_email_screen.social_login_title', lang)}</Text>
          <Text style={styles.infoText}>
            {t('settings.account_settings.change_email_screen.current_email_info', lang)} <Text style={{fontWeight: 'bold'}}>{user.email}</Text>{"\n\n"}
            {t('settings.account_settings.change_email_screen.social_login_desc', lang)}
          </Text>
        </View>
      ) : (
        <>
          <View style={styles.infoBox}>
            <Text style={styles.infoTitle}>{t('settings.account_settings.change_email_screen.confirmation_title', lang)}</Text>
            <Text style={styles.infoText}>
              {t('settings.account_settings.change_email_screen.current_email_info', lang)} <Text style={{fontWeight: 'bold'}}>{user.email}</Text>{"\n\n"}
              {t('settings.account_settings.change_email_screen.confirmation_desc', lang)}
            </Text>
          </View>

          <Text style={styles.inputLabel}>{t("settings.account_settings.change_password.current_password_label", lang)}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t("settings.account_settings.change_password.current_password_label", lang)}
            placeholder={t('settings.account_settings.change_email_screen.current_password_placeholder', lang)}
            placeholderTextColor={themeColors.textColor2}
            secureTextEntry
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              if (errorMsg) setErrorMsg('');
            }}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="password"
            autoComplete="current-password"
          />

          <Text style={styles.inputLabel}>{t('settings.account_settings.change_email_screen.new_email_label', lang)}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('settings.account_settings.change_email_screen.new_email_label', lang)}
            placeholder={t('settings.account_settings.change_email_screen.new_email_placeholder', lang)}
            placeholderTextColor={themeColors.textColor2}
            keyboardType="email-address"
            value={newEmail}
            onChangeText={(text) => {
              setNewEmail(text);
              if (errorMsg) setErrorMsg('');
            }}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            autoComplete="email"
          />

          {errorMsg ? <Text accessibilityRole="alert" style={styles.errorText}>{errorMsg}</Text> : null}

          <AppButton size="lg" fullWidth label={t('settings.account_settings.change_email_screen.send_btn', lang)}
            themeColors={themeColors} loading={loading} onPress={handleChangeEmail} style={styles.actionButton} />
        </>
      )}
    </SettingsScreenLayout>
  );
}
