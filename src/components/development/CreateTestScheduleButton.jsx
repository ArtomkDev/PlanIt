import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Camera, Flask } from 'phosphor-react-native';
import { useScheduleActions, useScheduleData } from '../../context/ScheduleProvider';
import { createCollegeTestSchedule } from '../../config/development/collegeSchedule';
import { contentCopy, createUniversityContentSchedule } from '../../config/development/universityContentSchedule';
import { plannerNow } from '../../utils/plannerClock';
import SettingsRow from '../ui/SettingsKit/SettingsRow';

const presets = [
  { key: 'college', icon: Flask, createSchedule: createCollegeTestSchedule },
  { key: 'content', icon: Camera, createSchedule: createUniversityContentSchedule },
  { key: 'contentEn', icon: Camera, createSchedule: date => createUniversityContentSchedule(date, 'en') },
];

export default function CreateTestScheduleButton({ themeColors, onCreated, cardStyle }) {
  const { lang } = useScheduleData();
  const { addSchedule, setGlobalDraft } = useScheduleActions();
  const createdRef = useRef(new Set());
  const [created, setCreated] = useState([]);
  const text = contentCopy[lang];

  const handleCreate = ({ key, createSchedule }) => {
    if (createdRef.current.has(key)) return;
    const schedule = createSchedule(new Date(plannerNow()));
    createdRef.current.add(key);
    addSchedule(schedule);
    setGlobalDraft(previous => ({ ...previous, currentScheduleId: schedule.id }));
    setCreated(previous => [...previous, key]);
    onCreated?.();
  };

  return (
    <>
      {presets.map(preset => {
        const labels = text[preset.key];
        const isCreated = created.includes(preset.key);
        return (
          <View key={preset.key} style={[styles.container, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }, cardStyle]}>
            <Text style={[styles.badge, { color: themeColors.accentTextColor }]}>DEV</Text>
            <SettingsRow
              icon={preset.icon}
              label={isCreated ? labels.created : labels.title}
              desc={labels.description}
              onPress={() => handleCreate(preset)}
              disabled={isCreated}
              showCaret={false}
              themeColors={themeColors}
            />
            <Text style={[styles.note, { color: themeColors.textColor2 }]}>{labels.note}</Text>
          </View>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  container: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 14, marginBottom: 20, overflow: 'hidden' },
  badge: { fontSize: 11, fontWeight: '700', paddingHorizontal: 16, paddingTop: 12, letterSpacing: 1 },
  note: { fontSize: 12, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 14 },
});
