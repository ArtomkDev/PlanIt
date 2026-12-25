import React from 'react';
import { StyleSheet } from 'react-native';
import { BookOpen } from 'phosphor-react-native';
import { getClassArtwork } from '../config/classPictures';
import { getIconComponent } from '../config/subjectIcons';
import { RADIUS } from '../config/uiTokens';
import { useScheduleData } from '../context/ScheduleProvider';
import { getReadableForeground } from '../utils/gradientColors';
import { getLessonColors } from '../utils/scheduleColors';
import GradientBackground from './ui/GradientBackground';

// A small tile in the colours of the subject's class card, so a list of subjects reads like the schedule.
export default function SubjectMark({ subject, schedule, size = 36 }) {
  const { premiumAppearance } = useScheduleData();
  const { subjectColor, activeGrad } = getLessonColors({ subjectId: subject?.id }, schedule);
  const artwork = getClassArtwork(subject, premiumAppearance);
  const gradient = artwork ? null : activeGrad;
  const color = artwork?.colors[0] || subjectColor;
  const Icon = getIconComponent(subject?.icon) || BookOpen;
  return (
    <GradientBackground gradient={gradient} fallbackColor={color}
      style={[styles.tile, { width: size, height: size }]}>
      <Icon size={Math.round(size * 0.56)} weight="bold"
        color={artwork?.foreground || getReadableForeground(gradient || color, '#FFFFFF')} />
    </GradientBackground>
  );
}

const styles = StyleSheet.create({
  tile: { borderRadius: RADIUS.control, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
