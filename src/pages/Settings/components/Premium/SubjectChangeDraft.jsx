import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ClassPictureBackground } from '../../../../components/ClassPicture';
import AppButton from '../../../../components/ui/AppButton';
import AppSwitch from '../../../../components/ui/AppSwitch';
import AppTextInput from '../../../../components/ui/AppTextInput';
import GradientBackground from '../../../../components/ui/GradientBackground';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getClassPicture } from '../../../../config/classPictures';
import { getIconComponent } from '../../../../config/subjectIcons';
import { getTextOnAccent } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { t } from '../../../../utils/i18n';
import AssistantClassIcon, { classAppearance, classIcon, classIconProps } from './AssistantClassIcon';

function Header({ title, themeColors, remove }) {
  return <View style={styles.line}>
    <Text style={[TYPE.subtitle, styles.grow, { color: themeColors.textColor }]}>{title}</Text>
    {remove}
  </View>;
}

export function RenameClassDraft({ row, schedule, lang, themeColors, update, remove }) {
  const [choosing, setChoosing] = useState(!row.subject);
  const copy = key => t('task_assistant.' + key, lang);
  const label = copy('class_name');
  return <>
    <Header title={copy('rename_class')} themeColors={themeColors} remove={remove} />
    <SettingsRow themeColors={themeColors} {...classIconProps(classAppearance(row.subject, schedule), themeColors)}
      label={row.subject?.name || t('common.subject', lang)} value={t('common.change', lang)}
      accessibilityState={{ expanded: choosing }} onPress={() => setChoosing(!choosing)} />
    {choosing && <View style={styles.line}>
      {schedule.subjects?.map(item => <AppButton key={item.id} themeColors={themeColors} label={item.name}
        variant={item.id === row.subjectId ? 'primary' : 'tinted'} icon={classIcon(item)}
        onPress={() => { update({ subjectId: item.id }); setChoosing(false); }} />)}
    </View>}
    <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{label}</Text>
    <AppTextInput value={row.newName} maxLength={80} accessibilityLabel={label} onChangeText={newName => update({ newName })}
      style={[TYPE.body, styles.field, { backgroundColor: themeColors.backgroundColor }]} />
    {row.hint && <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.dangerColor }]}>
      {copy(row.hint)}
    </Text>}
  </>;
}

function StylePreview({ style, themeColors }) {
  const picture = getClassPicture(style.applied, true);
  const Icon = getIconComponent(style.icon) || classIcon();
  const color = style.gradient.colors[0].color;
  const content = <>
    {picture && <ClassPictureBackground picture={picture} />}
    <Icon size={20} weight="regular" color={picture ? '#FFFFFF' : getTextOnAccent(color)} />
  </>;
  return <GradientBackground gradient={picture ? null : style.gradient} fallbackColor={picture?.colors[0] || color}
    accessible={false} style={[styles.preview, { borderColor: themeColors.borderColor }]}>{content}</GradientBackground>;
}

export function StyleClassesDraft({ row, schedule, lang, themeColors, update, remove }) {
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  const toggle = (index, enabled) => update({ styles: row.styles.map((style, position) => {
    const { subject, gradient, name, applied, ...draft } = style;
    return { ...draft, subject: name, ...(position === index && { enabled }) };
  }) });
  return <>
    <Header title={copy('style_classes')} themeColors={themeColors} remove={remove} />
    {row.styles.map((style, index) => {
      const before = classAppearance(style.subject, schedule);
      const picture = style.applied && t('schedule.lesson_editor.pictures.' + style.applied, lang);
      return <View key={style.name + index} style={styles.style}>
        {style.subject && <AssistantClassIcon appearance={before} themeColors={themeColors} />}
        {style.subject && <Text accessible={false} style={{ color: themeColors.textColor2 }}>→</Text>}
        <StylePreview style={style} themeColors={themeColors} />
        <View style={styles.grow}>
          <Text style={[TYPE.body, { color: themeColors.textColor }]}>{style.name}</Text>
          <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
            {style.subject ? picture || copy('style_gradient') : copy('style_missing_class')}
          </Text>
        </View>
        {style.subject && <AppSwitch value={style.enabled !== false} themeColors={themeColors}
          accessibilityLabel={style.name} onValueChange={enabled => toggle(index, enabled)} />}
      </View>;
    })}
    {row.hint && <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.dangerColor }]}>
      {copy(row.hint)}
    </Text>}
  </>;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, alignItems: 'center' },
  grow: { flex: 1, minWidth: 0 },
  field: { minHeight: 44, borderRadius: SPACE.sm, paddingHorizontal: SPACE.sm },
  style: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: 48 },
  preview: {
    width: 56, height: 32, borderRadius: RADIUS.small, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
