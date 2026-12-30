import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { CalendarPlus, CheckSquare, X } from 'phosphor-react-native';
import { getAttachmentIcon } from '../../../../components/attachments/attachmentIcon';
import AppButton from '../../../../components/ui/AppButton';
import IconButton from '../../../../components/ui/IconButton';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { t } from '../../../../utils/i18n';
import { classAppearance, classIcon, classIconProps } from './AssistantClassIcon';

export function FileChip({ name, mimeType, preview, label = name, selected, disabled, onPress, onRemove, removeLabel, themeColors }) {
  const [failedPreview, setFailedPreview] = useState(null);
  const showPreview = preview !== failedPreview && typeof preview === 'string' && preview.startsWith('data:image/jpeg;base64,');
  const Icon = getAttachmentIcon(mimeType);
  const content = <>
    {showPreview
      ? <Image source={{ uri: preview }} style={styles.thumbnail} accessible={false} onError={() => setFailedPreview(preview)} />
      : <Icon size={16} color={themeColors.accentTextColor} />}
    <Text numberOfLines={1} style={[TYPE.caption, styles.chipText, { color: themeColors.textColor }]}>{label}</Text>
  </>;
  return <View style={[styles.chip, { backgroundColor: selected ? themeColors.accentSoft : themeColors.backgroundColor,
    borderColor: themeColors.borderColor }, !onRemove && styles.plain]}>
    {onPress ? <Pressable style={styles.chipLabel} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ expanded: !!selected }} onPress={onPress}>{content}</Pressable>
      : <View style={styles.chipLabel}>{content}</View>}
    {onRemove && <IconButton themeColors={themeColors} icon={X} iconSize={14} color={themeColors.textColor2}
      accessibilityLabel={removeLabel} tooltip={removeLabel} disabled={disabled} onPress={onRemove} />}
  </View>;
}

export function FileChips({ ids, files, lang, themeColors, onDetach }) {
  const attached = ids?.map(id => files.find(file => file.id === id)).filter(Boolean);
  if (!attached?.length) return null;
  return <View style={styles.chips}>
    {attached.map(file => <FileChip key={file.id} name={file.name} mimeType={file.file.mimeType}
      preview={file.file.imagePreview?.uri} themeColors={themeColors}
      removeLabel={t('task_assistant.file_detach', lang, { name: file.name })}
      onRemove={onDetach && (() => onDetach(file.id))} />)}
  </View>;
}

export function AttachClassDraft({ row, schedule, files, lang, themeColors, update, remove }) {
  const [choosing, setChoosing] = useState(!row.subject);
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  return <>
    <View style={styles.line}>
      <Text style={[TYPE.subtitle, styles.grow, { color: themeColors.textColor }]}>{copy('attach_class')}</Text>
      {remove}
    </View>
    <FileChips ids={row.files} {...{ files, lang, themeColors }}
      onDetach={id => update({ files: row.files.filter(item => item !== id) })} />
    <SettingsRow themeColors={themeColors} {...classIconProps(classAppearance(row.subject, schedule), themeColors)}
      label={row.subject?.name || t('common.subject', lang)} value={t('common.change', lang)}
      accessibilityState={{ expanded: choosing }} onPress={() => setChoosing(!choosing)} />
    {choosing && <View style={styles.line}>
      {schedule.subjects?.map(item => <AppButton key={item.id} themeColors={themeColors} label={item.name}
        variant={item.id === row.subjectId ? 'primary' : 'tinted'} icon={classIcon(item)}
        onPress={() => { update({ subjectId: item.id }); setChoosing(false); }} />)}
    </View>}
    {row.hint ? <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.dangerColor }]}>{copy(row.hint)}</Text>
      : row.subject && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
        {copy('attach_class_hint', { name: row.subject.name })}
      </Text>}
  </>;
}

// A file the reply did not place: the user decides where it goes.
export function UnsortedFile({ file, canImport, canPlace, importFailed, lang, themeColors, onImport, onTask, onClass, onDiscard }) {
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  const secondary = [TYPE.caption, { color: themeColors.textColor2 }];
  const suggestSchedule = canImport && (file.timetable || file.schedule);
  const summary = file.kind === 'image' && file.excerpt == null && !suggestSchedule
    ? copy('photo_no_text') : file.summary || copy('file_unknown');
  const createSchedule = canImport && <AppButton themeColors={themeColors} variant={suggestSchedule ? 'primary' : 'ghost'}
    icon={CalendarPlus} label={copy('create_schedule')} style={styles.action} onPress={onImport} />;
  return <View style={[styles.card, { backgroundColor: themeColors.backgroundColor2 }]}>
    <FileChip name={file.name} mimeType={file.file.mimeType} preview={file.file.imagePreview?.uri} themeColors={themeColors} />
    <Text style={[TYPE.body, { color: themeColors.textColor }]}>{summary}</Text>
    <Text style={secondary}>{copy(suggestSchedule ? 'schedule_suggestion' : 'file_unsorted')}</Text>
    {importFailed && <Text accessibilityRole="alert" style={[TYPE.caption, { color: themeColors.dangerColor }]}>
      {copy('import_failed')}
    </Text>}
    <View style={styles.line}>
      {suggestSchedule && createSchedule}
      <AppButton themeColors={themeColors} variant="tinted" icon={CheckSquare} label={copy('file_new_task')}
        style={styles.action} disabled={!canPlace} onPress={onTask} />
      {onClass && <AppButton themeColors={themeColors} variant="tinted" label={copy('file_to_class')} style={styles.action}
        disabled={!canPlace} onPress={onClass} />}
      {!suggestSchedule && createSchedule}
    </View>
    <AppButton themeColors={themeColors} variant="ghost" label={copy('file_discard')} style={styles.action} onPress={onDiscard} />
  </View>;
}

const styles = StyleSheet.create({
  card: { padding: SPACE.lg, gap: SPACE.sm, borderRadius: RADIUS.card },
  line: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, alignItems: 'center' },
  grow: { flex: 1, minWidth: 0 },
  action: { maxWidth: '100%' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs },
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth, paddingLeft: SPACE.sm },
  plain: { paddingRight: SPACE.sm },
  chipLabel: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, flexShrink: 1, minHeight: 36 },
  thumbnail: { width: 24, height: 24, borderRadius: RADIUS.small },
  chipText: { flexShrink: 1 },
});
