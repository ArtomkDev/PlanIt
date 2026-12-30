import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { Check, Copy } from 'phosphor-react-native';
import * as Clipboard from 'expo-clipboard';
import * as Device from 'expo-device';

import SettingsScreenLayout from '../../../layouts/SettingsScreenLayout';
import AppSwitch from '../../../components/ui/AppSwitch';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import { useScheduleData } from '../../../context/ScheduleProvider';
import useAppTheme from '../../../hooks/useAppTheme';
import { APP_VERSION, BUILD } from '../../../utils/appInfo';
import { getLogEntries, subscribeToLog } from '../../../utils/appLog';
import { getDevicePresentation, getWindowsVersion } from '../../../utils/devicePresentation';
import { getDeviceInfo } from '../../../utils/deviceService';
import { t } from '../../../utils/i18n';
import DiagnosticLog from './DiagnosticLog';
import DiagnosticSharing from './DiagnosticSharing';

const LOG_PAGE_SIZE = 50;
const isProblem = entry => entry.level === 'warn' || entry.level === 'error';

export default function Diagnostics() {
  const { lang, user, guest } = useScheduleData();
  const uid = !guest && user?.emailVerified ? user.uid : null;
  const { colors } = useAppTheme();
  const log = useSyncExternalStore(subscribeToLog, getLogEntries);
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [limit, setLimit] = useState(LOG_PAGE_SIZE);
  const [feedback, setFeedback] = useState(null);
  const [windowsVersion, setWindowsVersion] = useState(null);
  const copy = key => t('settings.diagnostics.' + key, lang);
  const { platform, client } = getDevicePresentation(getDeviceInfo(), lang);
  const windowsWeb = Platform.OS === 'web' && platform === 'Windows';
  const entries = problemsOnly ? log.filter(isProblem) : log;

  useEffect(() => {
    if (windowsWeb) getWindowsVersion().then(setWindowsVersion);
  }, [windowsWeb]);

  const sections = [
    { title: t('settings.layer.app_section', lang), rows: [
      [t('settings.about_screen.version', lang), APP_VERSION],
      [copy('build_number'), BUILD.number],
      [copy('native_build'), BUILD.native],
      [copy('channel'), BUILD.channel],
    ] },
    { title: t('settings.layer.device', lang), rows: [
      [copy('model'), client],
      [copy('system'), [platform, windowsWeb ? windowsVersion : Device.osVersion].filter(Boolean).join(' ')],
    ] },
  ].map(section => ({ ...section, rows: section.rows.filter(([, value]) => value) }));

  useEffect(() => {
    if (feedback !== 'copied') return;
    const timer = setTimeout(() => setFeedback(null), 2500);
    return () => clearTimeout(timer);
  }, [feedback]);

  const toggleProblems = () => {
    setProblemsOnly(current => !current);
    setFeedback(null);
    setLimit(LOG_PAGE_SIZE);
  };

  const copyLog = async () => {
    const info = sections.flatMap(({ rows }) => rows.map(([label, value]) => `${label}: ${value}`));
    const latest = getLogEntries();
    const lines = (problemsOnly ? latest.filter(isProblem) : latest)
      .map(({ at, level, message }) => `${new Date(at).toISOString()} ${level} ${message}`);
    try {
      const copied = await Clipboard.setStringAsync([...info, '', ...lines].join('\n').trim());
      setFeedback(copied === false ? 'failed' : 'copied');
    } catch {
      setFeedback('failed');
    }
  };

  const localLog = (
    <>
      <SettingsGroup themeColors={colors}>
        <SettingsRow
          icon={feedback === 'copied' ? Check : Copy}
          label={copy(problemsOnly ? 'copy_problems' : 'copy_all')}
          disabled={problemsOnly && entries.length === 0}
          desc={feedback && (
            <Text accessibilityLiveRegion="polite">
              {feedback === 'copied' ? t('common.copied', lang) : copy('copy_failed')}
            </Text>
          )}
          onPress={copyLog}
          showCaret={false}
          themeColors={colors}
        />
      </SettingsGroup>

      <SettingsGroup title={copy('log')} themeColors={colors}>
        <SettingsRow
          label={copy('problems_only')}
          onPress={toggleProblems}
          accessibilityRole="switch"
          accessibilityState={{ checked: problemsOnly }}
          showCaret={false}
          rightContentPointerEvents="none"
          rightContent={<AppSwitch interactive={false} themeColors={colors} value={problemsOnly} onValueChange={toggleProblems} />}
          themeColors={colors}
        />
        <DiagnosticLog entries={entries.slice(-limit)} colors={colors} empty={copy(problemsOnly ? 'no_problems' : 'log_empty')} />
        {entries.length > limit && (
          <SettingsRow label={copy('show_older')} onPress={() => setLimit(current => current + LOG_PAGE_SIZE)}
            showCaret={false} themeColors={colors} />
        )}
      </SettingsGroup>
    </>
  );

  return (
    <SettingsScreenLayout parentTitle={t('settings.sections.about', lang)} contentContainerStyle={styles.content}>
      {sections.map(({ title, rows }) => (
        <SettingsGroup key={title} title={title} themeColors={colors}>
          {rows.map(([label, value]) => (
            <SettingsRow key={label} label={label} value={<Text selectable>{value}</Text>} themeColors={colors} />
          ))}
        </SettingsGroup>
      ))}
      {uid ? <DiagnosticSharing key={uid} uid={uid} lang={lang} colors={colors}>{localLog}</DiagnosticSharing> : localLog}
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16 },
});
