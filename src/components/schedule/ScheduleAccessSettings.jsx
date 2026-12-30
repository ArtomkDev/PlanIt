import React from 'react';
import AppSwitch from '../ui/AppSwitch';
import SettingsGroup from '../ui/SettingsKit/SettingsGroup';
import SettingsRow from '../ui/SettingsKit/SettingsRow';
import { t } from '../../utils/i18n';

// `pending` names the switch whose change is being saved.
export default function ScheduleAccessSettings({ requireSignIn, requireApproval, onChange, disabled, pending, lang, themeColors }) {
  const row = (key, checked, locked, change) => (
    <SettingsRow themeColors={themeColors} label={t('share.' + key, lang)} desc={t('share.' + key + '_hint', lang)}
      accessibilityRole="switch" accessibilityState={{ checked, disabled: locked }} aria-checked={checked}
      disabled={locked} loading={pending === key} onPress={change} showCaret={false} rightContentPointerEvents="none"
      rightContent={<AppSwitch themeColors={themeColors} value={checked} interactive={false} disabled={locked} />} />
  );
  return <SettingsGroup themeColors={themeColors} title={t('share.manager_access', lang)}>
    {row('require_sign_in', requireSignIn, disabled || requireApproval,
      () => onChange({ requireSignIn: !requireSignIn, requireApproval: false }))}
    {row('approval', requireApproval, disabled,
      () => onChange({ requireSignIn: requireSignIn || !requireApproval, requireApproval: !requireApproval }))}
  </SettingsGroup>;
}
