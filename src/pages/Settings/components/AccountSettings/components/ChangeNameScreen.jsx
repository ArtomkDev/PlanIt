import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text } from 'react-native';
import TextInput from '../../../../../components/ui/AppTextInput';
import { useNavigation } from '@react-navigation/native';
import { updateProfile } from 'firebase/auth';

import { auth } from '../../../../../config/firebase';
import useAccountProfile, { refreshAccountProfile } from '../../../../../hooks/useAccountProfile';
import { changeLiveSchedule } from '../../../../../services/liveScheduleService';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../../context/AppDialogContext';
import AppButton from '../../../../../components/ui/AppButton';
import useAppTheme from '../../../../../hooks/useAppTheme';
import { getAccountFormStyles } from './accountFormStyles';
import SettingsScreenLayout from '../../../../../layouts/SettingsScreenLayout';
import { t } from '../../../../../utils/i18n';

export default function ChangeNameScreen() {
  const { lang } = useScheduleData();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  
  const { colors: themeColors } = useAppTheme();
  const styles = useMemo(() => getAccountFormStyles(themeColors), [themeColors]);

  const user = auth.currentUser;
  
  const profile = useAccountProfile();
  const currentName = profile?.uid === user?.uid ? profile?.name : user?.displayName;
  const [draft, setDraft] = useState(null);
  const newName = draft ?? currentName ?? '';
  const pendingSync = useRef(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const handleChangeName = async () => {
    if (loading || !user) return;
    const trimmedName = newName.trim();
    
    if (!trimmedName) {
      setErrorMsg(t('settings.account_settings.change_name.req_empty', lang));
      return;
    }
    
    if (trimmedName === currentName && pendingSync.current !== trimmedName) {
      setErrorMsg(t('settings.account_settings.change_name.req_same', lang));
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      await updateProfile(user, { displayName: trimmedName });
      if (auth.currentUser !== user) return;
      pendingSync.current = trimmedName;
      await changeLiveSchedule(user.uid, { action: 'syncProfile' });
      if (auth.currentUser !== user || !mountedRef.current) return;
      pendingSync.current = null;
      refreshAccountProfile();
      await dialog.alert({
        title: t('common.success', lang),
        message: t('settings.account_settings.change_name.success_msg', lang),
      });
      if (mountedRef.current && navigation.canGoBack()) navigation.goBack();
    } catch (error) {
      if (mountedRef.current) setErrorMsg(t('auth.errors.update_failed', lang));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  if (!user) return null;

  return (
    <SettingsScreenLayout contentContainerStyle={styles.contentContainer}>
      <View style={styles.infoBox}>
        <Text style={styles.infoTitle}>
          {t('settings.account_settings.change_name.title', lang)}
        </Text>
        <Text style={styles.infoText}>
          {t('settings.account_settings.change_name.desc', lang)}
        </Text>
      </View>

      <Text style={styles.inputLabel}>
        {t("settings.account_settings.name", lang)}
      </Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t("settings.account_settings.name", lang)}
        placeholder={t('settings.account_settings.name', lang)}
        placeholderTextColor={themeColors.textColor2}
        value={newName}
        onChangeText={(text) => {
          setDraft(text);
          if (errorMsg) setErrorMsg('');
        }}
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={50}
        textContentType="name"
        autoComplete="name"
      />

      {errorMsg ? <Text accessibilityRole="alert" style={styles.errorText}>{errorMsg}</Text> : null}

      <AppButton size="lg" fullWidth label={t('common.save', lang)} themeColors={themeColors}
        loading={loading} onPress={handleChangeName} style={styles.actionButton} />
    </SettingsScreenLayout>
  );
}
