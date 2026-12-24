import React, { useState, useRef, useCallback, useMemo, memo, useEffect } from "react";
import {
  StyleSheet,
  Animated,
  AppState,
  Easing,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import Reanimated, { interpolateColor, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { ArrowsOutCardinal, CheckSquare, Info, PencilSimple, Trash } from "phosphor-react-native";
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import * as Linking from 'expo-linking';

import Header from "./components/Header";
import WeekStrip from "./components/WeekStrip";
import DayPager from "./components/DayPager";
import DaySchedule from "./components/DaySchedule";
import LessonViewer from "./components/LessonViewer";
import WeekGrid, { getWeekGridDayWidth } from "./components/WeekGrid";
import DaySummaryPanel from "./components/DaySummaryPanel";
import useScheduleShortcuts from "./useScheduleShortcuts";
import useTaskActions from "../../hooks/useTaskActions";
import CalendarSheet from "../../components/CalendarSheet/CalendarSheet";
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from "../../components/ui/EdgeGradientScrim";
import GlassHeaderLayout from "../../components/ui/GlassHeaderLayout";
import AppBlur from "../../components/ui/AppBlur";
import ContextMenu from "../../components/ui/ContextMenu";
import AppButton from '../../components/ui/AppButton';
import TabSwitcher from "../../components/ui/TabSwitcher";
import { getFloatingActionGap, usesFloatingBottomNavigation, usesNativeTabBar } from "../../navigation/navigationMetrics";

import { useAppDialog } from "../../context/AppDialogContext";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { useKeyBindings } from "../../context/KeyBindingsContext";
import { KEY_BINDING_ACTIONS } from "../../config/keyBindings";
import { useScheduleDate } from "../../context/ScheduleDateContext";
import { DayScheduleProvider } from "../../context/DayScheduleProvider";
import { useNotificationDrawer } from "../../context/NotificationDrawerContext";
import { useTimeFormat } from "../../context/TimeFormatContext";
import { useScheduleActions, useScheduleData, useScheduleLayout } from "../../context/ScheduleProvider";
import { NowTickProvider } from "../../hooks/useNowTick";
import useLessonDeletion from "../../hooks/useLessonDeletion";
import useWeekEditMode from "./useWeekEditMode";
import WeekEditButton, { WeekEditHint } from "./components/WeekEditButton";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import { CURVES, DURATION } from "../../config/motion";
import themes from "../../config/themes";
import {
  buildLessonTimes,
  calculateScheduleWeek,
  getLastMondayDate,
  getScheduleDayIndex,
  getScheduleDayLessons,
  getScheduleWeekNumbers,
  getInitialScheduleDate,
  normalizeScheduleRepeat,
  prepareScheduleDays,
} from "../../utils/scheduleTime";
import { buildWeekGrid, getCycleWeekStart, getWeekGridDayIndexes } from "../../utils/scheduleWeekGrid";
import { hasOneTimeDay, restoreRegularDay } from "../../utils/oneTimeClasses";
import { canUndoLessonMove, createLessonMoveCheck, createLessonSwapCheck, moveScheduleLesson, planLessonMove, swapScheduleLessons, undoLessonMove } from "../../utils/scheduleLessonMove";
import { generateId } from "../../utils/idGenerator";
import {
  createLessonRefForDate,
  createTaskDraftFromLessonContext,
  getLocalISODate as getLessonLocalISODate,
  normalizeLessonRef,
  resolveOccurrenceFromLessonRef,
} from "../../utils/taskLessonLinking";
import {
  getAppHeaderTopInset,
  getDayColumnMaxWidth,
  getScheduleHeaderHeight,
  getTabBarHeight,
  INSPECTOR_WIDTH,
  isWindowAtLeast,
  MIN_WEEK_DAY_COLUMN,
  RAIL_WIDTH,
  SIDEBAR_WIDTH,
} from "../../config/layoutMetrics";
import useNavigationPlacement from "../../hooks/useNavigationPlacement";
import useWindowClass from "../../hooks/useWindowClass";
import { triggerHaptic } from "../../utils/haptics";
import { t } from "../../utils/i18n";
import { resolveStudyBackground } from "../../utils/studyBackground";
import { getCalendarDayKey, getCalendarDayNumber, normalizeCalendarDate } from "./dayNavigation";

const CYCLE_WEEK_MIN_WIDTH = 560;
const CYCLE_GAP = 12;

const formatWeekRange = (start, end, locale) => {
  const options = { day: "numeric", month: "long", year: "numeric" };
  try {
    return new Intl.DateTimeFormat(locale, options).formatRange(start, end);
  } catch {
    return `${start.toLocaleDateString(locale, options)} – ${end.toLocaleDateString(locale, options)}`;
  }
};

const DayPage = memo(({
    date,
    dayData,
    decorationsReady,
    moving,
    headerHeight,
    onActiveEdges,
    openViewer,
    openEditor,
    handleAddLesson,
    onRestoreDay,
}) => {
    return (
        <View style={styles.dayPage}>
            <DayScheduleProvider date={date}>
               <DaySchedule
                  targetDate={date}
                  dayData={dayData}
                  decorationsReady={decorationsReady}
                  moving={moving}
                  onLessonPress={(lesson) => openViewer(lesson, date)}
                  onLessonLongPress={openEditor}
                  onEmptyPress={handleAddLesson}
                  onRestoreDay={onRestoreDay}
                  headerHeight={headerHeight}
                  onActiveEdges={onActiveEdges}
               />
            </DayScheduleProvider>
        </View>
    );
}, (previous, next) => (
    getCalendarDayKey(previous.date) === getCalendarDayKey(next.date)
    && previous.dayData === next.dayData
    && previous.decorationsReady === next.decorationsReady
    && previous.moving === next.moving
    && previous.headerHeight === next.headerHeight
    && previous.onActiveEdges === next.onActiveEdges
    && previous.openViewer === next.openViewer
    && previous.openEditor === next.openEditor
    && previous.handleAddLesson === next.handleAddLesson
    && previous.onRestoreDay === next.onRestoreDay
));

function ScheduleClock({ date, children }) {
  const isFocused = useIsFocused();
  return <NowTickProvider activeDate={date} enabled={isFocused}>{children}</NowTickProvider>;
}

// A view the user switches to fades in under the toolbar, which stays where it is.
function ViewFade({ animate, children }) {
  const reduceMotion = useReducedMotionPreference();
  const [opacity] = useState(() => new Animated.Value(animate && !reduceMotion ? 0 : 1));
  useEffect(() => {
    if (!animate || reduceMotion) {
      opacity.setValue(1);
      return undefined;
    }
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: DURATION.base,
      easing: Easing.bezier(...CURVES.enter),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [animate, opacity, reduceMotion]);
  return <Animated.View style={[styles.viewFrame, { opacity }]}>{children}</Animated.View>;
}

export default function Schedule({ route, navigation }) {
  const { schedule, isLoading, isDevicePrefsReady } = useScheduleData();
  if (isLoading || !isDevicePrefsReady || !schedule) return <View style={styles.dayPage} />;
  return <LoadedSchedule route={route} navigation={navigation} />;
}

function initialScheduleDay(schedule, autoSelect, weeklyPlan) {
  const now = new Date();
  const first = getInitialScheduleDate(schedule, now, autoSelect);
  if (!autoSelect || !weeklyPlan?.blocks?.length) return first;
  const { getStudyBlocks } = require("../../utils/weeklyPlanner");
  const upcoming = getStudyBlocks(schedule, weeklyPlan).find(block => block.end > now && block.start < first);
  return upcoming ? normalizeCalendarDate(new Date(upcoming.start)) : first;
}

function LoadedSchedule({ route, navigation }) {
  const clock = useTimeFormat();
  const { global: globalSettings, schedule, schedules, lang } = useScheduleData();
  const readOnly = !!schedule.liveCode;
  const { drawerProgress } = useNotificationDrawer();
  const { setGlobalDraft, setScheduleDraft } = useScheduleActions();
  const { saveTask } = useTaskActions();
  const {
    tabBarHeight, preferredScheduleView = 'week', setPreferredScheduleView,
  } = useScheduleLayout();
  const insets = useSafeAreaInsets();
  const navigationPlacement = useNavigationPlacement();
  const sideNavigation = navigationPlacement !== 'bottom';
  // The expanded sidebar shows a month calendar, so the toolbar needs neither a calendar button nor a week strip.
  const sidebarCalendar = navigationPlacement === 'sidebar';
  const { width, height, windowClass, isShort } = useWindowClass();
  // The week needs room for its columns and rows; narrower or low windows keep the day pager.
  // Medium windows (a tablet in portrait) get the week too when this schedule's days still fit beside the rail.
  const weekFitsBesideRail = getWeekGridDayWidth(width - RAIL_WIDTH, getWeekGridDayIndexes(schedule).length) >= MIN_WEEK_DAY_COLUMN;
  const weekViewAvailable = sideNavigation && !isShort && (windowClass !== 'medium' || weekFitsBesideRail);
  const cycleAvailable = weekViewAvailable && windowClass === 'xlarge' && normalizeScheduleRepeat(schedule?.repeat) > 1;
  const cycleView = cycleAvailable && preferredScheduleView === 'cycle';
  const weekView = weekViewAvailable && preferredScheduleView !== 'day';
  // Only a switch the user asks for fades the view in; a resize that changes the view does not.
  const [fadeView, setFadeView] = useState(null);
  const [moveUndo, setMoveUndo] = useState(null);
  useEffect(() => {
    if (!moveUndo) return undefined;
    const timer = setTimeout(() => setMoveUndo(null), 10000);
    return () => clearTimeout(timer);
  }, [moveUndo]);
  const switchView = useCallback((view) => {
    setFadeView(view);
    setPreferredScheduleView(view);
  }, [setPreferredScheduleView]);
  const reduceMotion = useReducedMotionPreference();
  const [moveDraft, setMoveDraft] = useState(null);
  // The week opens up for adding classes anywhere: while Shift is held, or from the toolbar until pressed again.
  const weekEdit = useWeekEditMode(!readOnly && Platform.OS === "web" && weekView && !moveDraft);
  useEffect(() => {
    setMoveDraft(null);
  }, [schedule?.id]);

  const safeTabBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const dynamicBottomOffset = safeTabBarHeight + getFloatingActionGap(globalSettings);

  const autoSelectLessonDay = globalSettings?.autoSelectLessonDay !== false;
  const weeklyPlan = globalSettings?.weeklyPlan;
  const [currentDate, setCurrentDate] = useState(() => initialScheduleDay(schedule, autoSelectLessonDay, weeklyPlan));
  // Today returns to the day the schedule opens on, which moves on once that day's classes end.
  const [homeDay, setHomeDay] = useState(currentDate);
  useEffect(() => {
    const update = () => {
      const nextDay = initialScheduleDay(schedule, autoSelectLessonDay, weeklyPlan);
      setHomeDay(previousDay => (getCalendarDayKey(previousDay) === getCalendarDayKey(nextDay) ? previousDay : nextDay));
    };
    update();
    const interval = setInterval(update, 60 * 1000);
    return () => clearInterval(interval);
  }, [schedule, autoSelectLessonDay, weeklyPlan]);
  
  const dayPagerRef = useRef(null);
  const dayProgress = useSharedValue(getCalendarDayNumber(currentDate));
  const weekTransition = useSharedValue({ id: 0, active: false, origin: 0, finished: false });
  const weekProgress = useSharedValue(0);
  useEffect(() => {
    if (!schedule) dayProgress.value = getCalendarDayNumber(currentDate);
  }, [currentDate, dayProgress, schedule]);
  const handledLessonViewIntentRef = useRef(null);
  const requestedLessonScheduleSwitchRef = useRef(null);
  const lessonOpenFrameRef = useRef(null);
  const openedWhileInactiveRef = useRef(false);
  useEffect(() => () => {
    if (lessonOpenFrameRef.current !== null) cancelAnimationFrame(lessonOpenFrameRef.current);
  }, []);
  const [pendingLessonViewIntent, setPendingLessonViewIntent] = useState(null);
  const lessonViewIntent = route?.params?.lessonViewIntent;

  const [editorVisible, setEditorVisible] = useState(false);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [calendarVisible, setCalendarVisible] = useState(false);
  // The sidebar has its own month, so a calendar sheet left open from a narrower window closes.
  useEffect(() => {
    if (sidebarCalendar) setCalendarVisible(false);
  }, [sidebarCalendar]);
  const [activeEdges, setActiveEdges] = useState(null);
  const [iosHeaderHeight, setIosHeaderHeight] = useState(0);
  const headerHeight = iosHeaderHeight || getScheduleHeaderHeight(insets.top, !sidebarCalendar);
  // The phone header floats over the day's classes; the wide toolbar sits above them.
  const dayContentTop = sideNavigation ? 0 : headerHeight;
  const [editingLesson, setEditingLesson] = useState(null);
  const [editorInitialTarget, setEditorInitialTarget] = useState(null);
  const [viewerSelection, setViewerSelection] = useState(null);
  const viewingLesson = viewerSelection?.lesson;
  const [lessonMenu, setLessonMenu] = useState(null);
  const [lessonTaskDraft, setLessonTaskDraft] = useState(null);
  const calendarAnchorRef = useRef(null);
  const { hasPresentedSheets } = useBottomSheetPresentation();
  const keyBindings = useKeyBindings();
  const dialog = useAppDialog();
  const deleteLesson = useLessonDeletion();

  const [mode, accent] = globalSettings?.theme || ["light", "blue"];
  const themeColors = useMemo(() => themes.getColors(mode, accent), [mode, accent]);
  const screenColorStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      drawerProgress?.value ?? 0,
      [0, 1],
      [themeColors.backgroundColor, themeColors.backgroundColor2]
    ),
  }));

  const handleDateChange = useCallback((dateInput) => {
    const nextDate = normalizeCalendarDate(dateInput);
    if (!nextDate) return;

    setCurrentDate((previousDate) => (
      getCalendarDayKey(previousDate) === getCalendarDayKey(nextDate)
        ? previousDate
        : nextDate
    ));
  }, []);

  const goToDate = useCallback((targetDateInput, animated = true) => {
    const targetDate = normalizeCalendarDate(targetDateInput);
    if (!targetDate) return;

    if (dayPagerRef.current) {
      dayPagerRef.current.navigateToDate(targetDate, { animated });
      return;
    }

    handleDateChange(targetDate);
  }, [handleDateChange]);

  const goToToday = useCallback(() => {
    goToDate(initialScheduleDay(schedule, autoSelectLessonDay, weeklyPlan), true);
  }, [goToDate, schedule, autoSelectLessonDay, weeklyPlan]);

  // The sidebar calendar mirrors the shown day and can ask for another one.
  const scheduleDate = useScheduleDate();
  const setVisibleScheduleDate = scheduleDate?.setVisibleDate;
  // Only side navigation shows that calendar; publishing on phones would render this screen twice per swipe.
  useEffect(() => {
    if (sideNavigation) setVisibleScheduleDate?.(currentDate);
  }, [currentDate, setVisibleScheduleDate, sideNavigation]);
  const dateRequest = scheduleDate?.request;
  const handledDateRequestRef = useRef(dateRequest?.id);
  useEffect(() => {
    if (!dateRequest || handledDateRequestRef.current === dateRequest.id) return;
    handledDateRequestRef.current = dateRequest.id;
    goToDate(dateRequest.date, true);
  }, [dateRequest, goToDate]);

  useEffect(() => {
    let previousState = AppState.currentState;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && previousState !== 'active') {
        // A widget or notification link can choose its day just before the app becomes active.
        if (autoSelectLessonDay && !openedWhileInactiveRef.current) {
          goToDate(initialScheduleDay(schedule, true, weeklyPlan), false);
        }
        openedWhileInactiveRef.current = false;
      }
      previousState = state;
    });
    return () => subscription.remove();
  }, [schedule, autoSelectLessonDay, weeklyPlan, goToDate]);

  const openEditorTimerRef = useRef(null);
  const [editorDate, setEditorDate] = useState(null);
  const handledInitialUrlRef = useRef(false);
  const pendingInitialLessonIdRef = useRef(null);

  useEffect(() => () => {
    if (openEditorTimerRef.current) clearTimeout(openEditorTimerRef.current);
  }, []);

  const openViewer = useCallback((lesson, date) => {
    setViewerSelection({ lesson, dateKey: date && getCalendarDayKey(date), scheduleId: schedule?.id });
    setViewerVisible(true);
  }, [schedule?.id]);
  const closeViewer = useCallback(() => setViewerVisible(false), []);
  const restoreDay = useCallback((date) => {
    setScheduleDraft(previous => previous.id === schedule.id ? restoreRegularDay(previous, date) : previous);
  }, [schedule.id, setScheduleDraft]);
  const confirmRestoreDay = useCallback(async (date) => {
    if (await dialog.confirm({
      title: t("schedule.one_time.restore_title", lang),
      message: t("schedule.one_time.restore_message", lang),
      confirmLabel: t("schedule.one_time.restore_confirm", lang),
      destructive: true,
    })) restoreDay(date);
  }, [dialog, lang, restoreDay]);
  // Pages keep stable handlers while the selected day and the schedule change.
  const latestRef = useRef(null);
  latestRef.current = { currentDate, schedule, dialog, lang, restoreDay };
  // Classes on a day with one-time changes are not part of the cycle, so the cycle editors cannot change them.
  const isDayLocked = useCallback((...dates) => {
    const { schedule: current, dialog: prompt, lang: language, restoreDay: restore } = latestRef.current;
    const date = dates.find(item => hasOneTimeDay(current, item));
    if (!date) return false;
    prompt.confirm({
      title: t("schedule.one_time.title", language),
      message: t("schedule.one_time.locked", language),
      confirmLabel: t("schedule.one_time.restore", language),
    }).then(confirmed => confirmed && restore(date));
    return true;
  }, []);
  const openEditor = useCallback((lesson, initialTarget = null, date = null) => {
    if (isDayLocked(date || latestRef.current.currentDate)) return;
    setViewerVisible(false);
    if (openEditorTimerRef.current) clearTimeout(openEditorTimerRef.current);
    openEditorTimerRef.current = setTimeout(() => {
      openEditorTimerRef.current = null;
      setEditingLesson(lesson);
      setEditorInitialTarget(initialTarget);
      setEditorDate(date);
      setEditorVisible(true);
    }, 100);
  }, [isDayLocked]);

  const openNewLessonEditor = useCallback(() => {
    if (isDayLocked(latestRef.current.currentDate)) return;
    setEditingLesson({ index: null, subjectId: null });
    setEditorInitialTarget({ type: "subject" });
    setEditorDate(null);
    setEditorVisible(true);
  }, [isDayLocked]);

  const createRequest = route?.params?.createRequest;
  useEffect(() => {
    if (!createRequest || !schedule) return;
    navigation?.setParams?.({ createRequest: undefined });
    if (schedule.liveCode) return;
    triggerHaptic("open");
    openNewLessonEditor();
  }, [createRequest, navigation, openNewLessonEditor, schedule]);

  const openWeekLesson = useCallback((date, lesson) => {
    handleDateChange(date);
    openViewer(lesson, date);
  }, [handleDateChange, openViewer]);

  const editWeekLesson = useCallback((date, lesson) => {
    handleDateChange(date);
    openEditor(lesson, null, date);
  }, [handleDateChange, openEditor]);

  // A cell asks for its slot, or for its row's own time ({ start, end }) when the row is not a slot.
  const addWeekLesson = useCallback((date, slotNumber, customTime) => {
    handleDateChange(date);
    if (isDayLocked(date)) return;
    setEditingLesson({ index: null, subjectId: null, slotNumber, customTime });
    setEditorInitialTarget({ type: "subject" });
    setEditorDate(date);
    setEditorVisible(true);
  }, [handleDateChange, isDayLocked]);

  const openWeekDay = useCallback((date) => {
    handleDateChange(date);
    closeViewer();
    switchView('day');
  }, [closeViewer, handleDateChange, switchView]);

  const moveWeek = useCallback((direction) => {
    const target = new Date(currentDate);
    target.setDate(target.getDate() + direction * 7);
    goToDate(target, false);
  }, [currentDate, goToDate]);

  const deleteWeekLesson = useCallback(async (date, lesson) => {
    if (await deleteLesson(lesson, getScheduleDayIndex(date), calculateScheduleWeek(schedule, date), date)) {
      setViewerVisible(false);
    }
  }, [deleteLesson, schedule]);

  const selectLessonToMove = (date, lesson) => {
    if (isDayLocked(date)) return;
    setMoveDraft({ source: { date, lesson }, fromViewer: true });
    closeViewer();
  };
  // Cancelling a move started from the class details returns to them.
  const closeMoveSheet = () => {
    if (moveDraft?.fromViewer) setViewerVisible(true);
    setMoveDraft(null);
  };

  const getLessonMoveCheck = useCallback((source) => createLessonMoveCheck(schedule, source), [schedule]);
  const getLessonSwapCheck = useCallback((source) => createLessonSwapCheck(schedule, source), [schedule]);
  const applyLessonChange = (change) => {
    let moved = false;
    let undo;
    setScheduleDraft(previous => {
      if (previous.id !== schedule.id) return previous;
      const next = change(previous);
      moved = next !== previous;
      if (moved) undo = { before: previous, after: next };
      return next;
    });
    if (moved) {
      setMoveUndo(undo);
      setMoveDraft(null);
      closeViewer();
      triggerHaptic("success");
    } else {
      dialog.alert({ title: t("common.error", lang), message: t("schedule.week_grid.move_failed", lang) });
    }
    return moved;
  };
  const undoLessonChange = () => {
    if (!moveUndo) return;
    setScheduleDraft(previous => undoLessonMove(previous, moveUndo));
    setMoveUndo(null);
  };
  // `target` is a slot ({ slotNumber }) or an own time ({ startTime, endTime }); a class keeps its time unless asked.
  const moveLesson = (source, date, target) => {
    if (isDayLocked(source.date, date)) return;
    const plan = planLessonMove(schedule, source, date, target);
    if (plan.status === 'available' && plan.context.selection.weeks.length === 1) {
      commitMove(source, date, target, 'week');
      return;
    }
    setMoveDraft({ source, date, target });
    closeViewer();
  };
  const commitMove = (source, date, target, scope, conflictAction) => {
    if (isDayLocked(source.date, date)) return false;
    const id = generateId();
    const result = applyLessonChange((previous) => moveScheduleLesson(previous, source, date, target, id, scope, conflictAction));
    // The day view follows the class to its new day; the week already shows it.
    if (result !== false && !weekView) goToDate(date);
    return result;
  };
  const swapLessons = async (first, second) => {
    if (isDayLocked(first.date, second.date)) return false;
    const describe = ({ date, lesson }) => t('schedule.scope.swap_line', lang, {
      name: schedule.subjects?.find(subject => subject.id === lesson.subjectId)?.name || '',
      week: calculateScheduleWeek(schedule, date),
      day: date.toLocaleDateString(t('locale', lang), { weekday: 'short' }),
      time: clock.range(lesson.timeInfo.start, lesson.timeInfo.end, '–'),
    });
    if (!await dialog.confirm({
      title: t('schedule.scope.swap_title', lang),
      message: `${describe(first)} ↔ ${describe(second)}\n\n${t('schedule.scope.swap_hint', lang)}`,
      confirmLabel: t('schedule.scope.swap_title', lang),
    })) return false;
    const firstId = generateId();
    const secondId = generateId();
    const result = applyLessonChange((previous) => swapScheduleLessons(previous, first, second, firstId, secondId));
    return result !== false;
  };
  const handleMoveSheetSwap = async (first, second) => {
    const swapped = await swapLessons(first, second);
    if (swapped) {
      closeMoveSheet();
      if (!weekView) goToDate(second.date);
    }
    return swapped;
  };

  const buildLessonTaskContext = useCallback((lesson, date = currentDate) => {
    if (!schedule?.id || !lesson) return null;

    const draft = createTaskDraftFromLessonContext(schedule, lesson, date);
    if (!draft) return null;

    return {
      scheduleId: schedule.id,
      subjectId: draft.subjectId,
      lessonRef: draft.lessonRef,
      linkIds: draft.linkIds,
    };
  }, [currentDate, schedule]);

  const handleAddTaskFromLesson = useCallback((lesson, date) => {
    const context = buildLessonTaskContext(lesson, date);
    if (!context) return;

    if (sideNavigation && !isShort) {
      setLessonTaskDraft({
        scheduleId: context.scheduleId,
        task: { subjectId: context.subjectId, lessonRef: context.lessonRef, links: context.linkIds },
      });
      return;
    }

    setViewerVisible(false);
    navigation?.navigate("TasksTab", {
      createTaskIntent: {
        requestId: Date.now(),
        scheduleId: context.scheduleId,
        subjectId: context.subjectId,
        lessonRef: context.lessonRef,
        linkIds: context.linkIds,
      },
    });
  }, [buildLessonTaskContext, isShort, navigation, sideNavigation]);

  const openLessonViewerFromRef = useCallback((lessonRefInput) => {
    const lessonRef = normalizeLessonRef(lessonRefInput, schedule?.id);
    if (!schedule?.id || !lessonRef?.date) return false;

    const targetDate = new Date(`${lessonRef.date}T00:00:00`);
    if (Number.isNaN(targetDate.getTime())) return false;

    const occurrence = resolveOccurrenceFromLessonRef(schedule, lessonRef);
    if (!occurrence) return false;

    openedWhileInactiveRef.current = AppState.currentState !== 'active';
    setCalendarVisible(false);
    setEditorVisible(false);
    handleDateChange(targetDate);
    goToDate(targetDate, false);
    setViewerSelection({
      scheduleId: schedule.id,
      dateKey: getCalendarDayKey(targetDate),
      lesson: {
        subjectId: occurrence.subjectId,
        index: occurrence.lessonIndex,
        timeInfo: occurrence.timeInfo,
        data: occurrence.lessonData,
        lesson: occurrence.lesson,
      },
    });
    // Let the selected page commit before presenting the sheet's native portal.
    if (lessonOpenFrameRef.current !== null) cancelAnimationFrame(lessonOpenFrameRef.current);
    lessonOpenFrameRef.current = requestAnimationFrame(() => {
      lessonOpenFrameRef.current = null;
      setViewerVisible(true);
    });

    return true;
  }, [goToDate, handleDateChange, schedule]);

  useEffect(() => {
    const requestId = lessonViewIntent?.requestId;
    if (!requestId || handledLessonViewIntentRef.current === requestId) return;

    setPendingLessonViewIntent((previous) => (
      previous?.requestId === requestId ? previous : lessonViewIntent
    ));
    navigation?.setParams?.({ lessonViewIntent: undefined });
  }, [lessonViewIntent, navigation]);

  useEffect(() => {
    const requestId = pendingLessonViewIntent?.requestId;
    if (!requestId || handledLessonViewIntentRef.current === requestId) return;
    if (!schedule?.id || editorVisible) return;

    const targetScheduleId = pendingLessonViewIntent.scheduleId || pendingLessonViewIntent.lessonRef?.scheduleId;
    if (targetScheduleId && targetScheduleId !== schedule.id) {
      const targetScheduleExists = !Array.isArray(schedules)
        || schedules.some((item) => item?.id === targetScheduleId);

      if (!targetScheduleExists) {
        handledLessonViewIntentRef.current = requestId;
        requestedLessonScheduleSwitchRef.current = null;
        setPendingLessonViewIntent(null);
        return;
      }

      const switchKey = `${requestId}:${targetScheduleId}`;
      if (requestedLessonScheduleSwitchRef.current !== switchKey) {
        requestedLessonScheduleSwitchRef.current = switchKey;
        setGlobalDraft((previous) => (
          previous?.currentScheduleId === targetScheduleId
            ? previous
            : { ...previous, currentScheduleId: targetScheduleId }
        ));
      }
      return;
    }

    handledLessonViewIntentRef.current = requestId;
    requestedLessonScheduleSwitchRef.current = null;
    setPendingLessonViewIntent(null);
    openLessonViewerFromRef(pendingLessonViewIntent.lessonRef);
  }, [editorVisible, openLessonViewerFromRef, pendingLessonViewIntent, schedule?.id, schedules, setGlobalDraft]);

  const viewerDateKey = viewerSelection?.dateKey;
  const liveViewingLesson = useMemo(() => {
    if (!viewingLesson || !schedule) return viewingLesson;
    // Once another day is shown the details close; until they are gone they keep the class that was chosen.
    if (viewerDateKey && viewerDateKey !== getCalendarDayKey(currentDate)) return viewingLesson;

    const lessonIndex = Number(viewingLesson.index);
    if (!Number.isInteger(lessonIndex)) return viewingLesson;

    const dayLessons = getScheduleDayLessons(schedule, currentDate);
    const lessonItem = dayLessons?.[lessonIndex];
    if (!lessonItem) return viewingLesson;

    const isInstance = typeof lessonItem === "object" && lessonItem !== null;
    const subjectId = isInstance ? lessonItem.subjectId : lessonItem;
    const lessonData = isInstance ? lessonItem : {};
    const lessonTimes = buildLessonTimes(
      schedule.start_time || "08:30",
      Number(schedule.duration) || 45,
      schedule.breaks || [],
      dayLessons || [],
      schedule.slotDurations,
    );

    return {
      ...viewingLesson,
      subjectId,
      index: lessonIndex,
      timeInfo: lessonTimes?.[lessonIndex] || viewingLesson.timeInfo,
      data: lessonData,
      lesson: lessonItem,
    };
  }, [currentDate, schedule, viewerDateKey, viewingLesson]);

  const scheduleId = schedule?.id ? String(schedule.id) : null;
  const scheduleTasks = schedule?.tasks;
  const scheduleRepeat = schedule?.repeat;
  const scheduleStartingWeek = schedule?.starting_week;
  const lessonTaskIndex = useMemo(() => {
    const byDate = new Map();
    const undated = new Map();
    if (!scheduleId || !Array.isArray(scheduleTasks) || !scheduleTasks.length) {
      return { byDate, undated, timing: null };
    }
    const timing = { repeat: scheduleRepeat, starting_week: scheduleStartingWeek };
    const increment = (map, key) => map.set(key, (map.get(key) || 0) + 1);

    for (const task of scheduleTasks) {
      const taskRef = task?.lessonRef;
      if (taskRef?.lessonIndex == null) continue;
      const lessonIndex = Number(taskRef.lessonIndex);
      if (!Number.isInteger(lessonIndex)) continue;
      if (taskRef.scheduleId && taskRef.scheduleId !== scheduleId) continue;

      if (taskRef.date) {
        if (typeof taskRef.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(taskRef.date)) continue;
        if (taskRef.dayIndex != null && Number(taskRef.dayIndex) !== getScheduleDayIndex(taskRef.date)) continue;
        if (taskRef.weekKey && taskRef.weekKey !== `week${calculateScheduleWeek(timing, taskRef.date)}`) continue;
        increment(byDate, `${taskRef.date}:${lessonIndex}`);
      } else {
        const dayKey = taskRef.dayIndex != null ? String(Number(taskRef.dayIndex)) : "";
        const weekKey = taskRef.weekKey || "";
        increment(undated, `${lessonIndex}:${dayKey}:${weekKey}`);
      }
    }

    return { byDate, undated, timing };
  }, [scheduleId, scheduleRepeat, scheduleStartingWeek, scheduleTasks]);

  const getRelatedTasks = useCallback((lesson, date) => {
    if (!Array.isArray(schedule?.tasks) || !schedule.tasks.length) return [];
    const lessonRef = createLessonRefForDate(schedule, lesson, date);
    if (lessonRef?.lessonIndex == null) return [];

    return schedule.tasks.filter((task) => {
      const taskRef = task?.lessonRef;
      if (taskRef?.lessonIndex == null || Number(taskRef.lessonIndex) !== lessonRef.lessonIndex) return false;
      if (taskRef.scheduleId && taskRef.scheduleId !== lessonRef.scheduleId) return false;
      if (taskRef.date && taskRef.date !== lessonRef.date) return false;
      if (taskRef.dayIndex != null && Number(taskRef.dayIndex) !== lessonRef.dayIndex) return false;
      return !taskRef.weekKey || taskRef.weekKey === lessonRef.weekKey;
    });
  }, [schedule]);
  const relatedTasks = useMemo(() => (
    viewerVisible ? getRelatedTasks(liveViewingLesson, currentDate).slice(0, 3) : []
  ), [currentDate, getRelatedTasks, liveViewingLesson, viewerVisible]);
  const getLessonTaskCount = useCallback((lesson, date) => {
    const { byDate, undated, timing } = lessonTaskIndex;
    if ((!byDate.size && !undated.size) || !lesson || !Number.isInteger(lesson.index)) return 0;

    const targetDate = date === undefined ? new Date() : date;
    const dateKey = getLessonLocalISODate(targetDate);
    let count = byDate.get(`${dateKey}:${lesson.index}`) || 0;

    if (undated.size) {
      const dayIndex = getScheduleDayIndex(targetDate);
      const weekKey = `week${calculateScheduleWeek(timing, targetDate)}`;
      const { index } = lesson;
      count += (undated.get(`${index}:${dayIndex}:${weekKey}`) || 0)
        + (undated.get(`${index}:${dayIndex}:`) || 0)
        + (undated.get(`${index}::${weekKey}`) || 0)
        + (undated.get(`${index}::`) || 0);
    }

    return count;
  }, [lessonTaskIndex]);

  const findLessonById = useCallback((id) => {
    if (!schedule || !schedule.schedule) return null;
    for (let d = 0; d < schedule.schedule.length; d++) {
        const day = schedule.schedule[d];
        if (!day || typeof day !== 'object') continue;
        for (const weekKey of Object.keys(day)) {
            const lessons = day[weekKey];
            if (Array.isArray(lessons)) {
                let found = lessons.find(l => l && l.id === id);
                if (!found) found = lessons.find(l => l && (l.subject === id || l.subjectId === id));
                if (found) return found;
            }
        }
    }
    return { id, subject: id, subjectId: id }; 
  }, [schedule]);

  useEffect(() => {
    if (!schedule) return undefined;
    let active = true;
    let openTimer = null;

    const processLessonId = (id, { isInitial = false } = {}) => {
      if (!id) return;
      const lesson = findLessonById(id);
      if (lesson) {
          if (openTimer) clearTimeout(openTimer);
          openTimer = setTimeout(() => {
            openTimer = null;
            if (!active) return;
            if (isInitial) {
              handledInitialUrlRef.current = true;
              pendingInitialLessonIdRef.current = null;
            }
            openViewer(lesson);
          }, 300);
      }
    };

    const extractLessonId = (url) => {
      if (!url || !url.includes('lesson-view/')) return null;
      const id = url.split('lesson-view/')[1];
      return id.split('?')[0].replace(/\//g, '') || null;
    };

    const handleUrl = ({ url }) => {
      const cleanId = extractLessonId(url);
      if (cleanId) processLessonId(cleanId);
    };

    if (!handledInitialUrlRef.current) {
      if (pendingInitialLessonIdRef.current) {
        processLessonId(pendingInitialLessonIdRef.current, { isInitial: true });
      } else {
        Linking.getInitialURL().then(url => {
          if (!active) return;
          const cleanId = extractLessonId(url);
          if (cleanId) {
            pendingInitialLessonIdRef.current = cleanId;
            processLessonId(cleanId, { isInitial: true });
          } else {
            handledInitialUrlRef.current = true;
          }
        }).catch(() => {});
      }
    }
    const sub = Linking.addEventListener('url', handleUrl);

    return () => {
      active = false;
      if (openTimer) clearTimeout(openTimer);
      sub.remove();
    };
  }, [schedule, findLessonById, openViewer]);

  const getPreparedDay = useMemo(() => prepareScheduleDays(schedule), [schedule]);
  const renderDay = useCallback((date, decorationsReady, moving, active) => (
      <DayPage
         date={date}
         dayData={getPreparedDay(date)}
         decorationsReady={decorationsReady}
         moving={moving}
         headerHeight={dayContentTop}
         onActiveEdges={Platform.OS === 'ios' && dayContentTop > 0 && active ? setActiveEdges : undefined}
         openViewer={openViewer} openEditor={readOnly ? undefined : openEditor}
         handleAddLesson={readOnly ? undefined : openNewLessonEditor}
         onRestoreDay={readOnly ? undefined : confirmRestoreDay}
      />
  ), [dayContentTop, getPreparedDay, openViewer, openEditor, openNewLessonEditor, readOnly, confirmRestoreDay]);

  const PlannedWork = weekView && !cycleView && globalSettings?.weeklyPlan?.blocks?.length
    ? require("./components/PlannedWork").default : null;
  const weekStartTime = getLastMondayDate(currentDate).getTime();
  const weekGrid = useMemo(() => (
    weekView ? buildWeekGrid(schedule, new Date(weekStartTime), getPreparedDay, { showAllSlots: true }) : null
  ), [weekView, schedule, weekStartTime, getPreparedDay]);
  const cycleGrids = useMemo(() => cycleView ? getScheduleWeekNumbers(schedule.repeat).map(week => ({
    week, grid: buildWeekGrid(schedule, getCycleWeekStart(schedule, week, new Date(weekStartTime)), getPreparedDay, { showAllSlots: true }),
  })) : [], [cycleView, getPreparedDay, schedule, weekStartTime]);
  const [visibleGridEndDate, setVisibleGridEndDate] = useState(null);
  const lastGrid = cycleGrids.at(-1)?.grid || weekGrid;
  const gridEndDate = visibleGridEndDate && getLastMondayDate(visibleGridEndDate).getTime() === lastGrid?.weekStart.getTime()
    ? visibleGridEndDate : lastGrid?.days.at(-1).date;
  const cycleLength = normalizeScheduleRepeat(schedule?.repeat);
  const weekTitle = cycleView && cycleGrids.length ? [
    formatWeekRange(cycleGrids[0].grid.days[0].date, gridEndDate, t("locale", lang)),
    t("schedule.header.view_cycle", lang),
  ].join(" · ") : weekGrid ? [
    formatWeekRange(weekGrid.days[0].date, gridEndDate, t("locale", lang)),
    cycleLength > 1
      ? t("common.week", lang, { week: calculateScheduleWeek(schedule, weekGrid.weekStart) })
      : null,
  ].filter(Boolean).join(" · ") : undefined;
  const homeWeekStart = getLastMondayDate(homeDay).getTime();
  const showsToday = cycleView
    ? cycleGrids.some(({ grid }) => grid.weekStart.getTime() === homeWeekStart)
    : weekView ? weekStartTime === homeWeekStart : getCalendarDayKey(currentDate) === getCalendarDayKey(homeDay);
  const dayTitle = sideNavigation ? (() => {
    const sameYear = currentDate.getFullYear() === new Date().getFullYear();
    const value = currentDate.toLocaleDateString(t("locale", lang), {
      weekday: "long", day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }),
    });
    return value.charAt(0).toUpperCase() + value.slice(1);
  })() : undefined;
  const moveDay = (step) => {
    const target = new Date(currentDate);
    target.setDate(target.getDate() + step);
    goToDate(target, true);
  };
  const stepView = (direction) => {
    if (weekView) moveWeek(direction * (cycleView ? cycleLength : 1));
    else moveDay(direction);
  };
  const openCalendar = sidebarCalendar ? undefined : () => setCalendarVisible(true);
  const activeView = cycleView ? "cycle" : weekView ? "week" : "day";
  // Every view shares one toolbar, so New class keeps its label from the large class on, whatever the view.
  const addLessonLabel = isWindowAtLeast(windowClass, 'large');
  const viewSwitch = weekViewAvailable ? (
    <TabSwitcher
      tabs={[
        { id: "day", label: t("schedule.header.view_day", lang), shortcut: keyBindings.viewDay },
        { id: "week", label: t("schedule.header.view_week", lang), shortcut: keyBindings.viewWeek },
        ...(cycleAvailable ? [{ id: "cycle", label: t("schedule.header.view_cycle", lang), shortcut: keyBindings.viewCycle }] : []),
      ]}
      activeTab={activeView}
      onTabPress={switchView}
      themeColors={themeColors}
      size="toolbar"
      style={[styles.viewSwitch, cycleAvailable && styles.cycleSwitch]}
    />
  ) : null;

  if (viewerVisible && viewerSelection && (viewerSelection.scheduleId !== schedule?.id
    || (viewerSelection.dateKey && viewerSelection.dateKey !== getCalendarDayKey(currentDate)))) {
    setViewerVisible(false);
  }
  useEffect(() => {
    setLessonMenu(null);
  }, [weekView, weekStartTime, schedule?.id]);

  // Ephemeral portals and side panels belong to the Schedule tab and must not stay above another tab.
  useEffect(() => {
    if (!navigation?.addListener) return undefined;
    return navigation.addListener('blur', () => {
      if (lessonOpenFrameRef.current !== null) {
        cancelAnimationFrame(lessonOpenFrameRef.current);
        lessonOpenFrameRef.current = null;
      }
      setViewerVisible(false);
      setMoveDraft(null);
      setLessonMenu(null);
      setCalendarVisible(false);
    });
  }, [navigation]);

  const inspectorLesson = weekView && viewerVisible ? liveViewingLesson : null;
  // The closing panel keeps showing the last class and its tasks while it slides away, then leaves the tree.
  const [inspectorContent, setInspectorContent] = useState(null);
  const clearInspectorContent = useCallback(() => setInspectorContent(null), []);
  if (inspectorLesson && (inspectorContent?.lesson !== inspectorLesson || inspectorContent?.tasks !== relatedTasks)) {
    setInspectorContent({ lesson: inspectorLesson, tasks: relatedTasks });
  } else if (!weekView && inspectorContent) {
    setInspectorContent(null);
  }
  // The day keeps its reading column; the summary takes the room a wide window has left beside it.
  const dayPanelVisible = sideNavigation && !weekView && !isShort && (windowClass === 'large' || windowClass === 'xlarge');
  // A tablet in portrait has the width of one column and half a screen left under the day's classes.
  const dayPanelBelow = sideNavigation && !weekView && windowClass === 'medium' && height >= 900;
  const inspectorWidth = windowClass === 'xlarge' ? INSPECTOR_WIDTH.xlarge : INSPECTOR_WIDTH.large;
  const contentWidth = width - (insets.left || 0) - (insets.right || 0);
  const sidebarWidth = navigationPlacement === 'sidebar' ? SIDEBAR_WIDTH : RAIL_WIDTH;
  // The cycle's weeks share the width while each keeps a readable size; narrower windows scroll them sideways.
  const cycleFits = cycleGrids.length * (CYCLE_WEEK_MIN_WIDTH + CYCLE_GAP) + CYCLE_GAP <= contentWidth - sidebarWidth;
  const CycleContainer = cycleFits ? View : ScrollView;
  // The sidebar keeps the width the user chose; a panel that would squeeze the days floats over them instead.
  const inspectorDocked = (windowClass === 'large' || windowClass === 'xlarge')
    && getWeekGridDayWidth(contentWidth - sidebarWidth - inspectorWidth, weekGrid?.days.length) >= MIN_WEEK_DAY_COLUMN;

  const lessonMenuItems = lessonMenu ? [
    { key: "open", label: t("common.open", lang), icon: Info, onPress: () => openWeekLesson(lessonMenu.date, lessonMenu.lesson) },
    { key: "edit", label: t("common.edit", lang), icon: PencilSimple, onPress: () => editWeekLesson(lessonMenu.date, lessonMenu.lesson) },
    { key: "move", label: t("schedule.week_grid.move", lang), icon: ArrowsOutCardinal, onPress: () => selectLessonToMove(lessonMenu.date, lessonMenu.lesson) },
    { key: "task", label: t("tasks.add_task", lang), icon: CheckSquare, onPress: () => handleAddTaskFromLesson(lessonMenu.lesson, lessonMenu.date) },
    { key: "delete", label: t("common.delete", lang), icon: Trash, destructive: true, onPress: () => deleteWeekLesson(lessonMenu.date, lessonMenu.lesson) },
  ] : [];

  const handleShortcut = (shortcut) => {
    switch (shortcut) {
      case "help":
        dialog.alert({
          title: t("schedule.header.shortcuts_title", lang),
          message: [
            ...KEY_BINDING_ACTIONS.filter(({ id, scope }) => scope === "schedule" && keyBindings[id]
              && (id !== "viewCycle" || cycleAvailable)
              && ((id !== "viewDay" && id !== "viewWeek") || weekViewAvailable))
              .map(({ id }) => `${keyBindings[id]} — ${t(`settings.keyboard.actions.${id}`, lang)}`),
            t("schedule.header.shortcuts_help", lang),
            ...(sideNavigation ? [t("schedule.header.shortcuts_customize", lang)] : []),
          ].join("\n"),
        });
        return true;
      case "close":
        if (moveDraft) {
          setMoveDraft(null);
          return true;
        }
        if (!inspectorLesson) return false;
        closeViewer();
        return true;
      case "today":
        goToToday();
        return true;
      case "day":
      case "week":
        if (!weekViewAvailable) return false;
        switchView(shortcut);
        return true;
      case "cycle":
        if (!cycleAvailable) return false;
        switchView(shortcut);
        return true;
      case "previous":
      case "next":
        stepView(shortcut === "next" ? 1 : -1);
        return true;
      case "new":
        if (readOnly) return false;
        openNewLessonEditor();
        return true;
      case "edit":
        if (readOnly || !inspectorLesson) return false;
        openEditor(inspectorLesson);
        return true;
      default:
        return false;
    }
  };
  useScheduleShortcuts({ navigation, enabled: !hasPresentedSheets, onShortcut: handleShortcut });
  const TaskEditor = lessonTaskDraft ? require('../Tasks/components/TaskEditor').default : null;
  const taskSourceSchedule = lessonTaskDraft && (schedules?.find(item => item.id === lessonTaskDraft.scheduleId)
    || (schedule?.id === lessonTaskDraft.scheduleId ? schedule : null));

  const LessonEditor = editorVisible ? require('./components/LessonEditor').default : null;
  const LessonMoveSheet = moveDraft ? require('./components/LessonMoveSheet').default : null;
  const weekGridProps = {
    themeColors, lang, getLessonTaskCount,
    selectedLesson: inspectorLesson ? { date: currentDate, index: inspectorLesson.index } : null,
    onLessonPress: openWeekLesson, onDayPress: openWeekDay,
    ...(!readOnly && {
      onLessonEdit: editWeekLesson, onLessonDelete: deleteWeekLesson,
      onLessonMenu: (date, lesson, anchor) => setLessonMenu({ date, lesson, anchor }),
      onAddLesson: addWeekLesson, onLessonDrop: moveLesson, onLessonSwap: swapLessons,
      getLessonMoveCheck, getLessonSwapCheck, editing: weekEdit.editing,
    }),
  };

  const weekStrip = !sidebarCalendar && (
    <WeekStrip
      currentDate={currentDate}
      dayProgress={dayProgress}
      weekTransition={schedule ? weekTransition : undefined}
      weekProgress={schedule ? weekProgress : undefined}
      onSelectDate={goToDate}
    />
  );
  const dayPager = schedule && (
    <DayPager
      ref={dayPagerRef}
      weekTransition={weekTransition}
      weekProgress={weekProgress}
      dayProgress={dayProgress}
      date={currentDate}
      onDateChange={handleDateChange}
      renderDay={renderDay}
    />
  );

  // The tab navigator draws the photo behind the see-through screen.
  const photo = !!resolveStudyBackground(globalSettings?.appearance, "schedule");
  return (
    // The week shows today's column live whichever day is selected.
    <ScheduleClock date={weekView ? new Date() : currentDate}>
    <Reanimated.View style={[styles.container, !photo && screenColorStyle, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={{ flex: 1 }}>
      {canUndoLessonMove(schedule, moveUndo) && (
        <View accessibilityLiveRegion="polite" role="status" style={[styles.moveUndo, {
          backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor,
          bottom: sideNavigation ? 16 : dynamicBottomOffset, right: 16,
        }]}>
          <Text style={{ flex: 1, color: themeColors.textColor, fontSize: 14 }}>{t('schedule.scope.move_saved', lang)}</Text>
          <AppButton variant="ghost" label={t('schedule.scope.undo', lang)} themeColors={themeColors} onPress={undoLessonChange} />
        </View>
      )}
      {sideNavigation ? (
        <>
        {/* One toolbar for the day, the week and the cycle: only its title and the step of its arrows change. */}
        <Header
          currentDate={currentDate}
          onTodayPress={goToToday}
          onTitlePress={openCalendar}
          sideNavigation
          onAddLesson={readOnly ? undefined : openNewLessonEditor}
          addLessonLabel={addLessonLabel}
          title={weekView ? weekTitle : dayTitle}
          showsToday={showsToday}
          calendarAnchorRef={calendarAnchorRef}
          stepUnit={activeView}
          onPrevious={() => stepView(-1)}
          onNext={() => stepView(1)}
          viewSwitch={viewSwitch}
          editToggle={!readOnly && weekView && Platform.OS === "web" && !moveDraft ? (
            <WeekEditButton active={weekEdit.locked} onPress={weekEdit.toggle} themeColors={themeColors} lang={lang}
              showLabel={addLessonLabel} />
          ) : null}
        />
        <ViewFade key={activeView} animate={fadeView === activeView}>
      {weekView ? (
        <>
          {PlannedWork && <PlannedWork date={new Date(weekStartTime)} week themeColors={themeColors} />}
          <WeekEditHint shown={weekEdit.editing} themeColors={themeColors} lang={lang} />
          <View style={styles.weekBody}>
            {cycleView ? (
              <CycleContainer {...(cycleFits
                ? { style: styles.cycleRow }
                : { horizontal: true, style: styles.cycleScroll, contentContainerStyle: styles.cycleContent })}>
                {cycleGrids.map(({ week, grid }) => (
                  <View key={week} style={[styles.cycleWeek, cycleFits ? styles.cycleWeekShared : styles.cycleWeekFixed,
                    { borderColor: themeColors.borderColor }]}>
                    <Text accessibilityRole="header" style={[styles.cycleTitle, { color: themeColors.textColor }]}>
                      {t("common.week", lang, { week })}
                    </Text>
                    <WeekGrid grid={grid} {...weekGridProps}
                      onVisibleEndDateChange={grid === lastGrid ? setVisibleGridEndDate : undefined} />
                  </View>
                ))}
              </CycleContainer>
            ) : <WeekGrid grid={weekGrid} {...weekGridProps} onVisibleEndDateChange={setVisibleGridEndDate} />}
            {!!inspectorContent && (
              <DayScheduleProvider date={currentDate}>
                <LessonViewer
                  presentation="panel"
                  visible={!!inspectorLesson}
                  panelMode={inspectorDocked ? "docked" : "floating"}
                  windowClass={windowClass}
                  panelCanFocus={!hasPresentedSheets}
                  onPanelExited={clearInspectorContent}
                  lesson={inspectorContent.lesson}
                  relatedTasks={inspectorContent.tasks}
                  onClose={closeViewer}
                  readOnly={readOnly} onEdit={readOnly ? undefined : openEditor}
                  onMove={() => selectLessonToMove(currentDate, inspectorContent.lesson)}
                  onAddTask={handleAddTaskFromLesson}
                />
              </DayScheduleProvider>
            )}
          </View>
        </>
      ) : (
        <View style={[styles.dayRow, dayPanelBelow && styles.dayColumn]}>
          <View style={styles.dayArea}>
            {!!weekStrip && <View style={[styles.dayStrip, { maxWidth: getDayColumnMaxWidth(width) }]}>{weekStrip}</View>}
            {dayPager}
          </View>
          {(dayPanelVisible || dayPanelBelow) && (
            <DaySummaryPanel
              placement={dayPanelBelow ? "below" : "side"}
              windowClass={windowClass}
              contentMaxWidth={getDayColumnMaxWidth(width)}
              date={currentDate}
              dayData={getPreparedDay(currentDate)}
              schedule={schedule}
              themeColors={themeColors}
              lang={lang}
              getRelatedTasks={getRelatedTasks}
              onLessonPress={(lesson) => openViewer(lesson, currentDate)}
            />
          )}
        </View>
      )}
        </ViewFade>
        </>
      ) : (
      (() => {
        const useIosEdgeHeader = Platform.OS === 'ios' && (globalSettings?.blur ?? true);
        const phoneHeader = (
          <View style={[styles.headerContainer, { height: headerHeight }]}>
            {!useIosEdgeHeader && (
              <AppBlur
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
                material="header"
                intensity={50}
                backgroundColor={themeColors.backgroundColor2}
                backgroundColorTo={themeColors.backgroundColor}
                overlayColor={themeColors.backgroundColor}
                overlayColorTo={themeColors.backgroundColor2}
                colorProgress={drawerProgress}
              />
            )}
            <View
              style={[styles.headerContent, { maxWidth: getDayColumnMaxWidth(width) }]}
              onLayout={Platform.OS === 'ios' ? event => setIosHeaderHeight(Math.ceil(event.nativeEvent.layout.height)) : undefined}
            >
              <Header
                currentDate={currentDate}
                onTodayPress={goToToday}
                onTitlePress={() => setCalendarVisible(true)}
                showsToday={showsToday}
                stepUnit="day"
                calendarAnchorRef={calendarAnchorRef}
              />
              {weekStrip}
            </View>
            {!useIosEdgeHeader && (
              <View style={{ height: 1, backgroundColor: themeColors.borderColor, width: '100%' }} />
            )}
          </View>
        );
        if (Platform.OS !== 'ios') {
          return (
            <View style={styles.dayArea}>
              {phoneHeader}
              {dayPager}
            </View>
          );
        }
        // Keep both contours fixed while the pager translates the days underneath them.
        const backdrop = (
          <>
            {dayPager}
            {activeEdges && <EdgeGradientScrim edge="top" color={themeColors.backgroundColor}
              height={headerHeight + HEADER_FADE_EXTENT} headerTop={getAppHeaderTopInset(insets.top)}
              intensity="header" blurOpacity={activeEdges.top} />}
            {usesFloatingBottomNavigation(globalSettings?.navigationStyle) && (
              <EdgeGradientScrim edge="bottom" color={themeColors.backgroundColor}
                navigation={{ settings: globalSettings, bottomInset: insets.bottom }}
                height={safeTabBarHeight + 18} intensity="subtle" blurOpacity={activeEdges?.bottom} />
            )}
          </>
        );
        return (
          <GlassHeaderLayout style={styles.dayArea} backdrop={backdrop}
            enabled={useIosEdgeHeader && globalSettings?.liquidGlass !== false}>
            {phoneHeader}
          </GlassHeaderLayout>
        );
      })()
      )}

      {!readOnly && editorVisible && schedule && (
        <View 
          style={[StyleSheet.absoluteFill, { bottom: safeTabBarHeight }]}
          pointerEvents="box-none"
        >
          <DayScheduleProvider date={editorDate || currentDate}>
            <LessonEditor
              lesson={editingLesson}
              initialEditTarget={editorInitialTarget}
              minimizedInTabBar={usesNativeTabBar(globalSettings)}
              onPlaced={goToDate}
              onDelete={async () => {
                const targetDate = editorDate || currentDate;
                if (await deleteLesson(editingLesson, getScheduleDayIndex(targetDate), calculateScheduleWeek(schedule, targetDate))) {
                  setEditorVisible(false);
                  setEditorInitialTarget(null);
                  setEditorDate(null);
                }
              }}
              onClose={() => {
                setEditorVisible(false);
                setEditorInitialTarget(null);
                setEditorDate(null);
              }}
            />
          </DayScheduleProvider>
        </View>
      )}
      
      <DayScheduleProvider date={currentDate}>
        <LessonViewer
          visible={viewerVisible && !weekView}
          lesson={liveViewingLesson}
          relatedTasks={relatedTasks}
          onClose={closeViewer}
          readOnly={readOnly} onEdit={readOnly ? undefined : openEditor}
          onMove={() => selectLessonToMove(currentDate, liveViewingLesson)}
          onAddTask={handleAddTaskFromLesson}
        />
      </DayScheduleProvider>

      {LessonMoveSheet && <LessonMoveSheet draft={moveDraft} schedule={schedule} themeColors={themeColors} lang={lang}
        onClose={closeMoveSheet} onMove={commitMove} onSwap={handleMoveSheetSwap} />}

      <CalendarSheet visible={calendarVisible} currentDate={currentDate} anchorRef={calendarAnchorRef}
        onClose={() => setCalendarVisible(false)} onDateSelect={date => goToDate(date, true)} />

      {TaskEditor && taskSourceSchedule && (
        <TaskEditor task={lessonTaskDraft.task} sourceSchedule={taskSourceSchedule}
          selectedScheduleIds={[lessonTaskDraft.scheduleId]} allowMinimize={false}
          onSave={saveTask} onClose={() => setLessonTaskDraft(null)} />
      )}

      {weekView && (
        <ContextMenu
          visible={!readOnly && !!lessonMenu}
          anchor={lessonMenu?.anchor}
          items={lessonMenuItems}
          onClose={() => setLessonMenu(null)}
          themeColors={themeColors}
          accessibilityLabel={lessonMenu?.lesson?.subject?.name}
        />
      )}

      </View>
    </Reanimated.View>
    </ScheduleClock>
  );
}

const styles = StyleSheet.create({
  moveUndo: {
    position: 'absolute', left: 16, zIndex: 20, flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingLeft: 16, paddingRight: 4, paddingVertical: 4, borderRadius: Platform.OS === 'ios' ? 20 : 14, borderWidth: StyleSheet.hairlineWidth,
    ...(Platform.OS === 'ios' ? {
      borderCurve: 'continuous',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.16,
      shadowRadius: 16,
    } : null),
  },
  container: { flex: 1 },
  dayPage: { flex: 1 },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  headerContainer: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 },
  headerContent: { width: '100%', alignSelf: 'center' },
  viewFrame: { flex: 1 },
  weekBody: { flex: 1, flexDirection: 'row' },
  dayStrip: { width: '100%', alignSelf: 'center' },
  dayRow: { flex: 1, flexDirection: 'row' },
  dayColumn: { flexDirection: 'column' },
  dayArea: { flex: 1, minWidth: 0 },
  cycleScroll: { flex: 1 },
  cycleContent: { paddingHorizontal: CYCLE_GAP, paddingTop: 8, gap: CYCLE_GAP },
  cycleRow: { flex: 1, flexDirection: 'row', paddingHorizontal: CYCLE_GAP, paddingTop: 8, gap: CYCLE_GAP },
  cycleWeek: { borderRightWidth: StyleSheet.hairlineWidth },
  cycleWeekShared: { flex: 1, minWidth: 0 },
  cycleWeekFixed: { width: 640 },
  cycleTitle: { paddingHorizontal: 12, paddingVertical: 8, fontSize: 16, fontWeight: '700' },
  viewSwitch: { width: 216 },
  cycleSwitch: { width: 288 },
});
