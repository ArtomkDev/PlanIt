import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated, KeyboardAvoidingView, Platform, useWindowDimensions } from 'react-native';
import { useFocusEffect, useNavigation, usePreventRemove, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ShareNetwork } from 'phosphor-react-native';
import { useScheduleActions, useScheduleData, useScheduleLayout } from '../../../context/ScheduleProvider';
import { useAppDialog } from '../../../context/AppDialogContext';
import themes from '../../../config/themes';
import { t } from '../../../utils/i18n';
import { DEFAULT_SCHEDULE_NAME_KEY, getScheduleDisplayName, isDefaultScheduleName } from '../../../utils/scheduleDisplay';
import SettingsHeader from '../../../components/ui/SettingsHeader';
import ScheduleIdentityEditor from '../../../components/ScheduleIdentityEditor';
import ScheduleCycleEditor from '../../../components/ScheduleCycleEditor';
import SchedulePreferencesEditor from '../../../components/SchedulePreferencesEditor';
import ScheduleTimeEditor from '../../../components/ScheduleTimeEditor';
import IconButton from '../../../components/ui/IconButton';
import useSettingsScreenEnter from '../../../hooks/useSettingsScreenEnter';
import { generateId } from '../../../utils/idGenerator';
import { resolveScheduleColor } from '../../../utils/scheduleColors';
import { normalizeScheduleReminder } from '../../../utils/reminderSettings';
import { getTaskAutoLinkMode } from '../../../utils/taskLessonLinking';
import { getLastMondayISODate, normalizeScheduleRepeat, normalizeScheduleTiming, buildScheduleSlots, createScheduleTimingDraft, findScheduleTimingConflict } from '../../../utils/scheduleTime';
import { reconcileScheduleRepeat } from '../../../utils/lessonRecurrence';
import { getSettingsColumnStyle, getSettingsHeaderHeight, getTabBarHeight, SPLIT_GAP } from '../../../config/layoutMetrics';
import { useSettingsPresentation } from '../../../layouts/SettingsPresentationContext';

export default function ScheduleEditorScreen({ route: propsRoute, onFinish }) {
  const navigation = useNavigation();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const params = route.params || propsRoute?.params || {};
  const { scheduleId, isInitialSetup, isNew } = params;
  const { global, schedules, schedule: currentActiveSchedule, lang } = useScheduleData();
  const dialog = useAppDialog();
  const { setData, setGlobalDraft, addSchedule } = useScheduleActions();
  const { tabBarHeight } = useScheduleLayout();
  const { embedded, dialog: settingsDialog, split, registerLeaveGuard, registerUnsavedChanges, warnUnsavedChanges } = useSettingsPresentation();
  const { width: windowWidth } = useWindowDimensions();
  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const targetSchedule = useMemo(() => isNew ? null
    : schedules.find(s => s.id === scheduleId) || currentActiveSchedule,
  [schedules, scheduleId, currentActiveSchedule, isNew]);
  const [localData, setLocalData] = useState(() => ({
    id: targetSchedule?.id || generateId(),
    name: isDefaultScheduleName(targetSchedule?.name) ? '' : targetSchedule?.name || '',
    icon: targetSchedule?.icon || null,
    color: resolveScheduleColor(targetSchedule, themeColors.accentColor),
    repeat: String(normalizeScheduleRepeat(targetSchedule?.repeat)),
    ...createScheduleTimingDraft(targetSchedule),
    starting_week: targetSchedule?.starting_week || getLastMondayISODate(),
    reminder: normalizeScheduleReminder(targetSchedule?.reminder),
    taskAutoLinkMode: getTaskAutoLinkMode(targetSchedule),
  }));
  const initialDraft = useRef(JSON.stringify(localData));
  const discardConfirmed = useRef(false);
  const saveStarted = useRef(false);
  const [isSaved, setIsSaved] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const enterStyle = useSettingsScreenEnter();
  const hasUnsavedChanges = JSON.stringify(localData) !== initialDraft.current;
  // The settings dialog saves or resets edits from its changes bar; creating a schedule keeps its own button.
  const usesChangesBar = !!settingsDialog && !isNew && !isInitialSetup;
  const changeActions = useRef(null);
  if (!hasUnsavedChanges) discardConfirmed.current = false;
  const confirmDiscard = useCallback(() => dialog.confirm({
    title: t('common.discard_title', lang),
    message: t('common.discard_desc', lang),
    confirmLabel: t('common.discard', lang),
    destructive: true,
  }), [dialog, lang]);
  usePreventRemove(hasUnsavedChanges && !isSaved, async ({ data }) => {
    if (usesChangesBar) {
      warnUnsavedChanges();
      return;
    }
    if (discardConfirmed.current || await confirmDiscard()) navigation.dispatch(data.action);
  });
  useFocusEffect(useCallback(() => {
    if (!embedded || !hasUnsavedChanges || isSaved) return undefined;
    if (usesChangesBar) {
      return registerUnsavedChanges({ save: () => changeActions.current.save(), reset: () => changeActions.current.reset() });
    }
    return registerLeaveGuard(async () => {
      if (!(await confirmDiscard())) return false;
      discardConfirmed.current = true;
      setLocalData(JSON.parse(initialDraft.current));
      return true;
    });
  }, [confirmDiscard, embedded, hasUnsavedChanges, isSaved, registerLeaveGuard, registerUnsavedChanges, usesChangesBar]));
  useEffect(() => {
    if (!isSaved) return;
    if (usesChangesBar || (embedded && route.name === 'SettingsOverview')) {
      initialDraft.current = JSON.stringify(localData);
      saveStarted.current = false;
      setIsSaved(false);
    } else if (isInitialSetup && onFinish) onFinish();
    else if (navigation.canGoBack()) navigation.goBack();
  }, [embedded, isSaved, isInitialSetup, localData, onFinish, navigation, route.name, usesChangesBar]);

  const scrollY = useRef(new Animated.Value(0)).current;
  const headerHeight = getSettingsHeaderHeight(insets.top);
  const bottomBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const handleFinalSave = () => {
    if (saveStarted.current) return;
    const finalName = localData.name?.trim() || t(DEFAULT_SCHEDULE_NAME_KEY, lang);
    const finalRepeat = normalizeScheduleRepeat(localData.repeat);
    const finalBreaks = localData.breaks.map(Number);

    const scheduleData = { 
      ...normalizeScheduleTiming(targetSchedule),
      ...localData, 
      name: finalName, 
      repeat: finalRepeat,
      duration: Number(localData.slotDurations[0]),
      slotDurations: localData.slotDurations.map(Number),
      breaks: finalBreaks
    };
    if (!localData.icon) delete scheduleData.icon;
    const slots = buildScheduleSlots(localData.start_time, localData.duration, localData.breaks, localData.slotDurations);
    if (slots.length === 0) {
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.invalid', lang) });
      return;
    }
    const exceedsDay = (scheduleData.schedule || []).some((day) => Object.values(day || {}).some((lessons) =>
      Array.isArray(lessons) && lessons.some((lesson) => lesson?.timeMode === 'slot' && !slots.some((slot) => slot.number === lesson.slotNumber))));
    if (exceedsDay) {
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('schedule.lesson_editor.slots_outside_day', lang) });
      return;
    }
    const conflict = findScheduleTimingConflict(targetSchedule, scheduleData);
    if (conflict) {
      const day = new Date(2024, 0, 1 + conflict.dayIndex).toLocaleDateString(lang, { weekday: 'long' });
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.conflict', lang, { ...conflict, day }) });
      return;
    }
    const reconciledSchedule = reconcileScheduleRepeat(
      scheduleData,
      targetSchedule?.repeat ?? finalRepeat,
    );

    saveStarted.current = true;
    if (isNew) {
      addSchedule(reconciledSchedule);
      setGlobalDraft(prev => ({ ...prev, currentScheduleId: reconciledSchedule.id }));
    } else {
      setData(prev => {
        if (!prev) return prev;
        const nextSchedules = prev.schedules.map(s => 
          s.id === reconciledSchedule.id
            ? { ...s, ...reconciledSchedule, lastModified: Date.now() }
            : s
        );
        return { ...prev, schedules: nextSchedules };
      });
      setGlobalDraft(prev => prev);
    }
    
    setIsSaved(true);
  };
  changeActions.current = { save: handleFinalSave, reset: () => setLocalData(JSON.parse(initialDraft.current)) };

  const minimumSlots = useMemo(() => Math.max(1, ...(normalizeScheduleTiming(targetSchedule)?.schedule || []).flatMap(day =>
    Object.values(day || {}).flatMap(lessons => Array.isArray(lessons) ? lessons.map(lesson => lesson?.timeMode === 'slot' ? lesson.slotNumber : 0) : []))), [targetSchedule]);

  const displayTitle = isNew ? t('settings.schedule_switcher.add_new', lang)
    : embedded && route.name === 'SettingsOverview' ? t('settings.layer.current_schedule', lang)
    : getScheduleDisplayName(targetSchedule, lang, t('settings.schedule_editor.edit_schedule', lang));
  const nestedSchedule = route.name === 'ScheduleEditorScreen' && (isNew || scheduleId);
  const editorProps = { value: localData, onChange: setLocalData, themeColors, lang };
  const saveButton = (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={isInitialSetup ? t('common.done', lang) : t('common.save', lang)}
      onPress={handleFinalSave} style={styles.saveButton}>
      <Text style={[styles.saveLabel, { color: themeColors.accentTextColor }]}>{t(isInitialSetup ? 'common.done' : 'common.save', lang)}</Text>
    </TouchableOpacity>
  );
  // The saved schedule is what gets shared; a new one has nothing to share yet.
  const shareButton = !isNew && !isInitialSetup && targetSchedule && (
    <IconButton icon={ShareNetwork} themeColors={themeColors} accessibilityLabel={t('common.share', lang)}
      iconColor={themeColors.accentTextColor} onPress={() => setShareVisible(true)} />
  );
  // The sharing dialog and its export code load when it is first opened.
  const ShareScheduleModal = shareVisible ? require('../../../components/modals/ShareScheduleModal').default : null;
  const headerButton = shareButton || !usesChangesBar ? (
    <View style={styles.headerButtons}>
      {shareButton}
      {!usesChangesBar && saveButton}
    </View>
  ) : undefined;
  return (
    <Animated.View style={[styles.container, { backgroundColor: themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right }, enterStyle]}>
      <KeyboardAvoidingView style={styles.container} behavior="padding" enabled={Platform.OS === 'ios'}>
        <SettingsHeader title={displayTitle} scrollY={scrollY} showBackButton={!isInitialSetup}
          embedded={embedded} rightButton={headerButton} contentMaxWidth={getSettingsColumnStyle(split, windowWidth).maxWidth}
          parentTitle={nestedSchedule ? t('settings.layer.schedules', lang) : undefined}
          onBack={embedded && nestedSchedule ? () => navigation.popTo('ScheduleSwitcher') : undefined} />
        <Animated.ScrollView
          style={Platform.OS === 'web' && !embedded && {
            '--planit-scrollbar-top': `${headerHeight}px`,
            '--planit-scrollbar-bottom': `${bottomBarHeight}px`,
          }}
          contentContainerStyle={[styles.content, getSettingsColumnStyle(split, windowWidth), split && styles.split, {
            paddingTop: embedded ? 20 : headerHeight + 20,
            paddingBottom: usesChangesBar && hasUnsavedChanges ? 104 : embedded ? 24 : bottomBarHeight + 24,
          }]}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: Platform.OS !== 'web' })}
          scrollEventThrottle={16} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}>
          <View style={split && styles.column}>
            <ScheduleIdentityEditor {...editorProps} />
            <ScheduleCycleEditor {...editorProps} />
            {split && <SchedulePreferencesEditor {...editorProps} notificationPreferences={global?.notificationPreferences} />}
          </View>
          <View style={split && styles.column}>
            <ScheduleTimeEditor {...editorProps} mode={mode} minimumSlots={minimumSlots} dense={split}
              title={t('settings.sections.time_management', lang)} />
            {!split && <SchedulePreferencesEditor {...editorProps} notificationPreferences={global?.notificationPreferences} />}
          </View>
        </Animated.ScrollView>
      </KeyboardAvoidingView>
      {!!ShareScheduleModal && <ShareScheduleModal visible={shareVisible} onClose={() => setShareVisible(false)} scheduleToShare={targetSchedule} />}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 16 },
  split: { flexDirection: 'row', alignItems: 'flex-start', gap: SPLIT_GAP },
  column: { flex: 1, minWidth: 0 },
  headerButtons: { flexDirection: 'row', alignItems: 'center' },
  saveButton: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 6, justifyContent: 'center' },
  saveLabel: { fontSize: 17, fontWeight: '600' },
});
