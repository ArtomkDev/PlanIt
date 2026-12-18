import React from 'react';
import { StyleSheet, View } from 'react-native';
import { BookOpen } from 'phosphor-react-native';
import { getIconComponent } from '../../../../config/subjectIcons';
import { getTextOnAccent } from '../../../../config/themes';
import { RADIUS } from '../../../../config/uiTokens';
import { getLessonColors } from '../../../../utils/scheduleColors';

export function classAppearance(subject, schedule) {
  if (!subject?.id) return;
  const { subjectColor } = getLessonColors({ subjectId: subject.id }, schedule, null);
  return { icon: subject.icon, color: subjectColor };
}

export const classIcon = subject => getIconComponent(subject?.icon) || BookOpen;

export function classIconProps(appearance, themeColors) {
  const color = appearance?.color;
  return {
    icon: classIcon(appearance),
    iconBgColor: color || themeColors.accentSoft,
    iconColor: color ? getTextOnAccent(color) : themeColors.accentTextColor,
  };
}

export default function AssistantClassIcon({ appearance, themeColors }) {
  const { icon: Icon, iconBgColor, iconColor } = classIconProps(appearance, themeColors);
  return <View accessible={false} style={[styles.icon, { backgroundColor: iconBgColor }]}>
    <Icon size={20} color={iconColor} weight="regular" />
  </View>;
}

const styles = StyleSheet.create({
  icon: { width: 32, height: 32, borderRadius: RADIUS.small, alignItems: 'center', justifyContent: 'center' },
});
