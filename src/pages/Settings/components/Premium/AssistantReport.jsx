import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Flag } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import IconButton from '../../../../components/ui/IconButton';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { SPACE, TYPE } from '../../../../config/uiTokens';
import { reportTaskDraft } from '../../../../services/taskAssistantService';
import { t } from '../../../../utils/i18n';

export default function AssistantReport({ uid, requestId, lang, themeColors, children }) {
  const [report, setReport] = useState(null);
  const [reason, setReason] = useState('other');
  useEffect(() => {
    if (report !== 'sending') return;
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(new Error('timeout')); setReport('failed'); }, 15_000);
    reportTaskDraft(uid, controller.signal, requestId, reason).then(() => {
      if (!controller.signal.aborted) setReport('sent');
    }).catch(() => {
      if (!controller.signal.aborted) setReport('failed');
    });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [uid, requestId, report, reason]);
  return <>
    <View style={styles.controls}>
      {children}
      {report !== 'sent' && <IconButton themeColors={themeColors} icon={Flag} color={themeColors.textColor2}
        loading={report === 'sending'} accessibilityLabel={t('recognition.report', lang)} tooltip={t('recognition.report', lang)}
        onPress={() => setReport(report === 'choose' ? null : 'choose')} />}
    </View>
    {report === 'failed' && <Text accessibilityRole="alert" style={[TYPE.body, { color: themeColors.dangerColor }]}>
      {t('common.action_failed', lang)}
    </Text>}
    {report === 'sent' && <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.textColor2 }]}>
      {t('recognition.reported', lang)}
    </Text>}
    {report === 'choose' && <View>
      {['incorrect', 'unsafe', 'other'].map(key => <SettingsRow key={key} themeColors={themeColors}
        label={t('task_assistant.reason_' + key, lang)} showCaret={false}
        onPress={() => { setReason(key); setReport('sending'); }} />)}
      <AppButton themeColors={themeColors} label={t('common.cancel', lang)} variant="ghost" onPress={() => setReport(null)} />
    </View>}
  </>;
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm },
});
