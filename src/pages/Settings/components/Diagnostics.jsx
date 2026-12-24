import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check, Copy } from 'phosphor-react-native';
import * as Clipboard from 'expo-clipboard';
import * as Device from 'expo-device';

import SettingsScreenLayout from '../../../layouts/SettingsScreenLayout';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import { useScheduleData } from '../../../context/ScheduleProvider';
import useAppTheme from '../../../hooks/useAppTheme';
import { APP_VERSION, BUILD } from '../../../utils/appInfo';
import { getLogEntries } from '../../../utils/appLog';
import { getDevicePresentation } from '../../../utils/devicePresentation';
import { getDeviceInfo } from '../../../utils/deviceService';
import { t } from '../../../utils/i18n';

const VISIBLE_LOG_ENTRIES = 50;

export default function Diagnostics() {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const [log] = useState(getLogEntries);
  const [feedback, setFeedback] = useState(null);
  const copy = key => t('settings.diagnostics.' + key, lang);
  const { platform, client } = getDevicePresentation(getDeviceInfo(), lang);

  const sections = [
    { title: t('settings.layer.app_section', lang), rows: [
      [t('settings.about_screen.version', lang), APP_VERSION],
      [copy('build_number'), BUILD.number],
      [copy('native_build'), BUILD.native],
      [copy('channel'), BUILD.channel],
    ] },
    { title: t('settings.layer.device', lang), rows: [
      [copy('model'), client],
      [copy('system'), [platform, Device.osVersion].filter(Boolean).join(' ')],
    ] },
  ].map(section => ({ ...section, rows: section.rows.filter(([, value]) => value) }));

  useEffect(() => {
    if (feedback !== 'copied') return;
    const timer = setTimeout(() => setFeedback(null), 2500);
    return () => clearTimeout(timer);
  }, [feedback]);

  const copyAll = async () => {
    const info = sections.flatMap(({ rows }) => rows.map(([label, value]) => `${label}: ${value}`));
    const lines = log.map(({ at, level, message }) => `${new Date(at).toISOString()} ${level} ${message}`);
    try {
      const copied = await Clipboard.setStringAsync([...info, '', ...lines].join('\n').trim());
      setFeedback(copied === false ? 'failed' : 'copied');
    } catch {
      setFeedback('failed');
    }
  };

  return (
    <SettingsScreenLayout parentTitle={t('settings.sections.about', lang)} contentContainerStyle={styles.content}>
      {sections.map(({ title, rows }) => (
        <SettingsGroup key={title} title={title} themeColors={colors}>
          {rows.map(([label, value]) => (
            <SettingsRow key={label} label={label} value={<Text selectable>{value}</Text>} themeColors={colors} />
          ))}
        </SettingsGroup>
      ))}

      <SettingsGroup themeColors={colors}>
        <SettingsRow
          icon={feedback === 'copied' ? Check : Copy}
          label={copy('copy_all')}
          desc={feedback && (
            <Text accessibilityLiveRegion="polite">
              {feedback === 'copied' ? t('common.copied', lang) : copy('copy_failed')}
            </Text>
          )}
          onPress={copyAll}
          showCaret={false}
          themeColors={colors}
        />
      </SettingsGroup>

      <SettingsGroup title={copy('log')} themeColors={colors}>
        <View style={[styles.log, { backgroundColor: colors.backgroundColor2, borderRadius: colors.radius ?? 12 }]}>
          {log.length === 0 && <Text style={[styles.message, { color: colors.textColor2 }]}>{copy('log_empty')}</Text>}
          {log.slice(-VISIBLE_LOG_ENTRIES).reverse().map(({ at, level, message }, index) => (
            <View key={log.length - index}>
              <Text style={[styles.meta, { color: level === 'error' ? colors.dangerColor : colors.textColor2 }]}>
                {`${new Date(at).toTimeString().slice(0, 8)} ${level}`}
              </Text>
              <Text selectable style={[styles.message, { color: colors.textColor }]}>{message}</Text>
            </View>
          ))}
        </View>
      </SettingsGroup>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16 },
  log: { padding: 16, gap: 12 },
  meta: { fontSize: 12, fontVariant: ['tabular-nums'] },
  message: { fontSize: 13, lineHeight: 18 },
});
