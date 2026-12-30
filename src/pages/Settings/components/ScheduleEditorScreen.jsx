import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated, Platform, useWindowDimensions } from 'react-native';
import { useFocusEffect, useNavigation, usePreventRemove, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Scan, ShareNetwork, Trash, UsersThree } from 'phosphor-react-native';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { useScheduleActions, useScheduleData, useScheduleLayout } from '../../../context/ScheduleProvider';
import { useAppDialog } from '../../../context/AppDialogContext';
import { triggerHaptic } from '../../../utils/haptics';
import themes from '../../../config/themes';
import { showScheduleRecognition } from '../../../config/scheduleRecognition';
import { t } from '../../../utils/i18n';
import { DEFAULT_SCHEDULE_NAME_KEY, getScheduleDisplayName, isDefaultScheduleName } from '../../../utils/scheduleDisplay';
import SettingsHeader from '../../../components/ui/SettingsHeader';
import ScheduleIdentityEditor from '../../../components/ScheduleIdentityEditor';
import ScheduleCycleEditor from '../../../components/ScheduleCycleEditor';
import SchedulePreferencesEditor from '../../../components/SchedulePreferencesEditor';
import ScheduleTimeEditor from '../../../components/ScheduleTimeEditor';
import AppButton from '../../../components/ui/AppButton';
import BlymLoader from '../../../components/ui/BlymLoader';
import IconButton from '../../../components/ui/IconButton';
import KeyboardAvoidingView from '../../../components/ui/KeyboardAvoidingView';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import LiveScheduleSettings from './LiveScheduleSettings';
import { getLiveShare } from '../../../services/liveScheduleService';
import useSettingsScreenEnter from '../../../hooks/useSettingsScreenEnter';
import { generateId } from '../../../utils/idGenerator';
import { resolveScheduleColor } from '../../../utils/scheduleColors';
import { normalizeReminder } from '../../../utils/reminderSettings';
import { getTaskAutoLinkMode, refreshScheduleTaskRefs } from '../../../utils/taskLessonLinking';
import {
  getLastMondayISODate, normalizeScheduleRepeat, normalizeScheduleTiming, buildScheduleSlots,
  createScheduleTimingDraft, findScheduleTimingConflict, formatScheduleConflictDay,
} from '../../../utils/scheduleTime';
import { reconcileScheduleRepeat } from '../../../utils/lessonRecurrence';
import { deleteLessonsAfterSlot } from '../../../utils/scheduleDeletion';
import { hasScheduleDataChanged } from '../../../utils/scheduleDataFingerprint';
import { getSettingsColumnStyle, getSettingsHeaderHeight, getTabBarHeight, SPLIT_GAP } from '../../../config/layoutMetrics';
import { useSettingsPresentation } from '../../../layouts/SettingsPresentationContext';

const STICKY_GAP = 12;

function getSlotUsage(schedule) {
  const classes = new Map();
  const collect = (day, lessons) => {
    if (!Array.isArray(lessons)) return;
    for (const lesson of lessons) {
      if (lesson?.timeMode !== 'slot') continue;
      if (!classes.has(lesson.slotNumber)) classes.set(lesson.slotNumber, []);
      classes.get(lesson.slotNumber).push({ day, lesson });
    }
  };
  for (const [index, day] of (schedule?.schedule || []).entries()) {
    for (const [key, lessons] of Object.entries(day || {})) {
      if (/^week\d+$/.test(key)) collect(`${index}:${key}`, lessons);
    }
  }
  if (Array.isArray(schedule?.dateLessons)) {
    for (const entry of schedule.dateLessons) collect(entry?.date, entry?.lessons);
  }
  const counts = Object.fromEntries(Array.from(classes, ([slot, lessons]) => [slot, lessons.length]));
  return { classes, counts };
}

function LiveAccessSection({ uid, scheduleId, published, sharing, onPublish, lang, themeColors }) {
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const open = expanded && !sharing;

  useFocusEffect(useCallback(() => {
    if (!open) return;
    let current = true;
    getLiveShare(uid, scheduleId).then(
      share => { if (current) setResult({ share }); },
      () => { if (current) setResult({ error: true }); },
    );
    return () => { current = false; setResult(null); };
  }, [uid, scheduleId, open, published, attempt]));

  const share = result?.share;
  const LiveScheduleMembers = open && share ? require('../../../components/schedule/LiveScheduleMembers').default : null;
  return <>
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow icon={UsersThree} label={t('share.live_access', lang)} themeColors={themeColors}
        value={published ? t('share.sharing_live', lang) : undefined}
        accessibilityState={{ expanded }} loading={open && !result} onPress={() => setExpanded(!expanded)} />
      {open && result?.error && <SettingsRow label={t('common.retry', lang)} desc={t('share.manager_load_failed', lang)}
        accessibilityHint={t('share.manager_load_failed', lang)} themeColors={themeColors} showCaret={false}
        onPress={() => setAttempt(value => value + 1)} />}
      {open && share === null && <SettingsRow icon={ShareNetwork} themeColors={themeColors}
        label={t('share.publish_live', lang)} desc={t('share.live_not_shared', lang)} onPress={onPublish} />}
    </SettingsGroup>
    {LiveScheduleMembers && <LiveScheduleMembers key={share.code} uid={uid} scheduleId={scheduleId} code={share.code}
      filesEnabled={share.fileTermsVersion === 1} requireSignIn={share.requireSignIn} requireApproval={share.requireApproval} lang={lang} themeColors={themeColors} />}
  </>;
}

export default function ScheduleEditorScreen({ route: propsRoute, onFinish }) {
  const navigation = useNavigation();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const params = route.params || propsRoute?.params || {};
  const { scheduleId, isInitialSetup, isNew, section } = params;
  const clock = useTimeFormat();
  const { global, schedules, schedule: currentActiveSchedule, publishedScheduleIds, isLoading, lang, user, guest } = useScheduleData();
  const dialog = useAppDialog();
  const { setData, setGlobalDraft, addSchedule, removeSchedule } = useScheduleActions();
  const { tabBarHeight } = useScheduleLayout();
  const { embedded, dialog: settingsDialog, split, registerLeaveGuard, registerUnsavedChanges, warnUnsavedChanges } = useSettingsPresentation();
  const { width: windowWidth } = useWindowDimensions();
  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const routeSchedule = useMemo(() => {
    if (isNew) return null;
    if (scheduleId) return schedules.find(s => s.id === scheduleId) || null;
    return currentActiveSchedule;
  }, [schedules, scheduleId, currentActiveSchedule, isNew]);
  const buildDraft = useCallback((scheduleObj) => ({
    id: scheduleObj?.id || generateId(),
    name: isDefaultScheduleName(scheduleObj?.name) ? '' : scheduleObj?.name || '',
    icon: scheduleObj?.icon || null,
    color: resolveScheduleColor(scheduleObj, themeColors.accentColor),
    repeat: String(normalizeScheduleRepeat(scheduleObj?.repeat)),
    ...createScheduleTimingDraft(scheduleObj),
    starting_week: scheduleObj?.starting_week || getLastMondayISODate(),
    reminder: normalizeReminder(scheduleObj?.reminder),
    taskAutoLinkMode: getTaskAutoLinkMode(scheduleObj),
  }), [themeColors.accentColor]);
  const [localData, setLocalData] = useState(() => buildDraft(routeSchedule));
  const initialDraft = useRef(JSON.stringify(localData));
  const loadedRouteTargetKey = useRef(isNew ? '__new__' : (routeSchedule?.id || null));
  const discardConfirmed = useRef(false);
  const saveStarted = useRef(false);
  const [isSaved, setIsSaved] = useState(false);
  const [shareMethod, setShareMethod] = useState(null);
  const [recognizing, setRecognizing] = useState(false);
  const [removedId, setRemovedId] = useState(null);
  const enterStyle = useSettingsScreenEnter();
  const hasUnsavedChanges = JSON.stringify(localData) !== initialDraft.current;
  // A sync or a notification can switch the active schedule while this draft is open.
  const targetSchedule = !isNew && !scheduleId && hasUnsavedChanges && routeSchedule?.id !== localData.id
    ? schedules.find(item => item.id === localData.id)
    : routeSchedule;
  useEffect(() => { setShareMethod(null); }, [targetSchedule?.id, user?.uid]);
  const normalizedSchedule = useMemo(() => normalizeScheduleTiming(targetSchedule), [targetSchedule]);
  const slotUsage = useMemo(() => getSlotUsage(normalizedSchedule), [normalizedSchedule]);
  const confirmedRemovals = useRef(new Map());
  useEffect(() => {
    if (!hasUnsavedChanges) confirmedRemovals.current.clear();
  }, [hasUnsavedChanges, localData.id]);
  useEffect(() => {
    if (saveStarted.current) return;
    if (!isNew && !targetSchedule) return;
    const nextRouteKey = isNew ? '__new__' : (scheduleId || targetSchedule?.id || null);
    const switchedRouteTarget = nextRouteKey !== loadedRouteTargetKey.current;
    if (!switchedRouteTarget && (isNew || hasUnsavedChanges)) return;
    if (switchedRouteTarget && !scheduleId && hasUnsavedChanges) return;
    const nextDraft = buildDraft(targetSchedule);
    const serialized = JSON.stringify(nextDraft);
    if (!switchedRouteTarget && serialized === initialDraft.current) return;
    loadedRouteTargetKey.current = nextRouteKey;
    initialDraft.current = serialized;
    discardConfirmed.current = false;
    setLocalData(nextDraft);
  }, [buildDraft, hasUnsavedChanges, isNew, scheduleId, targetSchedule]);
  // The settings dialog saves or resets edits from its changes bar; creating a schedule keeps its own button.
  const usesChangesBar = !!settingsDialog && !isNew && !isInitialSetup;
  const changeActions = useRef(null);
  if (!hasUnsavedChanges) discardConfirmed.current = false;
  // Leaving with edits offers to save them, not only to drop them.
  const finalSaveRef = useRef(null);
  const askToLeave = useCallback(() => dialog.choose({
    title: t('common.unsaved_prompt', lang),
    message: t('common.discard_desc', lang),
    options: [
      { label: t('common.save', lang), value: 'save', primary: true },
      { label: t('common.discard', lang), value: 'discard', destructive: true },
    ],
    cancelLabel: t('common.cancel', lang),
  }), [dialog, lang]);
  usePreventRemove(hasUnsavedChanges && !isSaved, async ({ data }) => {
    if (saveStarted.current) return;
    if (usesChangesBar) {
      warnUnsavedChanges();
      return;
    }
    const choice = discardConfirmed.current ? 'discard' : await askToLeave();
    if (choice === 'discard') navigation.dispatch(data.action);
    else if (choice === 'save') await finalSaveRef.current?.();
  });
  useFocusEffect(useCallback(() => {
    if (!embedded || !hasUnsavedChanges || isSaved) return undefined;
    if (usesChangesBar) {
      return registerUnsavedChanges({ save: () => changeActions.current.save(), reset: () => changeActions.current.reset() });
    }
    return registerLeaveGuard(async () => {
      if (targetSchedule?.liveCode || saveStarted.current) return false;
      const choice = await askToLeave();
      if (choice === 'save') return finalSaveRef.current?.();
      if (choice !== 'discard') return false;
      discardConfirmed.current = true;
      setLocalData(JSON.parse(initialDraft.current));
      return true;
    });
  }, [askToLeave, embedded, hasUnsavedChanges, isSaved, registerLeaveGuard, registerUnsavedChanges, usesChangesBar]));
  useEffect(() => {
    if (!isSaved) return;
    if (usesChangesBar || (embedded && route.name === 'SettingsOverview')) {
      initialDraft.current = JSON.stringify(localData);
      saveStarted.current = false;
      setIsSaved(false);
    } else if (isInitialSetup && onFinish) onFinish();
    else if (navigation.canGoBack()) navigation.goBack();
  }, [embedded, isSaved, isInitialSetup, localData, onFinish, navigation, route.name, usesChangesBar]);
  // The current schedule's page moves on to the next current schedule; a page opened for this schedule closes.
  useEffect(() => {
    if (!removedId || schedules.some(item => item.id === removedId)) return;
    setRemovedId(null);
    if (scheduleId !== removedId) return;
    if (embedded) navigation.popTo('ScheduleSwitcher');
    else if (navigation.canGoBack()) navigation.goBack();
  }, [embedded, navigation, removedId, scheduleId, schedules]);

  const scrollY = useRef(new Animated.Value(0)).current;
  const headerHeight = getSettingsHeaderHeight(insets.top);
  const bottomBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const handleFinalSave = async () => {
    if (saveStarted.current) return false;
    if (!isNew && (targetSchedule?.id !== localData.id || targetSchedule?.liveCode)) {
      dialog.alert({ title: t('common.error', lang), message: t('settings.schedule_editor.unavailable', lang) });
      return false;
    }
    const finalName = localData.name?.trim() || t(DEFAULT_SCHEDULE_NAME_KEY, lang);
    const finalRepeat = normalizeScheduleRepeat(localData.repeat);
    const finalBreaks = localData.breaks.map(Number);

    for (const [slot, lessons] of slotUsage.classes) {
      if (slot > localData.slotDurations.length && hasScheduleDataChanged(confirmedRemovals.current.get(slot), lessons)) {
        dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.changed', lang) });
        return false;
      }
    }
    // Classes in removed slots go with them: the time editor asks before removing a slot that holds any.
    const placedSchedule = deleteLessonsAfterSlot(normalizedSchedule, localData.slotDurations.length);
    const scheduleData = { 
      ...placedSchedule,
      ...localData, 
      name: finalName, 
      repeat: finalRepeat,
      duration: Number(localData.slotDurations[0]),
      slotDurations: localData.slotDurations.map(Number),
      breaks: finalBreaks
    };
    if (!localData.icon) delete scheduleData.icon;
    if (!localData.reminder) delete scheduleData.reminder;
    const slots = buildScheduleSlots(localData.start_time, localData.duration, localData.breaks, localData.slotDurations);
    if (slots.length === 0) {
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.invalid', lang) });
      return false;
    }
    const conflict = findScheduleTimingConflict(placedSchedule, scheduleData);
    if (conflict) {
      const day = formatScheduleConflictDay(conflict, lang);
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.conflict', lang, { ...conflict, day, start: clock.time(conflict.start), end: clock.time(conflict.end) }) });
      return false;
    }
    const reconciledSchedule = refreshScheduleTaskRefs(reconcileScheduleRepeat(
      scheduleData,
      targetSchedule?.repeat ?? finalRepeat,
    ));

    saveStarted.current = true;
    try {
      if (isNew) {
        await addSchedule(reconciledSchedule);
        setGlobalDraft(prev => ({ ...prev, currentScheduleId: reconciledSchedule.id }));
      } else {
        await setData(prev => {
          if (!prev?.schedules.includes(targetSchedule)) throw new Error('Schedule changed before saving');
          const nextSchedules = prev.schedules.map(s => {
            if (s.id !== reconciledSchedule.id) return s;
            const next = { ...s, ...reconciledSchedule, lastModified: Date.now() };
            if (!localData.icon) delete next.icon;
            if (!localData.reminder) delete next.reminder;
            return next;
          });
          return { ...prev, schedules: nextSchedules };
        });
      }
      setIsSaved(true);
      return true;
    } catch {
      saveStarted.current = false;
      dialog.alert({ title: t('common.error', lang), message: t('common.action_failed', lang) });
      return false;
    }
  };
  finalSaveRef.current = handleFinalSave;

  const handleDelete = async () => {
    if (schedules.length <= 1) {
      triggerHaptic('warning');
      dialog.alert({ title: t('common.warning', lang), message: t('settings.schedule_switcher.last_schedule_error', lang) });
      return;
    }
    const confirmed = await dialog.confirm({
      title: t('settings.schedule_switcher.delete_title', lang),
      message: t('settings.schedule_switcher.delete_confirm_msg', lang, { name: getScheduleDisplayName(targetSchedule, lang) }),
      confirmLabel: t('common.delete', lang),
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await removeSchedule(targetSchedule.id);
    } catch {
      dialog.alert({ title: t('common.error', lang), message: t('common.action_failed', lang) });
      return;
    }
    triggerHaptic('success');
    // Unsaved edits belong to the deleted schedule, so they no longer hold the page.
    initialDraft.current = JSON.stringify(localData);
    setRemovedId(targetSchedule.id);
  };
  changeActions.current = { save: handleFinalSave, reset: () => setLocalData(JSON.parse(initialDraft.current)) };

  const changeTiming = next => {
    // The time editor confirms the classes visible when removal was requested.
    for (let slot = next.slotDurations.length + 1; slot <= localData.slotDurations.length; slot++) {
      confirmedRemovals.current.set(slot, slotUsage.classes.get(slot));
    }
    setLocalData(next);
  };

  // The day overview stays in view while the slot list scrolls: beside it in two columns, above it in one.
  const [stickyLayout, setStickyLayout] = useState({});
  const measureSticky = (key) => (event) => {
    const { y, height } = event.nativeEvent.layout;
    setStickyLayout((prev) => prev[key]?.y === y && prev[key]?.height === height ? prev : { ...prev, [key]: { y, height } });
  };
  // A link to the reminders lands on them instead of the top of the page, once per visit.
  const scrollRef = useRef(null);
  const openReminders = section === 'reminders';
  const remindersShown = useRef(false);
  useEffect(() => {
    if (!openReminders) {
      remindersShown.current = false;
      return;
    }
    const column = split ? stickyLayout.first : stickyLayout.second;
    if (remindersShown.current || !column || !stickyLayout.preferences) return;
    remindersShown.current = true;
    scrollRef.current?.scrollTo({ y: Math.max(0, column.y + stickyLayout.preferences.y - 16), animated: false });
    navigation.setParams({ section: undefined });
  }, [openReminders, split, stickyLayout, navigation]);

  const overviewShift = useMemo(() => {
    if (!split) return 0;
    const { first, second, overview, slots } = stickyLayout;
    if (!first || !second || !overview || !slots) return 0;
    const top = first.y + overview.y;
    const travel = second.y + slots.y + slots.height - top - overview.height;
    if (travel <= 0) return 0;
    // The band reaches STICKY_GAP above the card, so its own top meets the header.
    const start = top - (embedded ? 0 : headerHeight);
    return scrollY.interpolate({ inputRange: [start, start + travel], outputRange: [0, travel], extrapolate: 'clamp' });
  }, [embedded, headerHeight, scrollY, split, stickyLayout]);

  const displayTitle = isNew ? t('settings.schedule_switcher.add_new', lang)
    : embedded && route.name === 'SettingsOverview' ? t('settings.layer.current_schedule', lang)
    : getScheduleDisplayName(targetSchedule, lang, t('settings.schedule_editor.edit_schedule', lang));
  const nestedSchedule = route.name === 'ScheduleEditorScreen' && (isNew || scheduleId);
  // A deleted link has no draft. If the schedule disappeared during editing, keep its draft open.
  const missingTarget = !isNew && !!scheduleId && !targetSchedule && loadedRouteTargetKey.current !== scheduleId;
  const returnToSchedules = () => navigation.popTo('ScheduleSwitcher');
  if (targetSchedule?.liveCode) {
    return <LiveScheduleSettings schedule={targetSchedule} headerProps={{
      title: displayTitle,
      parentTitle: nestedSchedule ? t('settings.layer.schedules', lang) : undefined,
      onBack: embedded && nestedSchedule ? returnToSchedules : undefined,
    }} />;
  }
  const editorProps = { value: localData, onChange: setLocalData, themeColors, lang };
  const preferences = (
    <View onLayout={measureSticky('preferences')}>
      <SchedulePreferencesEditor {...editorProps} reminderOpen={openReminders} />
    </View>
  );
  const timeProps = { ...editorProps, mode, onChange: changeTiming, slotLessons: slotUsage.counts, confirm: dialog.confirm };
  const dayOverview = (
    // The page colour behind it hides the rows passing underneath while it stays in view.
    <Animated.View onLayout={measureSticky('overview')} style={[styles.overview, { backgroundColor: themeColors.backgroundColor, transform: [{ translateY: overviewShift }] }]}>
      <ScheduleTimeEditor {...timeProps} section="overview" />
    </Animated.View>
  );
  const saveButton = (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={isInitialSetup ? t('common.done', lang) : t('common.save', lang)}
      onPress={handleFinalSave} style={styles.saveButton}>
      <Text style={[styles.saveLabel, { color: themeColors.accentTextColor }]}>{t(isInitialSetup ? 'common.done' : 'common.save', lang)}</Text>
    </TouchableOpacity>
  );
  // The saved schedule is what gets shared; a new one has nothing to share yet.
  const canShare = !isNew && !isInitialSetup && !!targetSchedule;
  const shareButton = canShare && (
    <IconButton icon={ShareNetwork} themeColors={themeColors} accessibilityLabel={t('common.share', lang)}
      iconColor={themeColors.accentTextColor} onPress={() => setShareMethod('document')} />
  );
  // The sharing dialog and its export code load when it is first opened.
  const ShareScheduleModal = canShare && shareMethod ? require('../../../components/modals/ShareScheduleModal').default : null;
  const ImportScheduleModal = recognizing ? require('../../../components/modals/ImportScheduleModal').default : null;
  const scanHint = hasUnsavedChanges ? t('settings.layer.unsaved_changes_blocked', lang) : undefined;
  const headerButton = !missingTarget && (shareButton || !usesChangesBar) ? (
    <View style={styles.headerButtons}>
      {shareButton}
      {!usesChangesBar && saveButton}
    </View>
  ) : undefined;
  return (
    <Animated.View style={[styles.container, { backgroundColor: themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right }, enterStyle]}>
      <KeyboardAvoidingView style={styles.container} enabled={!settingsDialog && Platform.OS !== 'ios'}>
        <SettingsHeader title={displayTitle} scrollY={scrollY} showBackButton={!isInitialSetup}
          embedded={embedded} rightButton={headerButton} contentMaxWidth={getSettingsColumnStyle(split, windowWidth).maxWidth}
          parentTitle={nestedSchedule ? t('settings.layer.schedules', lang) : undefined}
          onBack={missingTarget || (embedded && nestedSchedule) ? returnToSchedules : undefined} />
        <Animated.ScrollView
          ref={scrollRef}
          style={Platform.OS === 'web' && !embedded && {
            '--planit-scrollbar-top': `${headerHeight}px`,
            '--planit-scrollbar-bottom': `${bottomBarHeight}px`,
          }}
          contentContainerStyle={[styles.content, getSettingsColumnStyle(split, windowWidth), split && styles.split, {
            paddingTop: embedded ? 20 : headerHeight + 20,
            paddingBottom: usesChangesBar && hasUnsavedChanges ? 104 : embedded ? 24 : bottomBarHeight + 24,
          }]}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: Platform.OS !== 'web' })}
          scrollEventThrottle={16} automaticallyAdjustKeyboardInsets={!settingsDialog}
          keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}>
          {missingTarget && (isLoading ? (
            <View style={styles.state} accessibilityRole="progressbar" accessibilityLabel={t('schedule.loading', lang)}>
              <BlymLoader />
            </View>
          ) : (
            <View style={styles.state}>
              <Text accessibilityRole="alert" style={{ color: themeColors.textColor, textAlign: 'center' }}>
                {t('settings.schedule_editor.unavailable', lang)}
              </Text>
              <AppButton variant="ghost" themeColors={themeColors} label={t('settings.layer.schedules', lang)} onPress={returnToSchedules} />
            </View>
          ))}
          {!missingTarget && <View style={split && styles.column} onLayout={measureSticky('first')}>
            {showScheduleRecognition && (isNew || targetSchedule) && (
              <SettingsGroup themeColors={themeColors}>
                <SettingsRow icon={Scan} label={t('recognition.add_schedule', lang)} themeColors={themeColors}
                  disabled={hasUnsavedChanges} desc={scanHint} accessibilityHint={scanHint} onPress={() => setRecognizing(true)} />
              </SettingsGroup>
            )}
            <ScheduleIdentityEditor {...editorProps} />
            {canShare && !guest && user?.uid && <LiveAccessSection key={user.uid + ':' + targetSchedule.id}
              published={!!publishedScheduleIds?.has(targetSchedule.id)}
              uid={user.uid} scheduleId={targetSchedule.id} sharing={!!shareMethod} onPublish={() => setShareMethod('live')}
              lang={lang} themeColors={themeColors} />}
            <ScheduleCycleEditor {...editorProps} />
            {split && preferences}
            {split && dayOverview}
          </View>}
          {!missingTarget && <View style={split && styles.column} onLayout={measureSticky('second')}>
            <View onLayout={measureSticky('slots')}>
              <ScheduleTimeEditor {...timeProps} section={split ? 'slots' : 'all'} title={t('settings.sections.time_management', lang)} />
            </View>
            {!split && preferences}
            {!isNew && !isInitialSetup && targetSchedule && <SettingsGroup themeColors={themeColors}>
              <SettingsRow icon={Trash} label={t('settings.schedule_switcher.delete_schedule', lang)} danger
                themeColors={themeColors} showCaret={false} onPress={handleDelete} />
            </SettingsGroup>}
          </View>}
        </Animated.ScrollView>
      </KeyboardAvoidingView>
      {!!ShareScheduleModal && <ShareScheduleModal visible initialMethod={shareMethod} onClose={() => setShareMethod(null)} scheduleToShare={targetSchedule} />}
      {!!ImportScheduleModal && <ImportScheduleModal visible initialRecognition scheduleToUpdate={targetSchedule}
        onClose={() => setRecognizing(false)} onImported={() => setIsSaved(true)} />}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 16 },
  state: { width: '100%', alignItems: 'center', paddingVertical: 24, gap: 12 },
  split: { flexDirection: 'row', alignItems: 'flex-start', gap: SPLIT_GAP },
  column: { flex: 1, minWidth: 0 },
  overview: { zIndex: 1, elevation: 1, paddingTop: STICKY_GAP, marginTop: -STICKY_GAP, paddingBottom: 8 },
  headerButtons: { flexDirection: 'row', alignItems: 'center' },
  saveButton: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 6, justifyContent: 'center' },
  saveLabel: { fontSize: 17, fontWeight: '600' },
});
