import React, { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarBlank, Copy, DownloadSimple, PencilSimple, Trash } from 'phosphor-react-native';
import { useScheduleActions, useScheduleData, useScheduleLayout } from '../../../context/ScheduleProvider';
import { useAppDialog } from '../../../context/AppDialogContext';
import { useSettingsPresentation } from '../../../layouts/SettingsPresentationContext';
import useAppTheme from '../../../hooks/useAppTheme';
import SettingsHeader from '../../../components/ui/SettingsHeader';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import AppSwitch from '../../../components/ui/AppSwitch';
import ScheduleIcon from '../../../components/ScheduleIcon';
import LiveScheduleBadge from '../../../components/schedule/LiveScheduleBadge';
import LiveScheduleHistory, { collaborationError } from '../../../components/schedule/LiveScheduleHistory';
import { changeLiveSchedule } from '../../../services/liveScheduleService';
import { t } from '../../../utils/i18n';
import { triggerHaptic } from '../../../utils/haptics';
import { getScheduleListLabels } from '../../../utils/scheduleDisplay';
import { resolveScheduleColor, scheduleColorWithAlpha } from '../../../utils/scheduleColors';
import { getSettingsColumnStyle, getSettingsHeaderHeight, getTabBarHeight } from '../../../config/layoutMetrics';
import { LIVE_EDIT_PERMISSIONS, canEditLiveSchedule } from '../../../../functions/src/livePermissions.cjs';

export default function LiveScheduleSettings({ schedule, headerProps }) {
  const navigation = useNavigation();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { lang, user } = useScheduleData();
  const { copyLiveSchedule, followSchedule, unfollowSchedule } = useScheduleActions();
  const { tabBarHeight } = useScheduleLayout();
  const { embedded } = useSettingsPresentation();
  const { colors: themeColors } = useAppTheme();
  const dialog = useAppDialog();
  const [busy, setBusy] = useState(null);
  const [sent, setSent] = useState(null);
  const [showPermissions, setShowPermissions] = useState(false);
  const busyRef = useRef(false);
  const { name } = getScheduleListLabels(schedule, lang);
  const color = resolveScheduleColor(schedule, themeColors.accentColor);
  const loaded = !!schedule.version;
  const editor = schedule.editAccess === 'editor';
  const requestKey = user?.uid + ':' + schedule.liveCode + ':' + schedule.version;
  const requested = schedule.editAccess === 'requested' || sent === requestKey;

  const run = async (action, operation) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(action);
    try {
      await operation();
    } catch (error) {
      triggerHaptic('error');
      const message = action === 'requestEdit' ? collaborationError(error, action) : 'common.action_failed';
      dialog.alert({ title: t('common.error', lang), message: t(message, lang) });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const requestEdit = () => run('requestEdit', async () => {
    await changeLiveSchedule(user.uid, { action: 'requestEdit', code: schedule.liveCode });
    setSent(requestKey);
  });

  // The copy becomes the current schedule, so this page turns into its editor.
  const saveCopy = () => run('copy', async () => {
    const copy = await copyLiveSchedule(schedule.id);
    if (!copy) return;
    triggerHaptic('success');
    if (route.params?.scheduleId) navigation.setParams({ scheduleId: copy.id });
  });

  const toggleTasks = () => run('tasks', () => followSchedule(schedule.liveCode, !schedule.includeTasks, { select: false }));

  const unfollow = async () => {
    if (busyRef.current) return;
    const confirmed = await dialog.confirm({
      title: t('share.unfollow', lang),
      message: t('share.unfollow_confirm', lang, { name }),
      confirmLabel: t('share.unfollow', lang),
      destructive: true,
    });
    if (!confirmed) return;
    await run('unfollow', async () => {
      await unfollowSchedule(schedule.id);
      triggerHaptic('success');
      // A stacked editor is replaced so going back cannot land on the schedule that is gone.
      if (route.name === 'ScheduleEditorScreen') navigation.popTo('ScheduleSwitcher');
      else navigation.navigate('ScheduleSwitcher');
    });
  };

  const headerHeight = getSettingsHeaderHeight(insets.top);
  return (
    <View style={[styles.container, { backgroundColor: themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <SettingsHeader {...headerProps} embedded={embedded} showBackButton />
      <ScrollView contentContainerStyle={[styles.content, getSettingsColumnStyle(false, windowWidth), {
        paddingTop: embedded ? 20 : headerHeight + 20,
        paddingBottom: embedded ? 24 : getTabBarHeight(tabBarHeight, insets.bottom) + 24,
      }]}>
        <View style={[styles.card, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}>
          <ScheduleIcon icon={schedule.icon} name={name} size={46} color={color} backgroundColor={scheduleColorWithAlpha(color, 0.13)} />
          <View style={styles.cardText}>
            <Text style={[styles.name, { color: themeColors.textColor }]}>{name}</Text>
            <View style={styles.liveMeta}>
              <LiveScheduleBadge lang={lang} themeColors={themeColors} />
              <Text style={[styles.metadata, { color: themeColors.textColor2 }]}>
                {t(editor ? 'share.collaboration.editor' : 'share.read_only', lang)}
              </Text>
            </View>
          </View>
        </View>
        <Text style={[styles.hint, { color: themeColors.textColor2 }]}>
          {t(editor ? 'share.collaboration.editor_hint' : 'share.collaboration.request_hint', lang)}
        </Text>
        {editor && <SettingsGroup themeColors={themeColors}>
          <SettingsRow icon={PencilSimple} themeColors={themeColors} label={t('share.collaboration.your_permissions', lang)}
            accessibilityState={{ expanded: showPermissions }} onPress={() => setShowPermissions(!showPermissions)} />
          {showPermissions && LIVE_EDIT_PERMISSIONS.filter(key => canEditLiveSchedule(schedule, key)).map(key =>
            <SettingsRow key={key} themeColors={themeColors} showCaret={false} label={t('share.collaboration.permissions.' + key, lang)} />)}
        </SettingsGroup>}
        {user?.uid && canEditLiveSchedule(schedule, 'history') && <LiveScheduleHistory
          key={user.uid + schedule.liveCode} uid={user.uid} code={schedule.liveCode} lang={lang} themeColors={themeColors}
          canCreate={canEditLiveSchedule(schedule, 'createBackup')} canUndo={canEditLiveSchedule(schedule, 'undoEdit')} />}
        <SettingsGroup themeColors={themeColors}>
          {!editor && <SettingsRow icon={PencilSimple} themeColors={themeColors} showCaret={false}
            label={t(requested ? 'share.collaboration.pending' : 'share.collaboration.requestEdit', lang)}
            disabled={!!busy || !user?.uid} loading={busy === 'requestEdit'} onPress={requested ? undefined : requestEdit} />}
          <SettingsRow icon={Copy} label={t('settings.schedule_switcher.create_copy', lang)} themeColors={themeColors}
            showCaret={false} disabled={!!busy || !loaded} loading={busy === 'copy'} onPress={saveCopy} />
          {schedule.allowTasks && <SettingsRow icon={DownloadSimple} themeColors={themeColors}
            label={t('share.follow_tasks', lang)} showCaret={false} disabled={!!busy} loading={busy === 'tasks'}
            accessibilityRole="switch" accessibilityState={{ checked: !!schedule.includeTasks, disabled: !!busy }}
            aria-checked={!!schedule.includeTasks} rightContentPointerEvents="none" onPress={toggleTasks}
            rightContent={<AppSwitch interactive={false} themeColors={themeColors} disabled={!!busy} value={!!schedule.includeTasks} />} />}
          <SettingsRow icon={CalendarBlank} label={t('settings.layer.schedules', lang)} themeColors={themeColors}
            disabled={!!busy} onPress={() => navigation.navigate('ScheduleSwitcher')} />
        </SettingsGroup>
        <SettingsGroup themeColors={themeColors}>
          <SettingsRow icon={Trash} label={t('share.unfollow', lang)} danger themeColors={themeColors}
            showCaret={false} disabled={!!busy} loading={busy === 'unfollow'} onPress={unfollow} />
        </SettingsGroup>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 16 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderWidth: 1.5, borderRadius: 18 },
  cardText: { flex: 1, minWidth: 0, gap: 4 },
  name: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  liveMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  metadata: { fontSize: 13, lineHeight: 19 },
  hint: { fontSize: 15, lineHeight: 21, marginTop: 12, marginBottom: 8, paddingHorizontal: 4 },
});
