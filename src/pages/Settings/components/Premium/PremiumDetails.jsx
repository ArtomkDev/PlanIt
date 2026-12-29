import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { CheckCircleIcon, CircleIcon } from 'phosphor-react-native';
import { RECOGNITION_LIMITS } from '../../../../../functions/src/scheduleRecognition/contract.cjs';
import RecognitionQuota from '../../../../components/schedule/recognition/RecognitionQuota';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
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
import useAiQuota from '../../../../hooks/useAiQuota';
import useRecognitionQuota from '../../../../hooks/useRecognitionQuota';
import { supportsAppIcons } from '../../../../services/appIconService';
import { formatFileSize, getAttachmentLibraryUsage, MAX_ATTACHMENT_SIZE_BYTES } from '../../../../services/attachmentService';
import { assistantQuota, COMMAND_LIMITS, MAX_TASKS, taskAssistantEnabled } from '../../../../services/taskAssistantService';
import { getLocale, t } from '../../../../utils/i18n';
import { formatDurationLabel } from '../../../../utils/scheduleDisplay';

const highlights = [
  ['replan', 'no', 'yes'],
  ['cloud', 'small', 'large'],
  taskAssistantEnabled ? ['assistant', 'free_ai', 'paid_ai'] : ['bulk', 'no', 'yes'],
];
const details = [
  ['planning', 'first_plan', 'unlimited'],
  ['per_file', 'file_size', 'file_size'],
  ...(taskAssistantEnabled ? [['per_request', MAX_TASKS, MAX_TASKS], ['bulk', 'no', 'yes']] : []),
  ...(cloudRecognitionEnabled ? [['recognition', 'free_scans', 'paid_scans']] : []),
  ['focus'], ['urgency'], ['checklist'], ['weekly'], ['block_timer', 'no', 'yes'],
  ...(Platform.OS !== 'web' ? [['offsets', 1, 5]] : []),
  ...['advanced', 'forecast', 'exam', 'update', 'analytics', 'custom', 'themes',
    ...(Platform.OS !== 'web' ? ['ads'] : [])].map(key => [key, 'no', 'yes']),
  ['pictures', CLASS_PICTURES.filter(item => !item.premium).length, CLASS_PICTURES.length],
  ...(supportsAppIcons ? [['app_icons', APP_ICONS.filter(icon => !icon.premium).length, APP_ICONS.length]] : []),
  ['schedules'], ['tasks'], ['sync'],
  ...(Platform.OS !== 'web' ? [['reminders'], ['widgets']] : []),
];

function Meter({ label, value, used = 0, limit = 1, colors, warning, hint, progress = false, loading = false }) {
  const ratio = Math.min(1, used / limit);
  const color = !progress && ratio >= 0.9 ? colors.dangerColor : colors.accentTextColor;
  return <View style={styles.meter}>
    <View style={styles.line}>
      <Text style={[TYPE.subtitle, styles.feature, { color: colors.textColor }]}>{label}</Text>
      <View style={styles.reading}>
        {loading ? <MorphingLoader size={18} color={colors.textColor2} /> : <Text style={[TYPE.caption, { color }]}>{value}</Text>}
      </View>
    </View>
    <View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: loading }} aria-busy={loading}
      accessibilityValue={loading ? undefined : { min: 0, max: limit, now: Math.min(used, limit), text: value }}
      style={[styles.track, { backgroundColor: colors.backgroundColor3 }]}>
      {!loading && <View style={[styles.fill, { width: (ratio * 100) + '%', backgroundColor: color }]} />}
    </View>
    {!!warning && <Text accessibilityLiveRegion="polite" style={[TYPE.caption, { color }]}>{warning}</Text>}
    {(loading || !!hint) && <Text style={[TYPE.caption, { color: colors.textColor2 }]}>{hint ?? '\u00a0'}</Text>}
  </View>;
}

const demoBlocks = [['demo_first', 60], ['demo_second', 30], ['demo_break', 0], ['demo_third', 45]];
const demoDuration = demoBlocks.reduce((sum, [, duration]) => sum + duration, 0);

export function PremiumDemo({ lang, colors }) {
  const [open, setOpen] = useState(false);
  const [scenario, setScenario] = useState(0);
  const [done, setDone] = useState([]);
  const copy = key => t('premium.' + key, lang);
  const minutes = demoBlocks.reduce((sum, [key, duration]) => sum + (done.includes(key) ? duration : 0), 0);
  return <SettingsGroup themeColors={colors}>
    <SettingsRow label={copy('demo')} desc={copy('demo_hint')} accessibilityHint={copy('demo_hint')} themeColors={colors}
      accessibilityState={{ expanded: open }} showCaret={false} value={open ? '−' : '+'}
      onPress={() => setOpen(value => !value)} />
    {open && <>
      <SettingsRow themeColors={colors} label={copy('demo_class')} desc={copy(['demo_before', 'demo_after', 'demo_full'][scenario])}
        value={copy(['demo_move', 'demo_block', 'demo_reset'][scenario])} wrapRightContent
        onPress={() => setScenario((scenario + 1) % 3)} />
      <Text style={[TYPE.caption, styles.note, { color: colors.textColor2 }]}>{copy('demo_pin')}</Text>
      <Meter progress colors={colors} label={t('weekly_planner.progress', lang)} used={minutes} limit={demoDuration}
        value={Math.round(100 * minutes / demoDuration) + '%'}
        hint={t('weekly_planner.minutes_done', lang, {
          done: formatDurationLabel(minutes, lang), total: formatDurationLabel(demoDuration, lang),
        })} />
      <View style={styles.demoTasks}>
        {demoBlocks.map(([key, duration]) => {
          if (!duration) return <Text key={key} style={[TYPE.caption, { color: colors.textColor2 }]}>{copy(key)}</Text>;
          const checked = done.includes(key);
          const Icon = checked ? CheckCircleIcon : CircleIcon;
          return <SelectionButton key={key} accessibilityRole="checkbox" accessibilityState={{ checked }} aria-checked={checked}
            accessibilityLabel={copy(key)} style={[styles.preview, { backgroundColor: colors.accentSoft }]}
            onPress={() => setDone(items => items.includes(key) ? items.filter(id => id !== key) : [...items, key])}>
            <Icon size={20} color={colors.accentTextColor} weight={checked ? 'fill' : 'regular'} />
            <Text style={[TYPE.caption, styles.feature, { color: colors.textColor,
              textDecorationLine: checked ? 'line-through' : 'none' }]}>{copy(key)}</Text>
          </SelectionButton>;
        })}
      </View>
    </>}
  </SettingsGroup>;
}

export function PremiumUsage({ uid, library, lang, isPremium, quotaRevision, colors, navigation, onLimits }) {
  const focused = useIsFocused();
  const { isOnline } = useScheduleSync();
  const cloud = useRecognitionQuota({ enabled: cloudRecognitionEnabled && focused, uid, guest: false, isPremium, isOnline, quotaRevision });
  const clock = useTimeFormat();
  const { quota, error: quotaError } = useAiQuota(assistantQuota, {
    owner: uid, isPremium, enabled: taskAssistantEnabled && focused, isOnline, quotaRevision,
  });
  const copy = key => t('premium.' + key, lang);
  useEffect(() => {
    if (!taskAssistantEnabled || !focused) return;
    if (!isOnline || quotaError) onLimits(null);
    else if (quota) onLimits(quota.limits ?? COMMAND_LIMITS);
  }, [quota, quotaError, focused, isOnline, onLimits]);
  const used = getAttachmentLibraryUsage(library);
  const limit = getAccountStorageLimit(isPremium);
  const storage = formatFileSize(used, lang, true) + ' / ' + formatFileSize(limit, lang);
  const quotaMeter = (label, usage, warning, initialHint) => {
    if (!usage) return <Meter loading label={label} colors={colors} />;
    const { used, limit, resetAt, bonusUntil } = usage;
    if (limit === null) return <SettingsRow themeColors={colors} showCaret={false}
      label={label} desc={t('recognition.unlimited_usage', lang, usage)} />;
    return <Meter label={label} colors={colors} used={used} limit={limit} value={used + ' / ' + limit}
      hint={bonusUntil ? t('recognition.bonus_until', lang, { time: clock.dateTime(bonusUntil, getLocale(lang)) })
        : resetAt ? t('recognition.quota_reset', lang, { time: clock.dateTime(resetAt, getLocale(lang)) }) : initialHint}
      warning={used >= limit && warning} />;
  };
  const recognitionUsage = () => {
    if (!isOnline) return <SettingsRow label={copy('compare_recognition')}
      desc={t('connectivity.offline', lang)} themeColors={colors} />;
    const scans = cloud.quota;
    if (scans?.limit === null || scans?.restrictedUntil || cloud.failed) return <RecognitionQuota cloud={cloud} compact />;
    const warning = t('recognition.quota_exhausted', lang);
    return <>
      {quotaMeter(t('recognition.account_quota', lang), scans, warning, t('recognition.quota_window', lang))}
      {scans?.device && quotaMeter(t('recognition.device_label', lang), scans.device, scans.used < scans.limit && warning)}
    </>;
  };
  return <SettingsGroup title={copy('usage')} themeColors={colors}>
    <Meter label={copy('cloud')} colors={colors} value={storage} used={used} limit={limit}
      warning={used >= limit ? copy('storage_full') : used >= limit * 0.8 && copy('storage_warning')} />
    {taskAssistantEnabled && (!isOnline || quotaError) ? <SettingsRow label={t('task_assistant.title', lang)}
      desc={t(!isOnline ? 'connectivity.offline' : ['app_check', 'paused'].includes(quotaError)
        ? 'task_assistant.' + quotaError : 'premium.quota_error', lang)}
      themeColors={colors} onPress={() => navigation.getParent().navigate('AssistantTab')} />
      : taskAssistantEnabled && quotaMeter(t('task_assistant.title', lang), quota,
        copy(isPremium || (quota?.limits && quota.limits.premium <= quota.limits.free) ? 'quota_exhausted' : 'quota_upgrade'),
        quota?.limit && t('task_assistant.daily', lang, { count: quota.limit }))}
    {cloudRecognitionEnabled && recognitionUsage()}
  </SettingsGroup>;
}

export function PlanComparison({ lang, colors, price, limits }) {
  const [expanded, setExpanded] = useState(false);
  const quotas = { ...(limits ?? COMMAND_LIMITS), freeScans: RECOGNITION_LIMITS.free, paidScans: RECOGNITION_LIMITS.premium };
  const copy = key => t('premium.compare_' + key, lang, quotas);
  const value = key => {
    if (key === 'price') return price;
    if (key === 'small' || key === 'large') return formatFileSize(getAccountStorageLimit(key === 'large'), lang);
    if (key === 'file_size') return formatFileSize(MAX_ATTACHMENT_SIZE_BYTES, lang);
    return typeof key === 'number' ? key : copy(key);
  };
  const free = copy('free');
  const paid = copy('paid');
  const row = ([key, left = 'yes', right = 'yes']) => {
    const label = copy(key);
    const pending = key === 'assistant' && limits === undefined;
    const standard = pending ? '…' : value(left);
    const orbit = pending ? '…' : value(right);
    return <View key={key} accessible accessibilityState={{ busy: pending }} aria-busy={pending}
      accessibilityLabel={pending ? label : [label, free, standard, paid, orbit].join(', ')}
      style={[styles.comparisonRow, { borderColor: colors.borderColor }]}>
      <Text style={[TYPE.label, styles.feature, styles.rowLabel, { color: colors.textColor }]}>{label}</Text>
      <Text style={[TYPE.caption, styles.cell, { color: colors.textColor2 }]}>{standard}</Text>
      <View style={[styles.paid, { backgroundColor: colors.accentSoft }]}>
        <Text style={[TYPE.caption, styles.center, { color: colors.accentTextColor }]}>{orbit}</Text>
      </View>
    </View>;
  };
  return <View style={[styles.comparison, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
    <View style={styles.comparisonHeader}>
      <Text accessibilityRole="header" style={[TYPE.subtitle, styles.feature, { color: colors.textColor }]}>{copy('feature')}</Text>
      <Text style={[TYPE.label, styles.cell, { color: colors.textColor2 }]}>{free}</Text>
      <View style={[styles.paid, { backgroundColor: colors.accentSoft }]}>
        <Text style={[TYPE.subtitle, styles.center, { color: colors.accentTextColor }]}>{paid}</Text>
      </View>
    </View>
    {highlights.map(row)}
    {!!price && row(['monthly', 'no_charge', 'price'])}
    {taskAssistantEnabled && limits === null && <Text style={[TYPE.caption, styles.note, { color: colors.textColor2 }]}>
      {t('premium.default_limits', lang)}
    </Text>}
    {cloudRecognitionEnabled && expanded && <Text style={[TYPE.caption, styles.note, { color: colors.textColor2 }]}>
      {t('premium.scan_limits', lang)}
    </Text>}
    <SettingsRow label={t(expanded ? 'premium.compare_less' : 'premium.compare', lang)} themeColors={colors}
      accessibilityState={{ expanded }} showCaret={false} value={expanded ? '−' : '+'}
      onPress={() => setExpanded(value => !value)} />
    {expanded && details.map(row)}
  </View>;
}

export function PremiumDetails({ lang, colors }) {
  const [open, setOpen] = useState(null);
  const copy = key => {
    if (key === 'faq_files_answer') {
      return t('premium.faq_files_answer', lang, { limit: formatFileSize(getAccountStorageLimit(false), lang) });
    }
    const web = Platform.OS === 'web' && ['faq_trial_answer', 'faq_cancel_answer', 'faq_devices_answer', 'faq_style_answer'].includes(key);
    return t('premium.' + (web ? 'web_' : '') + key, lang);
  };
  const question = key => <SettingsRow key={key} label={copy(key)} themeColors={colors}
    accessibilityState={{ expanded: open === key }} showCaret={false} value={open === key ? '−' : '+'}
    onPress={() => setOpen(previous => previous === key ? null : key)} />;
  const questions = ['faq_trial', 'faq_cancel', 'faq_devices', 'faq_files', 'faq_style'];
  if (Platform.OS === 'web') questions.push('faq_methods', 'faq_refund');
  return <SettingsGroup title={copy('faq')} themeColors={colors}>
    {questions.map(key => <View key={key}>
      {question(key)}
      {open === key && <Text style={[TYPE.body, styles.answer, { color: colors.textColor }]}>{copy(key + '_answer')}</Text>}
    </View>)}
  </SettingsGroup>;
}

const styles = StyleSheet.create({
  meter: { padding: SPACE.md, gap: SPACE.sm },
  demoTasks: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.md, gap: SPACE.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, padding: SPACE.sm },
  reading: { alignItems: 'flex-end', minWidth: 64 },
  feature: { flex: 2 },
  comparison: { marginTop: SPACE.xl, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.surface, overflow: 'hidden' },
  comparisonHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: SPACE.md, minHeight: 50 },
  comparisonRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: SPACE.md, minHeight: 44,
    borderTopWidth: StyleSheet.hairlineWidth },
  rowLabel: { paddingVertical: SPACE.sm, paddingRight: SPACE.xs },
  cell: { width: '27.5%', paddingHorizontal: 2, textAlign: 'center', fontVariant: ['tabular-nums'] },
  paid: { width: '27.5%', alignSelf: 'stretch', justifyContent: 'center', paddingVertical: SPACE.sm, paddingHorizontal: 2 },
  center: { textAlign: 'center', fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 7, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: RADIUS.pill },
  preview: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, padding: SPACE.md, borderRadius: RADIUS.small },
  answer: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.md },
  note: { padding: SPACE.md },
});
