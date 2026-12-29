import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import AppButton from '../ui/AppButton';
import SettingsGroup from '../ui/SettingsKit/SettingsGroup';
import SettingsRow from '../ui/SettingsKit/SettingsRow';
import { useScheduleActions } from '../../context/ScheduleProvider';
import { useAccountAccess } from '../../pages/Settings/AccountAccessContext';
import { getLocale, t } from '../../utils/i18n';
import { getScheduleDisplayName } from '../../utils/scheduleDisplay';
import { reviewScheduleUpdate } from '../../utils/scheduleUpdate';

export default function ScheduleUpdate({ current, incoming, lang, themeColors, disabled, onApply }) {
  const { isPremium } = useAccountAccess();
  const { setData } = useScheduleActions();
  const [review, setReview] = useState(null);
  const [confirmed, setConfirmed] = useState(null);
  const [error, setError] = useState(false);
  const result = useMemo(() => isPremium && review && review.current === current && review.incoming === incoming
    ? reviewScheduleUpdate(current, incoming) : null, [review, current, incoming, isPremium]);
  if (!isPremium) return null;
  const copy = (key, params) => t('share.update_' + key, lang, params);
  const weekdays = [];
  const stamp = row => {
    weekdays[row.dayIndex] ??= new Date(2026, 0, 5 + row.dayIndex).toLocaleDateString(getLocale(lang), { weekday: 'short' });
    return [current.repeat > 1 && copy('week', { week: row.week }), weekdays[row.dayIndex], row.start + '–' + row.end,
      row.lesson.room, row.lesson.building, row.lesson.type].filter(Boolean).join(' · ');
  };
  const apply = () => {
    if (confirmed !== result) return setConfirmed(result);
    let applied = false;
    setData(previous => {
      if (!previous?.schedules.includes(current)) return previous;
      applied = true;
      return { ...previous, schedules: previous.schedules.map(item => item === current ? result.next : item) };
    });
    if (applied) onApply();
    else setError(true);
  };
  return <View style={{ width: '100%', gap: 10 }}>
    <AppButton themeColors={themeColors} variant="tinted" fullWidth disabled={disabled} style={{ paddingVertical: 10 }}
      label={result ? t('common.cancel', lang) : copy('compare', { name: getScheduleDisplayName(current, lang) })}
      onPress={() => {
        setReview(result ? null : { current, incoming });
        setConfirmed(null);
        setError(false);
      }} />
    {(error || (review && !result)) && <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>
      {copy('stale')}
    </Text>}
    {!!result?.changes.length && <SettingsGroup themeColors={themeColors}>
      {result.changes.map(({ kind, before, after }, index) => <SettingsRow key={index} themeColors={themeColors}
        label={copy(kind) + ' · ' + (after || before).subject.name} danger={kind === 'removed' || kind === 'ambiguous'}
        desc={[before && stamp(before), after && stamp(after)].filter(Boolean).join(' → ')} />)}
    </SettingsGroup>}
    {result && <Text style={{ color: themeColors.textColor2 }}>{copy(result.reason || 'scope')}</Text>}
    {!!result?.next && <AppButton themeColors={themeColors} disabled={disabled} onPress={apply}
      label={copy(confirmed === result ? 'confirm' : 'apply')} />}
  </View>;
}
