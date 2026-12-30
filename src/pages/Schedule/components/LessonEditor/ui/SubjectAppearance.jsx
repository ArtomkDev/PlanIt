import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CaretUpDown, Check, Palette, Shapes } from 'phosphor-react-native';
import { ClassPictureBackground } from '../../../../../components/ClassPicture';
import AppButton from '../../../../../components/ui/AppButton';
import GradientBackground from '../../../../../components/ui/GradientBackground';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import { getClassArtwork } from '../../../../../config/classPictures';
import { getIconComponent } from '../../../../../config/subjectIcons';
import themes, { getTextOnAccent } from '../../../../../config/themes';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../../../../config/uiTokens';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { getReadableForeground } from '../../../../../utils/gradientColors';
import { triggerHaptic } from '../../../../../utils/haptics';
import { t } from '../../../../../utils/i18n';
import { getLessonColors, resolveScheduleColor } from '../../../../../utils/scheduleColors';

const QUICK_COLORS = ['pink', 'orange', 'green', 'teal', 'blue', 'violet'];

export default function SubjectAppearance({ subject, gradients, themeColors, openPicker, onEditBackground, onPickColor, shared, live }) {
  const { lang, premiumAppearance } = useScheduleData();
  const picture = getClassArtwork(subject, premiumAppearance);
  const { activeGrad, subjectColor } = getLessonColors({ subjectId: subject.id }, { subjects: [subject], gradients });
  const foreground = picture ? picture.foreground || '#FFFFFF'
    : activeGrad ? getReadableForeground(activeGrad) : getTextOnAccent(subjectColor);
  const Icon = getIconComponent(subject.icon);
  const name = subject.name || t('schedule.lesson_editor.not_selected', lang);
  const solid = !picture && !activeGrad && resolveScheduleColor(subject, null);

  return (
    <View style={[styles.container, { backgroundColor: themeColors.backgroundColor2 }]}>
      <TouchableOpacity accessibilityRole="button" activeOpacity={0.8}
        accessibilityLabel={`${t('schedule.lesson_editor.change_subject', lang)}, ${name}`}
        onPress={() => { triggerHaptic('open'); openPicker('subject'); }}>
        <GradientBackground gradient={picture ? null : activeGrad} fallbackColor={subjectColor} style={styles.preview}>
          {picture && <ClassPictureBackground picture={picture} fullWidthText />}
          <View style={styles.content}>
            {Icon && <Icon size={30} weight="bold" color={foreground} />}
            <View style={styles.name}>
              <Text accessibilityRole="header" style={[TYPE.section, { color: foreground }]}>{t('common.subject', lang)}</Text>
              <Text numberOfLines={3} style={[TYPE.title, { color: foreground }]}>{name}</Text>
            </View>
            <CaretUpDown size={20} weight="bold" color={foreground} />
          </View>
        </GradientBackground>
      </TouchableOpacity>
      <View style={styles.colors} accessibilityRole="radiogroup" accessibilityLabel={t('schedule.lesson_editor.color_tab', lang)}>
        {QUICK_COLORS.map(key => {
          const color = themes.accentColors[key];
          const checked = solid === color.toLowerCase();
          return (
            <SelectionButton key={key} style={styles.choice} accessibilityRole="radio"
              accessibilityLabel={t(`schedule.lesson_editor.colors.${key}`, lang)}
              accessibilityState={{ checked }} aria-checked={checked}
              onPress={() => { triggerHaptic('selection'); onPickColor(key); }}>
              <View style={[styles.swatch, { backgroundColor: color }]}>
                {checked && <Check size={18} weight="bold" color={getTextOnAccent(color)} />}
              </View>
            </SelectionButton>
          );
        })}
      </View>
      <View style={styles.actions}>
        <AppButton variant="secondary" themeColors={themeColors} style={styles.action} haptic="open"
          icon={Palette} label={t('common.card_color', lang)} onPress={onEditBackground} />
        <AppButton variant="secondary" themeColors={themeColors} style={styles.action} haptic="open"
          icon={Shapes} label={t('schedule.lesson_editor.icon_label', lang)} accessibilityLabel={t('schedule.main_screen.subject_icon', lang)}
          onPress={() => openPicker('icon')} />
      </View>
      {shared && <Text style={[TYPE.caption, styles.hint, { color: themeColors.textColor2 }]}>{t(live ? 'schedule.live_edit.subject_hint' : 'schedule.scope.subject_hint', lang)}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { borderRadius: RADIUS.card, overflow: 'hidden', marginBottom: SPACE.lg, paddingBottom: SPACE.md },
  preview: { borderRadius: RADIUS.card, overflow: 'hidden' },
  content: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: 80, padding: SPACE.lg },
  name: { flex: 1, minWidth: 0, gap: SPACE.xs },
  colors: { flexDirection: 'row', marginHorizontal: SPACE.sm, marginVertical: SPACE.xs },
  choice: { flex: 1, minHeight: CONTROL_HEIGHT.md, borderRadius: RADIUS.control, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.pill },
  actions: { flexDirection: 'row', gap: SPACE.sm, paddingHorizontal: SPACE.md },
  action: { flex: 1, alignSelf: 'stretch', paddingHorizontal: SPACE.sm },
  hint: { marginTop: SPACE.sm, paddingHorizontal: SPACE.md },
});
