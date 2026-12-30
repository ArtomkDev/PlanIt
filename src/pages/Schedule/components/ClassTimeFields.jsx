import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import AppDateTimePicker from '../../../components/ui/AppDateTimePicker';
import { dateToTimeString, timeStringToDate } from '../../../components/ui/TimeFieldPicker';
import WebTimePicker from '../../../components/ui/WebTimePicker';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { t } from '../../../utils/i18n';

export default function ClassTimeFields({ value, invalid, lang, themeColors, pickerField, setPickerField, onChange }) {
  const clock = useTimeFormat();
  const renderCustomField = field => {
    const label = t(field === 'startTime' ? 'schedule.main_screen.start_time' : 'schedule.main_screen.end_time', lang);
    const timeValue = value[field];
    if (Platform.OS === 'web') return <View key={field} style={styles.timeField}>
      <Text style={{ color: themeColors.textColor2, fontSize: 13 }}>{label}</Text>
      <WebTimePicker label={label} value={timeValue} lang={lang} themeColors={themeColors} invalid={invalid}
        onChange={(time) => onChange(field, time)} />
    </View>;
    return <View key={field}>
      <SettingsRow label={label} value={clock.time(timeValue)} onPress={() => setPickerField(pickerField === field ? null : field)} themeColors={themeColors} />
      {pickerField === field && <AppDateTimePicker value={timeStringToDate(timeValue)} mode="time" display={Platform.OS === 'ios' ? 'spinner' : 'default'}
        style={{ height: 160 }} onChange={(event, selected) => {
          if (Platform.OS === 'android') setPickerField(null);
          const time = dateToTimeString(selected);
          if (time !== null && event.type !== 'dismissed' && (Platform.OS !== 'android' || event.type === 'set')) {
            onChange(field, time);
          }
        }} />}
    </View>;
  };
  return <View style={Platform.OS === 'web' ? styles.timeFields : undefined}>
    {['startTime', 'endTime'].map(renderCustomField)}
  </View>;
}

const styles = StyleSheet.create({
  timeFields: { flexDirection: 'row', gap: 12, padding: 12 },
  timeField: { flex: 1, minWidth: 0, gap: 6 },
});
