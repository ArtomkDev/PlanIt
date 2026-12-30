import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { CheckCircleIcon, CircleIcon } from 'phosphor-react-native';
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
import { DEFAULT_PREMIUM_PERCENT, remainingPercent } from '../../../../services/aiQuota';
import { supportsAppIcons } from '../../../../services/appIconService';
import { formatFileSize, getAttachmentLibraryUsage, MAX_ATTACHMENT_SIZE_BYTES } from '../../../../services/attachmentService';
import { assistantQuota, MAX_TASKS, taskAssistantEnabled } from '../../../../services/taskAssistantService';
import { getLocale, t } from '../../../../utils/i18n';
import { formatDurationLabel } from '../../../../utils/scheduleDisplay';

const aiEnabled = taskAssistantEnabled || cloudRecognitionEnabled;
const highlights = [
  ['replan', 'no', 'yes'],
  ['cloud', 'small', 'large'],
  aiEnabled ? ['assistant', 'free_ai', 'paid_ai'] : ['bulk', 'no', 'yes'],
];
const details = [
  ['planning', 'first_plan', 'unlimited'],
  ['per_file', 'file_size', 'file_size'],
  ...(taskAssistantEnabled ? [['per_request', MAX_TASKS, MAX_TASKS]] : []),
  ...(aiEnabled ? [['bulk', 'no', 'yes']] : []),
  ['focus'], ['urgency'], ['checklist'], ['weekly'], ['block_timer', 'no', 'yes'],
  ...(Platform.OS !== 'web' ? [['offsets', 1, 5]] : []),
  ...['advanced', 'forecast', 'exam', 'update', 'analytics', 'custom', 'themes',
    ...(Platform.OS !== 'web' ? ['ads'] : [])].map(key => [key, 'no', 'yes']),
  ['pictures', CLASS_PICTURES.filter(item => !item.premium).length, CLASS_PICTURES.length],
  ...(supportsAppIcons ? [['app_icons', APP_ICONS.filter(icon => !icon.premium).length, APP_ICONS.length]] : []),
  ['schedules'], ['tasks'], ['sync'],
  ...(Platform.OS !== 'web' ? [['reminders'], ['widgets']] : []),
];

function Meter({ label, value, amount = 0, limit = 1, colors, warning, hint, progress = false, remaining = false, loading = false }) {
  const ratio = Math.min(1, amount / limit);
  const color = !progress && (remaining ? ratio <= 0.1 : ratio >= 0.9) ? colors.dangerColor : colors.accentTextColor;
  return <View style={styles.meter}>
    <View style={styles.line}>
      <Text style={[TYPE.subtitle, styles.feature, { color: colors.textColor }]}>{label}</Text>
      <View style={styles.reading}>
        {loading ? <MorphingLoader size={18} color={colors.textColor2} /> : <Text style={[TYPE.caption, { color }]}>{value}</Text>}
      </View>
    </View>
    <View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: loading }} aria-busy={loading}
      accessibilityValue={loading ? undefined : { min: 0, max: limit, now: Math.min(amount, limit), text: value }}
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
      <Meter progress colors={colors} label={t('weekly_planner.progress', lang)} amount={minutes} limit={demoDuration}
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

export function PremiumUsage({ uid, library, lang, isPremium, quotaRevision, colors, onPremiumPercent }) {
  const focused = useIsFocused();
  const { isOnline } = useScheduleSync();
  const clock = useTimeFormat();
  const assistant = useAiQuota(assistantQuota, {
    owner: uid, isPremium, enabled: taskAssistantEnabled && focused, isOnline, quotaRevision,
  });
  // The servers can be paused independently. Only consult the second endpoint if needed.
  const denied = taskAssistantEnabled && assistant.error === 'restricted';
  const fallbackToRecognition = cloudRecognitionEnabled && !denied && (!taskAssistantEnabled || !!assistant.error);
  const cloud = useRecognitionQuota({
    enabled: fallbackToRecognition && focused, uid, guest: false, isPremium, isOnline, quotaRevision,
  });
  const { quota } = fallbackToRecognition ? cloud : assistant;
  const error = fallbackToRecognition ? cloud.failed : assistant.error;
  const copy = (key, params) => t('premium.' + key, lang, params);
  useEffect(() => {
    if (!aiEnabled || !focused) return;
    if (!isOnline || error) onPremiumPercent?.(null);
    else if (quota) onPremiumPercent?.(quota.premiumPercent ?? null);
  }, [quota, error, focused, isOnline, onPremiumPercent]);
  const used = getAttachmentLibraryUsage(library);
  const limit = getAccountStorageLimit(isPremium);
  const storage = formatFileSize(used, lang, true) + ' / ' + formatFileSize(limit, lang);
  const aiUsage = () => {
    const label = copy('quota');
    if (isOnline && (denied || quota?.restrictedUntil)) return <SettingsRow themeColors={colors} showCaret={false}
      label={label} desc={t('task_assistant.restricted', lang)} />;
    if (!isOnline || error) {
      const key = !isOnline ? 'connectivity.offline' : error === 'paused' ? 'task_assistant.paused'
        : fallbackToRecognition && cloud.paused ? 'recognition.paused'
        : assistant.error === 'app_check' ? 'task_assistant.app_check' : 'premium.quota_error';
      const retry = () => {
        if (taskAssistantEnabled) assistant.refresh();
        if (fallbackToRecognition) cloud.refresh();
      };
      return <SettingsRow themeColors={colors} label={label} desc={t(key, lang)} onPress={isOnline ? retry : undefined} />;
    }
    if (!quota) return <Meter loading label={label} colors={colors} />;
    if (quota.limit === null) return <SettingsRow themeColors={colors} showCaret={false}
      label={label} desc={copy('compare_unlimited')} />;
    const remaining = remainingPercent(quota);
    const time = value => clock.dateTime(value, getLocale(lang));
    const hint = [
      quota.resetAt ? t('recognition.quota_reset', lang, { time: time(quota.resetAt) }) : t('recognition.quota_window', lang),
      quota.bonusUntil && t('recognition.bonus_until', lang, { time: time(quota.bonusUntil) }),
      quota.giftUntil && copy('gift_active', { time: time(quota.giftUntil) }),
    ].filter(Boolean).join('\n');
    return <Meter label={label} colors={colors} remaining amount={remaining} limit={100}
      value={copy('quota_remaining', { percent: remaining })} hint={hint}
      warning={remaining === 0 && copy('quota_exhausted')} />;
  };
  return <SettingsGroup title={copy('usage')} themeColors={colors}>
    <Meter label={copy('cloud')} colors={colors} value={storage} amount={used} limit={limit}
      warning={used >= limit ? copy('storage_full') : used >= limit * 0.8 && copy('storage_warning')} />
    {aiEnabled && aiUsage()}
  </SettingsGroup>;
}

export function PlanComparison({ lang, colors, price, premiumPercent }) {
  const [expanded, setExpanded] = useState(false);
  const factor = ((premiumPercent ?? DEFAULT_PREMIUM_PERCENT) / 100).toLocaleString(getLocale(lang));
  const copy = key => t('premium.compare_' + key, lang, { factor });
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
    const pending = key === 'assistant' && premiumPercent === undefined;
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
    {aiEnabled && premiumPercent === null && <Text style={[TYPE.caption, styles.note, { color: colors.textColor2 }]}>
      {t('premium.default_limits', lang)}
    </Text>}
    {cloudRecognitionEnabled && taskAssistantEnabled && expanded && <Text style={[TYPE.caption, styles.note, { color: colors.textColor2 }]}>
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
  reading: { alignItems: 'flex-end', minWidth: 64, maxWidth: '65%' },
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
