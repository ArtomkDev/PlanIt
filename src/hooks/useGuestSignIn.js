import { useCallback } from 'react';
import { useScheduleActions, useScheduleData } from '../context/ScheduleProvider';
import { useAppDialog } from '../context/AppDialogContext';
import { t } from '../utils/i18n';

// The sidebar's sign-in for guests: the guest schedule is saved first, then guest mode ends and the sign-in
// screen opens with its way back. The settings menu runs the same steps with its own loading state.
export default function useGuestSignIn(onExitGuest) {
  const { lang } = useScheduleData();
  const { safeLogout } = useScheduleActions();
  const dialog = useAppDialog();
  return useCallback(async () => {
    try {
      if (await safeLogout() === false) throw new Error('Logout was not completed.');
      onExitGuest?.();
    } catch (error) {
      console.error('Logout error:', error);
      dialog.alert({ title: t('common.error', lang), message: t('settings.alerts.logout_error', lang) });
    }
  }, [dialog, lang, onExitGuest, safeLogout]);
}
