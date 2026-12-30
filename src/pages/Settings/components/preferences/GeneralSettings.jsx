import React from 'react';
import { StyleSheet } from 'react-native';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import { t } from '../../../../utils/i18n';
import { useGeneralSettingsRows } from '../../useSettingsSections';
import { LanguageAndTimeOptions } from './LanguageSettings';
import { SidebarOptions } from './NavigationSettings';

// Beside the settings menu the language and sidebar choices are a few rows each, so they share this page.
export default function GeneralSettings() {
  const { embedded } = useSettingsPresentation();
  const { lang } = useScheduleData();
  const { timeFormat, behaviour, themeColors } = useGeneralSettingsRows();
  const renderRow = ({ action, ...row }) => (
    <SettingsRow key={row.label} {...row} themeColors={themeColors} onPress={action} />
  );
  return (
    <SettingsScreenLayout contentContainerStyle={styles.content}>
      {embedded && <LanguageAndTimeOptions timeFormatRow={renderRow(timeFormat)} />}
      {embedded && <SidebarOptions />}
      <SettingsGroup title={embedded ? t('settings.layer.behaviour', lang) : undefined} themeColors={themeColors}>
        {!embedded && renderRow(timeFormat)}
        {behaviour.map(renderRow)}
      </SettingsGroup>
      {typeof __DEV__ !== 'undefined' && __DEV__ && embedded && React.createElement(
        require('../../../../components/development/DevScreenshotToggles').default, { themeColors },
      )}
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16 },
});
