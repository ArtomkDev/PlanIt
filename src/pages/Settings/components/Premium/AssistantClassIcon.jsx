import React from 'react';
import { StyleSheet, View } from 'react-native';
import { BookOpen } from 'phosphor-react-native';
import { getClassArtwork } from '../../../../config/classPictures';
import { getIconComponent } from '../../../../config/subjectIcons';
import { getTextOnAccent } from '../../../../config/themes';
import { RADIUS } from '../../../../config/uiTokens';
import { getLessonColors } from '../../../../utils/scheduleColors';

export function classAppearance(subject, schedule) {
  if (!subject?.id) return;
  const { subjectColor } = getLessonColors({ subjectId: subject.id }, schedule, null);
  const artwork = subject.pattern && getClassArtwork(subject, false);
  return { icon: subject.icon, color: artwork?.colors[0] || subjectColor,
    ...(artwork?.pattern && { pattern: artwork.pattern }) };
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
  const artwork = appearance?.pattern && getClassArtwork(appearance, false);
  const Pattern = artwork && require('../../../../components/CardPattern').default;
  return <View accessible={false} style={[styles.icon, { backgroundColor: iconBgColor }]}>
    {Pattern && <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Pattern pattern={artwork.pattern} shade={artwork.shade} ratio={1} />
    </View>}
    <Icon size={20} color={artwork?.foreground || iconColor} weight="regular" />
  </View>;
}

const styles = StyleSheet.create({
  icon: { width: 32, height: 32, overflow: 'hidden', borderRadius: RADIUS.small, alignItems: 'center', justifyContent: 'center' },
});
