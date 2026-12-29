import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CalendarBlank, Minus, Plus, Stack } from 'phosphor-react-native';
import IconButton from './ui/IconButton';
import SettingsGroup from './ui/SettingsKit/SettingsGroup';
import SettingsRow from './ui/SettingsKit/SettingsRow';
import CalendarSheet from './CalendarSheet/CalendarSheet';
import { MAX_SCHEDULE_WEEKS, formatLocalDateKey, normalizeScheduleDate, normalizeScheduleRepeat, parseScheduleCycleStart } from '../utils/scheduleTime';
import { t } from '../utils/i18n';

export default function ScheduleCycleEditor({ value, onChange, themeColors, lang, active = true, title = t('onboarding.step2_title', lang) }) {
  const [calendarVisible, setCalendarVisible] = useState(false);
  useEffect(() => { if (!active) setCalendarVisible(false); }, [active]);
  const date = parseScheduleCycleStart(value.starting_week) ?? normalizeScheduleDate();
  const repeat = normalizeScheduleRepeat(value.repeat);
  const changeRepeat = (delta) => onChange({ ...value, repeat: String(Math.min(MAX_SCHEDULE_WEEKS, Math.max(1, repeat + delta))) });
  const stepButton = (delta, Icon, labelKey) => {
    const disabled = delta < 0 ? repeat <= 1 : repeat >= MAX_SCHEDULE_WEEKS;
    return (
      <IconButton icon={Icon} iconSize={18} iconWeight="bold" iconColor={themeColors.accentTextColor} themeColors={themeColors}
        accessibilityLabel={t(labelKey, lang)} disabled={disabled} onPress={() => changeRepeat(delta)}
        style={[styles.stepButton, { borderColor: themeColors.borderColor }]} />
    );
  };

  return (
    <SettingsGroup title={title} themeColors={themeColors}>
      <SettingsRow label={t('settings.menu.weeks.title', lang)} desc={t('onboarding.weeks_count_desc', lang)}
        icon={Stack} themeColors={themeColors} showCaret={false} wrapRightContent
        rightContent={(
          <View style={styles.stepper}>
            {stepButton(-1, Minus, 'settings.schedule_editor.fewer_weeks')}
            <Text accessibilityLiveRegion="polite" accessibilityLabel={t('settings.menu.weeks.title', lang) + ': ' + repeat}
              style={[styles.stepValue, { color: themeColors.textColor }]}>{repeat}</Text>
            {stepButton(1, Plus, 'settings.schedule_editor.more_weeks')}
          </View>
        )} />
      <SettingsRow label={t('settings.menu.start_date.title', lang)}
        value={value.starting_week ? date.toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }) : null}
        desc={t('onboarding.starting_week_desc', lang)} valuePosition="below"
        icon={CalendarBlank} themeColors={themeColors} onPress={() => setCalendarVisible(true)} />
      <CalendarSheet visible={active && calendarVisible} onClose={() => setCalendarVisible(false)}
        currentDate={date} customSchedule={{ ...value, repeat: normalizeScheduleRepeat(value.repeat) }}
        onDateSelect={selected => { onChange({ ...value, starting_week: formatLocalDateKey(selected) }); setCalendarVisible(false); }} />
    </SettingsGroup>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepButton: { borderWidth: StyleSheet.hairlineWidth },
  stepValue: { minWidth: 28, textAlign: 'center', fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
