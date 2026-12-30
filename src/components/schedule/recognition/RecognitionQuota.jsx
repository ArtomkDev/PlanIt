import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ArrowClockwise } from 'phosphor-react-native';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import useAppTheme from '../../../hooks/useAppTheme';
import { remainingPercent } from '../../../services/aiQuota';
import { getLocale, t } from '../../../utils/i18n';
import IconButton from '../../ui/IconButton';

export default function RecognitionQuota({ cloud, busy, compact }) {
  const { lang, guest } = useScheduleData();
  const { colors } = useAppTheme();
  const clock = useTimeFormat();
  const { quota, refresh, loading, failed, exhausted } = cloud;
  const pending = loading && !quota;
  const copy = (key, params) => t('recognition.' + key, lang, params);
  const dateTime = time => clock.dateTime(time, getLocale(lang));
  const secondary = [styles.detail, { color: colors.textColor2 }];
  const refreshLabel = copy('refresh_quota');

  return <View style={[styles.container, { backgroundColor: colors.backgroundColor2 }]}>
    <View style={styles.body} accessibilityLiveRegion="polite">
      <Text style={[styles.title, { color: colors.textColor }]}>{copy(guest ? 'guest_quota' : 'account_quota')}</Text>
      {cloud.paused ? <Text style={secondary}>{copy('paused')}</Text>
        : quota?.restrictedUntil ? <Text style={[styles.detail, { color: colors.dangerColor }]}>
        {copy('restricted', { time: dateTime(quota.restrictedUntil) })}
      </Text> : (quota || pending) && <>
        <Text style={[styles.value, { color: exhausted ? colors.dangerColor : colors.accentTextColor }]}>
          {pending ? '\u00a0' : quota.limit === null ? copy('unlimited_usage')
            : t('premium.quota_remaining', lang, { percent: remainingPercent(quota) })}
        </Text>
        {quota?.limit !== null && <Text style={secondary}>
          {pending ? '\u00a0' : quota.resetAt ? copy('quota_reset', { time: dateTime(quota.resetAt) }) : copy('quota_window')}
        </Text>}
        {!!quota?.bonusUntil && <Text style={secondary}>
          {copy('bonus_until', { time: dateTime(quota.bonusUntil) })}
        </Text>}
        {!!quota?.giftUntil && <Text style={secondary}>
          {t('premium.gift_active', lang, { time: dateTime(quota.giftUntil) })}
        </Text>}
        {quota?.device && <Text style={secondary}>
          {copy('device_quota', { percent: remainingPercent(quota.device), time: dateTime(quota.device.resetAt) })}
        </Text>}
        {exhausted && <Text style={secondary}>{copy('quota_exhausted')}</Text>}
        {!compact && quota?.limit !== null && !exhausted && <Text style={secondary}>{copy('quota_shared')}</Text>}
      </>}
      {failed && !cloud.paused && <Text style={secondary}>{copy('quota_failed')}</Text>}
    </View>
    {(!compact || failed || loading) && <IconButton icon={ArrowClockwise} themeColors={colors} onPress={refresh} disabled={busy}
      loading={loading} tooltip={refreshLabel} accessibilityLabel={refreshLabel} />}
  </View>;
}

const styles = StyleSheet.create({
  container: { borderRadius: 16, padding: 14, gap: 8, flexDirection: 'row', alignItems: 'center' },
  body: { flex: 1, gap: 4 },
  title: { fontSize: 14, fontWeight: '600' },
  value: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  detail: { fontSize: 13, lineHeight: 18 },
});
