import React, { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LIVE_EDIT_PERMISSIONS, canEditLiveSchedule, validEditPermissions } from '../../../functions/src/livePermissions.cjs';
import { getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from '../../config/layoutMetrics';
import { SHEET_HEADER, SPACE, SURFACE, TYPE } from '../../config/uiTokens';
import { useAppDialog } from '../../context/AppDialogContext';
import { t } from '../../utils/i18n';
import AccountAvatar from '../ui/AccountAvatar';
import AppButton from '../ui/AppButton';
import AppSwitch from '../ui/AppSwitch';
import BottomSheet, { SheetScrollView } from '../ui/BottomSheet';
import CloseButton from '../ui/CloseButton';
import SettingsGroup from '../ui/SettingsKit/SettingsGroup';
import SettingsRow from '../ui/SettingsKit/SettingsRow';
import { collaborationError } from './LiveScheduleHistory';

const defaultPermissions = ['addClass', 'updateClass', 'changeTime'];

export default function LiveEditPermissions({ member, stale, onSave, onClose, themeColors, lang }) {
  const dialog = useAppDialog();
  const insets = useSafeAreaInsets();
  const editor = member.editAccess === 'editor';
  const name = [member.displayName, member.publicId].filter(Boolean).join(' · ');
  const copy = (key, params) => t('share.collaboration.' + key, lang, params);
  const [selected, setSelected] = useState(() => editor
    ? LIVE_EDIT_PERMISSIONS.filter(key => canEditLiveSchedule(member, key)) : defaultPermissions);
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState(null);
  const pending = useRef(false);
  useLayoutEffect(() => () => { pending.current = false; }, [stale]);
  const locked = stale || !!saving;
  const changed = !editor || LIVE_EDIT_PERMISSIONS.some(key => selected.includes(key) !== canEditLiveSchedule(member, key));
  const canSave = !locked && changed && validEditPermissions(selected);
  const toggle = key => {
    setError(null);
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(key)) {
        next.delete(key);
        if (key === 'history') {
          next.delete('createBackup');
          next.delete('undoEdit');
        }
      } else next.add(key);
      return LIVE_EDIT_PERMISSIONS.filter(permission => next.has(permission));
    });
  };
  const save = async action => {
    const revoke = action === 'revokeEdit';
    if (pending.current || locked || (revoke ? !editor : !canSave)) return;
    pending.current = true;
    try {
      if (revoke && !await dialog.confirm({
        title: copy('revokeEditTitle', { name }), message: copy('revokeEditHint'),
        confirmLabel: copy('revokeEdit'), destructive: true,
      })) return;
      if (!pending.current) return;
      setError(null);
      setSaving(action);
      await onSave(action, revoke ? undefined : selected);
      onClose();
    } catch (reason) {
      setError(collaborationError(reason));
    } finally {
      pending.current = false;
      setSaving(null);
    }
  };
  const row = (key, hint) => {
    const checked = selected.includes(key);
    const disabled = locked || (['createBackup', 'undoEdit'].includes(key) && !selected.includes('history'));
    return <SettingsRow themeColors={themeColors} label={copy('permissions.' + key)} desc={hint} accessibilityHint={hint}
      accessibilityRole="switch" accessibilityState={{ checked, disabled }} disabled={disabled}
      onPress={() => toggle(key)} showCaret={false} rightContentPointerEvents="none"
      rightContent={<AppSwitch themeColors={themeColors} value={checked} interactive={false} disabled={disabled} />} />;
  };
  const message = stale ? copy('access_changed') : error ? t(error, lang) : !selected.length && copy('select_permission');
  return <BottomSheet visible onClose={onClose} onRequestClose={saving ? () => {} : undefined}
    snapPoints={[SHEET_HANDLE_HEIGHT + (editor ? 764 : 700) + insets.bottom]} maxWidth={SURFACE.dialogWidth.md}
    backgroundColor={themeColors.backgroundColor} handleColor={themeColors.textColor3}
    accessibilityLabel={copy('permissions_title') + ' · ' + name} closeAccessibilityLabel={t('common.close', lang)}
    header={<View style={[SHEET_HEADER.row, styles.header]}>
      <AccountAvatar name={member.displayName} photoURL={member.photoURL} size={40} themeColors={themeColors} />
      <View style={styles.grow}>
        <Text accessibilityRole="header" style={[SHEET_HEADER.iosTitle, { color: themeColors.textColor }]}>{copy('permissions_title')}</Text>
        <Text numberOfLines={2} style={[TYPE.body, { color: themeColors.textColor2 }]}>{name}</Text>
      </View>
      <CloseButton themeColors={themeColors} onPress={onClose} disabled={!!saving} showEscHint />
    </View>}>
    <SheetScrollView style={styles.grow} contentContainerStyle={styles.content}>
      <SettingsGroup title={copy('class_permissions')} themeColors={themeColors}>
        {row('addClass')}
        {row('updateClass')}
        {row('changeTime')}
        {row('deleteClass', copy('protected_hint'))}
      </SettingsGroup>
      <SettingsGroup title={copy('history')} themeColors={themeColors}>
        {row('history', copy('history_hint'))}
        {row('createBackup')}
        {row('undoEdit')}
      </SettingsGroup>
      {editor && <AppButton themeColors={themeColors} label={copy('revokeEdit')} variant="dangerSoft" fullWidth
        disabled={locked} loading={saving === 'revokeEdit'} onPress={() => save('revokeEdit')} />}
    </SheetScrollView>
    <View style={[styles.footer, { borderTopColor: themeColors.borderColor, paddingBottom: getSafeBottomPadding(insets.bottom) }]}>
      {!saving && !!message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={[TYPE.body, { color: themeColors.dangerColor }]}>{message}</Text>}
      {stale && !saving ? <AppButton themeColors={themeColors} fullWidth label={t('common.close', lang)} onPress={onClose} />
        : <AppButton themeColors={themeColors} fullWidth label={editor ? t('common.save', lang) : copy('grantEdit')}
          disabled={!canSave} loading={saving === 'setEditPermissions'} onPress={() => save('setEditPermissions')} />}
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  header: { padding: SPACE.lg },
  grow: { flex: 1, minHeight: 0, minWidth: 0 },
  content: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.lg },
  footer: { padding: SPACE.lg, gap: SPACE.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
