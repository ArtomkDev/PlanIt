import React, { useEffect } from 'react';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import useAppTheme from '../../../../hooks/useAppTheme';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import AppButton from '../../../../components/ui/AppButton';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
import { t } from '../../../../utils/i18n';
import { useAccountAccess } from '../../AccountAccessContext';
import OwnerPanel from './OwnerPanel';

export default function Administration() {
  const focused = useIsFocused();
  const navigation = useNavigation();
  const { user, lang } = useScheduleData();
  const { account, failed, retry } = useAccountAccess();
  const { colors } = useAppTheme();
  const allowed = !!user && !!account?.administration;

  useEffect(() => {
    if (focused && (!user || (account && !allowed))) navigation.popTo('SettingsOverview');
  }, [focused, navigation, user, account, allowed]);

  if (!focused) return null;
  return <SettingsScreenLayout title={t(allowed ? 'settings.account_settings.owner.title' : 'common.settings', lang)}
    contentContainerStyle={{ paddingHorizontal: 16 }}>
    {allowed ? <OwnerPanel key={user.uid} uid={user.uid} ownId={account.publicId} stage={account.administration}
      lang={lang} themeColors={colors} /> : failed
      ? <AppButton label={t('common.retry', lang)} themeColors={colors} onPress={retry} />
      : <MorphingLoader size={32} color={colors.textColor2} />}
  </SettingsScreenLayout>;
}
