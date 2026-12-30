import React, { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { CalendarDots, CaretLeft, CaretRight, Clock, Plus } from 'phosphor-react-native';
import DateTimePicker from '../../../../components/ui/AppDateTimePicker';
import IconButton from '../../../../components/ui/IconButton';
import SelectionButton from '../../../../components/ui/SelectionButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { dateToTimeString, timeStringToDate } from '../../../../components/ui/TimeFieldPicker';
import WebTimePicker from '../../../../components/ui/WebTimePicker';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { getLocale, t } from '../../../../utils/i18n';
import { formatLocalDateKey, getLastMondayDate, normalizeScheduleDate } from '../../../../utils/scheduleTime';
import { plannerDates } from '../../../../utils/weeklyPlanner';

export function TimeRow({ label, value, onChange, lang, themeColors }) {
  const clock = useTimeFormat();
  const [open, setOpen] = useState(false);
  const android = Platform.OS === 'android';
  const control = Platform.OS === 'web'
    ? <WebTimePicker {...{ label, value, onChange, lang, themeColors }} />
    : (!android || open) && <DateTimePicker mode="time" display={android ? 'default' : 'compact'}
      value={timeStringToDate(value)} accessibilityLabel={label} onChange={(event, selected) => {
        setOpen(false);
        const time = dateToTimeString(selected);
        if (time && (!android || event.type === 'set')) onChange(time);
      }} />;
  return <SettingsRow label={label} icon={Clock} themeColors={themeColors} wrapRightContent
    onPress={android ? () => setOpen(true) : undefined} showCaret={false}
    value={android ? clock.time(value) : undefined} rightContent={control} />;
}

export function StudyDays({ weekStart, daysOff, selectedDay, onChange, lang, themeColors }) {
  const locale = getLocale(lang);

  return <View style={styles.days}>
    {plannerDates(weekStart).map(date => {
      const day = date.getDay();
      const checked = selectedDay != null ? selectedDay === day : !daysOff.includes(day);
      const color = checked ? themeColors.textOnAccent : themeColors.textColor2;
      return <SelectionButton key={day} accessibilityRole={selectedDay != null ? 'radio' : 'checkbox'}
        accessibilityState={{ checked }} aria-checked={checked}
        accessibilityLabel={date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
        onPress={() => onChange(selectedDay != null ? day : checked ? [...daysOff, day] : daysOff.filter(item => item !== day))}
        style={[styles.day, { backgroundColor: checked ? themeColors.accentColor : themeColors.backgroundColor3 }]}>
        <Text style={[styles.weekday, { color }]}>{date.toLocaleDateString(locale, { weekday: 'short' })}</Text>
        <Text style={[TYPE.subtitle, { color }]}>{date.getDate()}</Text>
      </SelectionButton>;
    })}
  </View>;
}

export function WeekSelector({ options, onChange, lang, themeColors }) {
  const days = plannerDates(options.weekStart);
  const shift = offset => {
    const date = getLastMondayDate(days[0]);
    date.setDate(date.getDate() + offset);
    const first = new Date(Math.max(date, normalizeScheduleDate()));
    onChange({ ...options, weekStart: formatLocalDateKey(first) });
  };
  const label = date => date.toLocaleDateString(getLocale(lang), { day: 'numeric', month: 'short', year: 'numeric' });
  return <SettingsGroup themeColors={themeColors}>
    <SettingsRow themeColors={themeColors} icon={CalendarDots} label={label(days[0]) + ' – ' + label(days[6])}
      wrapRightContent rightContent={<View style={styles.stepper}>
        <IconButton icon={CaretLeft} variant="tinted" themeColors={themeColors}
          accessibilityLabel={t('weekly_planner.previous_week', lang)} onPress={() => shift(-7)}
          disabled={days[0] <= normalizeScheduleDate()} />
        <IconButton icon={CaretRight} variant="tinted" themeColors={themeColors}
          accessibilityLabel={t('weekly_planner.next_week', lang)} onPress={() => shift(7)} />
      </View>} />
  </SettingsGroup>;
}

export function DailyHours({ options, onChange, lang, themeColors }) {
  const [expanded, setExpanded] = useState(null);
  const { busy = [], hours = {} } = options;
  const clock = useTimeFormat();
  const copy = key => t('weekly_planner.' + key, lang);
  const fields = (prefix, values, update) => ['start', 'end'].map(field =>
    <TimeRow key={prefix + field} lang={lang} themeColors={themeColors}
      label={prefix + ' · ' + t('settings.schedule_editor.timing.' + field, lang)}
      value={values[field]} onChange={value => update({ ...values, [field]: value })} />
  );
  return <SettingsGroup title={copy('daily_hours')} themeColors={themeColors}>
    {plannerDates(options.weekStart).map(date => {
      const day = date.getDay();
      if (options.daysOff.includes(day)) return null;
      const label = date.toLocaleDateString(getLocale(lang), { weekday: 'long' });
      const range = hours[day] ?? { start: options.start, end: options.end };
      const open = expanded === day;
      const personal = busy.filter(item => item.day === day);
      return <View key={day}>
        <SettingsRow label={label} themeColors={themeColors} value={clock.range(range.start, range.end)}
          desc={personal.map(item => clock.range(item.start, item.end)).join(', ')}
          accessibilityState={{ expanded: open }} onPress={() => setExpanded(open ? null : day)} />
        {open && <>
          {fields(label, range, next => onChange({ ...options, hours: { ...hours, [day]: next } }))}
          {hours[day] && <SettingsRow label={copy('reset_hours')} themeColors={themeColors} showCaret={false}
            onPress={() => {
              const next = { ...hours };
              delete next[day];
              onChange({ ...options, hours: next });
            }} />}
          {personal.map((item, index) => <View key={index}>
            {fields(copy('busy'), item, next =>
              onChange({ ...options, busy: busy.map(value => value === item ? next : value) }))}
            <SettingsRow label={copy('remove_busy')} themeColors={themeColors} showCaret={false}
              onPress={() => onChange({ ...options, busy: busy.filter(value => value !== item) })} />
          </View>)}
          <SettingsRow icon={Plus} label={copy('add_busy')} themeColors={themeColors} showCaret={false}
            onPress={() => onChange({ ...options, busy: [...busy, { day, start: '12:00', end: '13:00' }] })} />
        </>}
      </View>;
    })}
  </SettingsGroup>;
}

const styles = StyleSheet.create({
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs, marginBottom: SPACE.lg },
  day: { flex: 1, minWidth: CONTROL_HEIGHT.compact, alignItems: 'center', paddingVertical: SPACE.sm, borderRadius: RADIUS.button },
  weekday: { ...TYPE.caption, textTransform: 'capitalize' },
  stepper: { flexDirection: 'row', gap: SPACE.sm },
});
