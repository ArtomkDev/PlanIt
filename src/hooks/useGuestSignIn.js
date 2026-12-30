import { createContext, useCallback, useContext } from 'react';
import { useScheduleActions, useScheduleData } from '../context/ScheduleProvider';
import { useAppDialog } from '../context/AppDialogContext';
import { t } from '../utils/i18n';

export const GuestSignInContext = createContext(null);

export default function useGuestSignIn(onExitGuest) {
  const inherited = useContext(GuestSignInContext);
  const { lang } = useScheduleData();
  const { safeLogout } = useScheduleActions();
  const dialog = useAppDialog();
  const signIn = useCallback(async (intent) => {
    try {
      if (await safeLogout() === false) throw new Error('Logout was not completed.');
      onExitGuest?.(intent);
    } catch (error) {
      console.error('Logout error:', error);
      dialog.alert({ title: t('common.error', lang), message: t('settings.alerts.logout_error', lang) });
    }
  }, [dialog, lang, onExitGuest, safeLogout]);
  return onExitGuest ? signIn : inherited;
}
