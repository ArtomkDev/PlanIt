import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useScheduleActions, useScheduleData } from '../../../context/ScheduleProvider';
import { useAppDialog } from '../../../context/AppDialogContext';
import SettingsScreenLayout from '../../../layouts/SettingsScreenLayout';
import themes from '../../../config/themes';
import AppButton from '../../../components/ui/AppButton';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import { t } from '../../../utils/i18n';
import { triggerHaptic } from '../../../utils/haptics';

const DangerActionRow = ({ title, description, buttonText, onPress, isLoading, disabled, themeColors }) => (
  <SettingsRow
    label={title}
    desc={description}
    themeColors={themeColors}
    rightContent={(
      <AppButton
        variant="danger"
        themeColors={themeColors}
        label={buttonText}
        accessibilityLabel={buttonText}
        disabled={isLoading || disabled}
        loading={isLoading}
        onPress={onPress}
      />
    )}
  />
);

export default function ResetDB() {
  const {
    guest,
    global,
    schedules = [],
    isLoading,
    lang
  } = useScheduleData();
  const {
    resetApplication,
    deleteGuestSchedules,
  } = useScheduleActions();
  const dialog = useAppDialog();

  const [isResetting, setIsResetting] = useState(false);
  const resettingRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);

  const label = (key, params) => t(`settings.reset_db_screen.${key}`, lang, params);

  const handleAction = async (actionFn, confirmText, title, msg) => {
    if (isResetting || isLoading) return;
    triggerHaptic("warning");

    const onConfirm = async () => {
      if (resettingRef.current) return;
      resettingRef.current = true;
      setIsResetting(true);
      setErrorMsg('');
      try {
        if (await actionFn() === false) {
          triggerHaptic('error');
          const message = t('common.action_failed', lang);
          setErrorMsg(message);
          dialog.alert?.({ title: t('common.error', lang), message });
          return;
        }
        triggerHaptic("success");
      } catch (error) {
        triggerHaptic("error");
        const message = t('common.action_failed', lang);
        setErrorMsg(message);
        dialog.alert?.({ title: t('common.error', lang), message });
      } finally {
        resettingRef.current = false;
        setIsResetting(false);
      }
    };

    const confirmed = await dialog.confirm({ title, message: msg, confirmLabel: confirmText, destructive: true });
    if (confirmed) onConfirm();
  };

  const handleResetBoth = async () => {
    if (await resetApplication() === false) return false;
    await deleteGuestSchedules();
    return true;
  };

  return (
    <SettingsScreenLayout>
      <View style={styles.scrollContainer}>
        {!!errorMsg && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: themeColors.dangerColor }}>{errorMsg}</Text>}
        <SettingsGroup themeColors={themeColors}>
          <DangerActionRow
            title={label(guest ? 'button_text' : 'reset_account_schedules')}
            description={label(guest ? 'desc_reset_guest' : 'desc_reset_account')}
            buttonText={t('common.delete', lang)}
            onPress={() => handleAction(resetApplication, t('common.delete', lang),
              label(guest ? 'confirm_guest_title' : 'confirm_account_title'), label('confirm_moved', { count: schedules.length }))}
            isLoading={isResetting}
            disabled={isLoading}
            themeColors={themeColors}
          />
          {!guest && (
            <DangerActionRow
              title={label('delete_guest_schedules')}
              description={label('desc_delete_guest')}
              buttonText={t('common.wipe', lang)}
              onPress={() => handleAction(handleResetBoth, t('common.wipe', lang), label('confirm_wipe_title'), label('confirm_wipe_msg'))}
              isLoading={isResetting}
              disabled={isLoading}
              themeColors={themeColors}
            />
          )}
        </SettingsGroup>
      </View>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  scrollContainer: {
    padding: 16,
    gap: 8,
  },
});
