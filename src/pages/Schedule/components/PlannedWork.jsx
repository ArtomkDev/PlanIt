import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Timer } from 'phosphor-react-native';
import { dateToTimeString } from '../../../components/ui/TimeFieldPicker';
import { RADIUS, SPACE, TYPE } from '../../../config/uiTokens';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { getLocale, t } from '../../../utils/i18n';
import { normalizeScheduleDate } from '../../../utils/scheduleTime';
import { getStudyBlocks } from '../../../utils/weeklyPlanner';

export default function PlannedWork({ date, themeColors, week = false }) {
  const { global, schedule, lang } = useScheduleData();
  const navigation = useNavigation();
  const clock = useTimeFormat();
  const planned = useMemo(() => getStudyBlocks(schedule, global.weeklyPlan), [schedule, global.weeklyPlan]);
  const from = normalizeScheduleDate(date);
  const until = new Date(from);
  until.setDate(from.getDate() + (week ? 7 : 1));
  const blocks = planned.filter(block => block.start >= from && block.start < until);
  if (!blocks.length) return null;

  const open = () => navigation.navigate('SettingsTab', {
    screen: 'WeeklyPlanner', initial: false, params: { fromSchedule: true },
  });
  const cards = blocks.map(({ key, task, start, end }) => {
    const range = clock.range(dateToTimeString(new Date(start)), dateToTimeString(new Date(end)));
    const day = week && new Date(start).toLocaleDateString(getLocale(lang), { weekday: 'short' });
    const label = [day, range].filter(Boolean).join(' · ');
    const title = task.text || t('tasks.empty_text', lang);
    return <Pressable key={key + start} accessibilityRole="button"
      accessibilityLabel={[t('weekly_planner.title', lang), label, title].join(', ')} onPress={open}
      style={({ pressed }) => [styles.card, week && styles.weekCard, {
        borderColor: themeColors.borderColor,
        backgroundColor: pressed ? themeColors.backgroundColor3 : themeColors.backgroundColor2,
      }]}>
      <Timer size={22} color={themeColors.accentTextColor} />
      <View style={styles.details}>
        <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{label}</Text>
        <Text numberOfLines={2} style={[TYPE.label, { color: themeColors.textColor }]}>{title}</Text>
      </View>
    </Pressable>;
  });
  return week
    ? <ScrollView horizontal style={styles.week} contentContainerStyle={styles.strip}>{cards}</ScrollView>
    : <View style={styles.strip}>{cards}</View>;
}

const styles = StyleSheet.create({
  strip: { gap: SPACE.sm, marginBottom: SPACE.sm },
  week: { flexGrow: 0, flexShrink: 0, marginHorizontal: SPACE.lg },
  card: { flexDirection: 'row', alignItems: 'center', borderRadius: RADIUS.card, borderWidth: StyleSheet.hairlineWidth,
    gap: SPACE.md, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  weekCard: { width: 230 },
  details: { flex: 1 },
});
