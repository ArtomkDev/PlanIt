import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { CheckCircleIcon, CircleIcon } from 'phosphor-react-native';
import { RECOGNITION_LIMITS } from '../../../../../functions/src/scheduleRecognition/contract.cjs';
import RecognitionQuota from '../../../../components/schedule/recognition/RecognitionQuota';
import SelectionButton from '../../../../components/ui/SelectionButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { APP_ICONS } from '../../../../config/appIcons.cjs';
import { getAccountStorageLimit } from '../../../../config/attachmentQuota';
import { CLASS_PICTURES } from '../../../../config/classPictures';
import { cloudRecognitionEnabled } from '../../../../config/scheduleRecognition';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleSync } from '../../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import useRecognitionQuota from '../../../../hooks/useRecognitionQuota';
import { supportsAppIcons } from '../../../../services/appIconService';
import { formatFileSize, getAttachmentLibraryUsage } from '../../../../services/attachmentService';
import { COMMAND_LIMITS, MAX_TASKS, requestTaskAssistant, taskAssistantEnabled } from '../../../../services/taskAssistantService';
import { getLocale, t } from '../../../../utils/i18n';
import { formatDurationLabel } from '../../../../utils/scheduleDisplay';

const aiRows = [
  ...(taskAssistantEnabled ? [['assistant', 'free_ai', 'paid_ai'], ['per_request', MAX_TASKS, MAX_TASKS]] : []),
  ...(cloudRecognitionEnabled ? [['recognition', 'free_scans', 'paid_scans']] : []),
];
const rows = [
  ['schedules'], ['tasks'], ['reminders'], ['widgets'], ['sync'], ...aiRows,
  ['pictures', CLASS_PICTURES.filter(item => !item.premium).length, CLASS_PICTURES.length],
  ...(supportsAppIcons ? [['app_icons', APP_ICONS.filter(icon => !icon.premium).length, APP_ICONS.length]] : []),
  ['cloud', 'small', 'large'], ['per_file', 'small', 'small'], ['planning', 1, 'unlimited'],
  ...['replan', 'advanced', 'analytics', 'focus', 'custom', 'themes',
    ...(Platform.OS !== 'web' ? ['ads'] : [])].map(key => [key, 'no', 'yes']),
  ['monthly', 'no_charge', 'price'],
];

function Meter({ label, value, used, limit, colors, warning, hint, progress = false }) {
  const ratio = Math.min(1, used / limit);
  const color = !progress && ratio >= 0.9 ? colors.dangerColor : colors.accentTextColor;
  return <View style={styles.meter}>
    <View style={styles.line}>
      <Text style={[TYPE.subtitle, styles.feature, { color: colors.textColor }]}>{label}</Text>
      <Text style={[TYPE.caption, { color }]}>{value}</Text>
    </View>
    <View accessibilityRole="progressbar" accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: limit, now: Math.min(used, limit), text: value }}
      style={[styles.track, { backgroundColor: colors.backgroundColor3 }]}>
      <View style={[styles.fill, { width: (ratio * 100) + '%', backgroundColor: color }]} />
    </View>
    {!!warning && <Text accessibilityLiveRegion="polite" style={[TYPE.caption, { color }]}>{warning}</Text>}
    {!!hint && <Text style={[TYPE.caption, { color: colors.textColor2 }]}>{hint}</Text>}
  </View>;
}

const demoBlocks = [['demo_first', 60], ['demo_second', 30], ['demo_break', 0], ['demo_third', 45]];

export function PremiumDemo({ lang, colors }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState([]);
  const copy = key => t('premium.' + key, lang);
  const minutes = demoBlocks.reduce((sum, [key, duration]) => sum + (done.includes(key) ? duration : 0), 0);
  return <SettingsGroup themeColors={colors}>
    <SettingsRow label={copy('demo')} desc={copy('demo_hint')} themeColors={colors}
      accessibilityState={{ expanded: open }} showCaret={false} value={open ? '−' : '+'}
      onPress={() => setOpen(value => !value)} />
    {open && <View style={styles.meter}>
      <Text style={[TYPE.subtitle, { color: colors.textColor }]}>{copy('demo_command')}</Text>
      {demoBlocks.map(([key, duration]) => {
        if (!duration) return <Text key={key} style={[TYPE.caption, { color: colors.textColor2 }]}>{copy(key)}</Text>;
        const checked = done.includes(key);
        const Icon = checked ? CheckCircleIcon : CircleIcon;
        return <SelectionButton key={key} accessibilityRole="checkbox" accessibilityState={{ checked }}
          accessibilityLabel={copy(key)} style={[styles.preview, { backgroundColor: colors.accentSoft }]}
          onPress={() => setDone(items => items.includes(key) ? items.filter(id => id !== key) : [...items, key])}>
          <Icon size={20} color={colors.accentTextColor} weight={checked ? 'fill' : 'regular'} />
          <Text style={[TYPE.caption, styles.feature, { color: colors.textColor,
            textDecorationLine: checked ? 'line-through' : 'none' }]}>{copy(key)}</Text>
        </SelectionButton>;
      })}
      <Meter progress colors={colors} label={t('study.done', lang)} used={done.length} limit={3}
        value={done.length + ' / 3 · ' + formatDurationLabel(minutes, lang)} />
    </View>}
  </SettingsGroup>;
}

export function PremiumUsage({ uid, library, lang, isPremium, colors, navigation, onLimits }) {
  const focused = useIsFocused();
  const { isOnline } = useScheduleSync();
  const cloud = useRecognitionQuota({ enabled: cloudRecognitionEnabled && focused && isOnline, uid, guest: false });
  const clock = useTimeFormat();
  const [quota, setQuota] = useState(null);
  const [failed, setFailed] = useState(false);
  const copy = key => t('premium.' + key, lang);
  useEffect(() => {
    if (!taskAssistantEnabled || !focused || !isOnline) return;
    const controller = new AbortController();
    let active = true;
    let refresh;
    const load = async () => {
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const result = await requestTaskAssistant(uid, controller.signal);
        if (controller.signal.aborted) return;
        setFailed(false);
        setQuota(result.quota);
        onLimits(result.quota.limits ?? COMMAND_LIMITS);
        const delay = result.quota.resetAt - Date.now();
        if (delay > 0) refresh = setTimeout(load, Math.min(delay + 500, 2 ** 31 - 1));
      } catch {
        if (active) setFailed(true);
      } finally {
        clearTimeout(timer);
      }
    };
    load();
    return () => { active = false; clearTimeout(refresh); controller.abort(); };
  }, [uid, isPremium, focused, isOnline, onLimits]);
  const used = getAttachmentLibraryUsage(library);
  const limit = getAccountStorageLimit(isPremium);
  const storage = formatFileSize(used, lang, true) + ' / ' + formatFileSize(limit, lang);
  const quotaMeter = (label, { used, limit, resetAt }, warning, initialHint) => (
    <Meter label={label} colors={colors} used={used} limit={limit} value={used + ' / ' + limit}
      hint={resetAt ? t('recognition.quota_reset', lang, { time: clock.dateTime(resetAt, getLocale(lang)) }) : initialHint}
      warning={used >= limit && warning} />
  );
  const recognitionUsage = () => {
    if (!isOnline) return <SettingsRow label={copy('compare_recognition')}
      desc={t('connectivity.offline', lang)} themeColors={colors} />;
    const scans = cloud.quota;
    if (scans?.limit == null || scans.restrictedUntil || cloud.loading) return <RecognitionQuota cloud={cloud} compact />;
    const warning = t('recognition.quota_exhausted', lang);
    return <>
      {quotaMeter(t('recognition.account_quota', lang), scans, warning, t('recognition.quota_window', lang))}
      {scans.device && quotaMeter(t('recognition.device_label', lang), scans.device, scans.used < scans.limit && warning)}
    </>;
  };
  return <SettingsGroup title={copy('usage')} themeColors={colors}>
    <Meter label={copy('cloud')} colors={colors} value={storage} used={used} limit={limit}
      warning={used >= limit ? copy('storage_full') : used >= limit * 0.8 && copy('storage_warning')} />
    {taskAssistantEnabled && (!isOnline || failed) ? <SettingsRow label={t('task_assistant.title', lang)}
      desc={isOnline ? copy('quota_error') : t('connectivity.offline', lang)}
      themeColors={colors} onPress={() => navigation.getParent().navigate('AssistantTab')} />
      : quota && quotaMeter(t('task_assistant.title', lang), quota, copy(isPremium ? 'quota_exhausted' : 'quota_upgrade'))}
    {cloudRecognitionEnabled && recognitionUsage()}
  </SettingsGroup>;
}

function PlanComparison({ features, lang, colors, limits, price }) {
  const quotas = { ...(limits ?? COMMAND_LIMITS), freeScans: RECOGNITION_LIMITS.free, paidScans: RECOGNITION_LIMITS.premium };
  const copy = key => t('premium.compare_' + key, lang, quotas);
  const value = key => {
    if (key === 'price' && price) return price;
    if (key === 'price' && Platform.OS === 'web') return t('premium.web_compare_price', lang);
    return typeof key === 'number' ? key : copy(key);
  };
  return <View>
    <View style={styles.line}>
      <Text style={[TYPE.caption, styles.feature, { color: colors.textColor2 }]}>{copy('feature')}</Text>
      <Text style={[TYPE.caption, styles.cell, { color: colors.textColor }]}>{copy('free')}</Text>
      <Text style={[TYPE.caption, styles.cell, { color: colors.accentTextColor }]}>{copy('paid')}</Text>
    </View>
    {features.map(([key, free = 'yes', paid = 'yes']) => <View key={key} accessible
      accessibilityLabel={[copy(key), copy('free'), value(free), copy('paid'), value(paid)].join(', ')}
      style={[styles.line, { borderColor: colors.borderColor, borderTopWidth: StyleSheet.hairlineWidth }]}>
      <Text style={[TYPE.caption, styles.feature, { color: colors.textColor }]}>{copy(key)}</Text>
      <Text style={[TYPE.caption, styles.cell, { color: colors.textColor2 }]}>{value(free)}</Text>
      <Text style={[TYPE.caption, styles.cell, { color: colors.accentTextColor }]}>{value(paid)}</Text>
    </View>)}
  </View>;
}

export function AiLimits({ lang, colors, limits }) {
  if (!aiRows.length) return null;
  return <SettingsGroup themeColors={colors} title={t('premium.ai_limits', lang)}>
    <PlanComparison features={aiRows} lang={lang} colors={colors} limits={limits} />
    {cloudRecognitionEnabled && <Text style={[TYPE.caption, styles.note, { color: colors.textColor2 }]}>
      {t('recognition.quota_attempt', lang)}
    </Text>}
  </SettingsGroup>;
}

export function PremiumDetails({ lang, colors, price, limits }) {
  const [open, setOpen] = useState(null);
  const copy = key => {
    const web = Platform.OS === 'web' && ['faq_cancel_answer', 'faq_devices_answer'].includes(key);
    return t('premium.' + (web ? 'web_' : '') + key, lang);
  };
  const question = key => <SettingsRow key={key} label={copy(key)} themeColors={colors}
    accessibilityState={{ expanded: open === key }} showCaret={false} value={open === key ? '−' : '+'}
    onPress={() => setOpen(previous => previous === key ? null : key)} />;
  return <>
    <SettingsGroup themeColors={colors}>
      {question('compare')}
      {open === 'compare' && <PlanComparison features={rows} lang={lang} colors={colors} price={price} limits={limits} />}
    </SettingsGroup>
    <SettingsGroup title={copy('faq')} themeColors={colors}>
      {['faq_trial', 'faq_files', 'faq_cancel', 'faq_devices', ...(Platform.OS === 'web' ? ['faq_refund'] : [])].map(key => <View key={key}>
        {question(key)}
        {open === key && <Text style={[TYPE.caption, styles.answer, { color: colors.textColor }]}>{copy(key + '_answer')}</Text>}
      </View>)}
    </SettingsGroup>
  </>;
}

const styles = StyleSheet.create({
  meter: { padding: SPACE.md, gap: SPACE.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, padding: SPACE.sm },
  feature: { flex: 2 },
  cell: { flex: 1, textAlign: 'center', fontVariant: ['tabular-nums'] },
  track: { height: 7, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: RADIUS.pill },
  preview: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, padding: SPACE.md, borderRadius: RADIUS.small },
  answer: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.md },
  note: { padding: SPACE.sm },
});
