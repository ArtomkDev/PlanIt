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
import { ArrowsOutCardinal, CheckSquare, Copy, Info, PencilSimple, Plus, Trash } from "phosphor-react-native";
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';

import Header from "./components/Header";
import WeekStrip from "./components/WeekStrip";
import DayPager from "./components/DayPager";
import DaySchedule from "./components/DaySchedule";
import LessonViewer from "./components/LessonViewer";
import WeekGrid, { getWeekGridDayWidth } from "./components/WeekGrid";
import DaySummaryPanel from "./components/DaySummaryPanel";
import useScheduleShortcuts from "./useScheduleShortcuts";
import useTaskActions from "../../hooks/useTaskActions";
import { useAccountAccess } from "../Settings/AccountAccessContext";
import CalendarSheet from "../../components/CalendarSheet/CalendarSheet";
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from "../../components/ui/EdgeGradientScrim";
import GlassHeaderLayout from "../../components/ui/GlassHeaderLayout";
import AppBlur from "../../components/ui/AppBlur";
import ContextMenu from "../../components/ui/ContextMenu";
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
import useLessonChanges from "./useLessonChanges";
import LessonChangeBar from "./components/LessonChangeBar";
import WeekEditButton from "./components/WeekEditButton";
import WeekEditBar from "./components/WeekEditBar";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import { CURVES, DURATION } from "../../config/motion";
import themes from "../../config/themes";
import {
  buildLessonTimes,
  calculateScheduleWeek,
  getLastMondayDate,
  getLessonSubjectId,
  getScheduleDayIndex,
  getScheduleDayLessons,
  getScheduleTimeZone,
  getScheduleWeekNumbers,
  getInitialScheduleDate,
  isLessonTimeFull,
  MAX_CONCURRENT_LESSONS,
  normalizeScheduleRepeat,
  prepareScheduleDays,
} from "../../utils/scheduleTime";
import { buildCycleGrids, buildWeekGrid, getWeekGridDayIndexes } from "../../utils/scheduleWeekGrid";
import { hasOneTimeDay, restoreRegularDay } from "../../utils/oneTimeClasses";
import {
  createLessonMoveCheck, getLessonSwapTargets, isLessonDraftCurrent,
  moveScheduleLesson, pasteLessonCopy, pickLessonCopy, planLessonCopy, planLessonMove,
  swapScheduleLessons,
} from "../../utils/scheduleLessonMove";
import { getLessonSeriesContext } from "../../utils/lessonRecurrence";
import { generateId } from "../../utils/idGenerator";
import {
  createLessonRefForDate,
  createLessonRefResolver,
  createTaskDraftFromLessonContext,
  getLocalISODate as getLessonLocalISODate,
  normalizeLessonRef,
  resolveOccurrenceFromLessonContext,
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
import { canEditLiveSchedule } from "../../../functions/src/livePermissions.cjs";
import { plannerNow, usePlannerClock } from "../../utils/plannerClock";
import { StudyBackgroundContext } from "../../context/StudyBackgroundContext";
import { dateFromCalendarDayNumber, getCalendarDayKey, getCalendarDayNumber, normalizeCalendarDate } from "./dayNavigation";

const CYCLE_WEEK_MIN_WIDTH = 560;
const CYCLE_GAP = 12;
const MIN_WEEK_SLOTS = 4;
const MIN_WEEK_ZOOM = 60;
const MAX_WEEK_ZOOM = 200;
const clampWeekZoom = (zoom) => Math.min(MAX_WEEK_ZOOM, Math.max(MIN_WEEK_ZOOM, zoom));
const NOTICE_TIME = 10000;

function isEditorSourceCurrent(source, schedule) {
  if (!source.liveCode) return isLessonDraftCurrent(source, schedule);
  return source.id === schedule.id && source.liveCode === schedule.liveCode
    && source.sourceVersion === schedule.sourceVersion;
}

// A second click may arrive after a live refresh replaced the class at this index.
function matchesLiveClass(source, date, lesson) {
  const day = getScheduleDayLessons(source, date);
  if (getLessonSubjectId(day[lesson.index]) !== lesson.subjectId) return false;
  if (!lesson.timeInfo) return true;
  const times = buildLessonTimes(source.start_time || '08:30', source.duration || 45, source.breaks || [], day, source.slotDurations);
  const current = times[lesson.index];
  return current?.start === lesson.timeInfo.start && current?.end === lesson.timeInfo.end;
}

const viewerLesson = occurrence => ({
  subjectId: occurrence.subjectId,
  index: occurrence.lessonIndex,
  timeInfo: occurrence.timeInfo,
  data: occurrence.lessonData,
  lesson: occurrence.lesson,
});

function findLegacyLesson(schedule, id) {
  let subjectMatch = null;
  const find = (lessons, date) => {
    if (!Array.isArray(lessons)) return null;
    for (const [lessonIndex, lesson] of lessons.entries()) {
      if (lesson?.id === id) return { lesson, date, lessonIndex };
      if (!subjectMatch && (lesson === id || lesson?.subject === id || lesson?.subjectId === id)) {
        subjectMatch = { lesson: lesson === id ? { subjectId: id } : lesson, date, lessonIndex };
      }
    }
    return null;
  };
  for (const day of schedule.schedule || []) {
    for (const week of Object.values(day || {})) {
      const match = find(week);
      if (match) return match;
    }
  }
  for (const entry of schedule.dateLessons || []) {
    const match = find(entry?.lessons, entry?.date);
    if (match) return match;
  }
  return subjectMatch;
}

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
    getLessonTaskCount,
    decorationsReady,
    moving,
    headerHeight,
    onActiveEdges,
    openViewer,
    openEditor,
    handleAddLesson,
    onRestoreDay,
    poseActive,
}) => {
    return (
        <View style={styles.dayPage}>
            <DayScheduleProvider date={date}>
               <DaySchedule
                  targetDate={date}
                  dayData={dayData}
                  getLessonTaskCount={getLessonTaskCount}
                  decorationsReady={decorationsReady}
                  moving={moving}
                  onLessonPress={(lesson) => openViewer(lesson, date)}
                  onLessonLongPress={openEditor && ((lesson) => openEditor(lesson, null, date))}
                  onEmptyPress={handleAddLesson}
                  onRestoreDay={onRestoreDay}
                  headerHeight={headerHeight}
                  onActiveEdges={onActiveEdges}
                  poseActive={poseActive}
               />
            </DayScheduleProvider>
        </View>
    );
}, (previous, next) => (
    getCalendarDayKey(previous.date) === getCalendarDayKey(next.date)
    && previous.dayData === next.dayData
    && previous.getLessonTaskCount === next.getLessonTaskCount
    && previous.decorationsReady === next.decorationsReady
    && previous.moving === next.moving
    && previous.headerHeight === next.headerHeight
    && previous.onActiveEdges === next.onActiveEdges
    && previous.openViewer === next.openViewer
    && previous.openEditor === next.openEditor
    && previous.handleAddLesson === next.handleAddLesson
    && previous.onRestoreDay === next.onRestoreDay
    && previous.poseActive === next.poseActive
));

function ScheduleClock({ date, fixedTime, onClockChange, onZoneChange, children }) {
  const isFocused = useIsFocused();
  useEffect(() => {
    let active = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    let timer;
    const refresh = () => {
      if (!isFocused || !active) return;
      onClockChange(true);
      if (fixedTime == null) timer = setTimeout(refresh, 60000 - Date.now() % 60000);
    };
    refresh();
    const subscription = AppState.addEventListener('change', state => {
      const nextActive = state === 'active';
      if (active === nextActive) return;
      active = nextActive;
      clearTimeout(timer);
      if (active && !isFocused) onZoneChange(getScheduleTimeZone(plannerNow()));
      else if (active) refresh();
      else onClockChange(false);
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [fixedTime, isFocused, onClockChange, onZoneChange]);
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

function initialScheduleDay(schedule, autoSelect, weeklyPlan, now = new Date(plannerNow())) {
  const first = getInitialScheduleDate(schedule, now, autoSelect);
  if (!autoSelect || !weeklyPlan?.blocks?.length) return first;
  const { getStudyBlocks } = require("../../utils/weeklyPlanner");
  const upcoming = getStudyBlocks(schedule, weeklyPlan).find(block => block.end > now && block.start < first);
  return upcoming ? normalizeCalendarDate(new Date(upcoming.start)) : first;
}

function LoadedSchedule({ route, navigation }) {
  const clock = useTimeFormat();
  const { global: globalSettings, schedule, schedules, lang } = useScheduleData();
  // A live editor submits individual classes to the server. The local schedule draft stays read-only.
  const readOnly = !!schedule.liveCode;
  const canAddClass = !readOnly || (schedule.version > 0 && canEditLiveSchedule(schedule, 'addClass'));
  const canEditClass = !readOnly || (schedule.version > 0 && ['updateClass', 'changeTime', 'deleteClass']
    .some(permission => canEditLiveSchedule(schedule, permission)));
  const { drawerProgress } = useNotificationDrawer();
  const { setGlobalDraft, setScheduleDraft, getDraftData, editLiveClass } = useScheduleActions();
  const { isPremium } = useAccountAccess();
  const { saveTask, toggleCompleted } = useTaskActions({ isPremium });
  const {
    tabBarHeight, preferredScheduleView = 'week', setPreferredScheduleView,
    weekZoom: savedZoom, setWeekZoom,
  } = useScheduleLayout();
  const weekZoom = Number.isFinite(savedZoom) ? clampWeekZoom(savedZoom) : 100;
  const changeWeekZoom = useCallback((direction) => {
    const next = direction === 0 ? 100 : clampWeekZoom(weekZoom + direction * 10);
    if (next === weekZoom) return false;
    setWeekZoom(next);
    return true;
  }, [setWeekZoom, weekZoom]);
  const insets = useSafeAreaInsets();
  const navigationPlacement = useNavigationPlacement();
  const sideNavigation = navigationPlacement !== 'bottom';
  // The expanded sidebar shows a month calendar, so the toolbar needs neither a calendar button nor a week strip.
  const sidebarCalendar = navigationPlacement === 'sidebar';
  const { width, height, windowClass, isShort } = useWindowClass();
  const sidebarWidth = sidebarCalendar ? SIDEBAR_WIDTH : RAIL_WIDTH;
  const contentWidth = width - (insets.left || 0) - (insets.right || 0) - sidebarWidth;
  // In portrait, keep the preferred view while temporarily showing a day if the sidebar crowds the week.
  const weekViewAvailable = sideNavigation && !isShort && (windowClass !== 'medium'
    || getWeekGridDayWidth(contentWidth, getWeekGridDayIndexes(schedule).length) >= MIN_WEEK_DAY_COLUMN);
  const cycleAvailable = weekViewAvailable && windowClass === 'xlarge' && normalizeScheduleRepeat(schedule?.repeat) > 1;
  const cycleView = cycleAvailable && preferredScheduleView === 'cycle';
  const weekView = weekViewAvailable && preferredScheduleView !== 'day';
  // Only a switch the user asks for fades the view in; a resize that changes the view does not.
  const [fadeView, setFadeView] = useState(null);
  // Every change to a class can be undone for a moment from the bar it brings up, and later with the keys.
  const [notice, setNotice] = useState(null);
  const changes = useLessonChanges(schedule, setScheduleDraft, (change) => setNotice(change.text ? change : null), {
    fileLibrary: globalSettings?.fileLibrary, getDraftData,
  });
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), NOTICE_TIME);
    return () => clearTimeout(timer);
  }, [notice]);
  const noticeNote = useMemo(() => {
    const weeks = notice?.scope === 'series' && notice.getSeriesInfo?.().sharedWeeks;
    return weeks?.length ? t('schedule.scope.shared_weeks', lang, { count: weeks.length, weeks: weeks.join(', ') }) : null;
  }, [lang, notice]);
  // The weeks chosen for one change are kept for the next ones.
  const [changeScope, setChangeScope] = useState(null);
  const switchView = useCallback((view) => {
    setFadeView(view);
    setPreferredScheduleView(view);
  }, [setPreferredScheduleView]);
  const reduceMotion = useReducedMotionPreference();
  const [moveDraft, setMoveDraft] = useState(null);
  // The week opens up for adding classes anywhere: while Shift is held, or from the toolbar until pressed again.
  const weekEdit = useWeekEditMode(!readOnly && Platform.OS === "web" && weekView && !moveDraft);
  // A class picked in the edit bar or copied, placed by the next clicks on free cells; and one carried there by the mouse.
  const [brush, setBrush] = useState(null);
  const [carried, setCarried] = useState(null);
  const copiedRef = useRef(null);
  const pointedRef = useRef(null);
  useEffect(() => {
    setMoveDraft(null);
    setNotice(null);
    setChangeScope(null);
    copiedRef.current = null;
  }, [schedule?.id]);
  useEffect(() => {
    if (!weekEdit.editing) setBrush(null);
  }, [schedule?.id, weekEdit.editing]);

  const safeTabBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const dynamicBottomOffset = safeTabBarHeight + getFloatingActionGap(globalSettings);

  const fixedTime = usePlannerClock();
  const previousTime = useRef(fixedTime);
  const autoSelectLessonDay = fixedTime == null && globalSettings?.autoSelectLessonDay !== false;
  const weeklyPlan = globalSettings?.weeklyPlan;
  const [timeZone, setTimeZone] = useState(() => getScheduleTimeZone(plannerNow()));
  const [currentDayNumber, setCurrentDayNumber] = useState(() => (
    getCalendarDayNumber(initialScheduleDay(schedule, autoSelectLessonDay, weeklyPlan))
  ));
  const currentDate = useMemo(() => dateFromCalendarDayNumber(currentDayNumber), [currentDayNumber, timeZone]);
  // Today returns to the day the schedule opens on, which moves on once that day's classes end.
  const [{ homeDay, today }, setDays] = useState(() => ({
    homeDay: currentDayNumber, today: getCalendarDayNumber(plannerNow()),
  }));
  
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
  const selectOnResumeRef = useRef(AppState.currentState === 'inactive' || AppState.currentState === 'background');
  const checkZoneOnResume = useRef(selectOnResumeRef.current);
  useEffect(() => () => {
    if (lessonOpenFrameRef.current !== null) cancelAnimationFrame(lessonOpenFrameRef.current);
  }, []);
  const [pendingLessonViewIntent, setPendingLessonViewIntent] = useState(null);
  const lessonViewIntent = route?.params?.lessonViewIntent;

  const [editor, setEditor] = useState(null);
  const editorDate = useMemo(() => {
    if (editor?.dayNumber == null) return currentDate;
    const date = dateFromCalendarDayNumber(editor.dayNumber);
    return +date === +editor.date ? editor.date : date;
  }, [editor, currentDate, timeZone]);
  const editorVisible = !!editor && editor.source.id === schedule.id && (editor.source.liveCode
    ? editor.source.liveCode === schedule.liveCode && (editor.lesson.index == null ? canAddClass : canEditClass)
    : !readOnly);
  if (editor && !editorVisible) setEditor(null);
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
  const [viewerSelection, setViewerSelection] = useState(null);
  const viewingLesson = viewerSelection?.lesson;
  const [lessonMenu, setLessonMenu] = useState(null);
  const [lessonTaskDraft, setLessonTaskDraft] = useState(null);
  const calendarAnchorRef = useRef(null);
  const { hasPresentedSheets } = useBottomSheetPresentation();
  const keyBindings = useKeyBindings();
  const dialog = useAppDialog();
  const deleteLesson = useLessonDeletion(changes.record);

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

    setCurrentDayNumber(getCalendarDayNumber(nextDate));
  }, []);

  const goToDate = useCallback((targetDateInput, animated = true) => {
    const targetDate = normalizeCalendarDate(targetDateInput);
    if (!targetDate) return;

    // A widget can request a day before focus returns and replaces the old pager.
    if (checkZoneOnResume.current) {
      const zone = getScheduleTimeZone(plannerNow());
      if (zone !== timeZone) {
        setTimeZone(zone);
        handleDateChange(targetDate);
        return;
      }
    }
    if (dayPagerRef.current) {
      dayPagerRef.current.navigateToDate(targetDate, { animated });
      return;
    }

    handleDateChange(targetDate);
  }, [handleDateChange, timeZone]);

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
  const { request: dateRequest, finishRequest: finishDateRequest } = scheduleDate || {};
  const handledDateRequestRef = useRef(null);
  useEffect(() => {
    if (!dateRequest || handledDateRequestRef.current === dateRequest) return;
    if (dateRequest.scheduleId === schedule.id) {
      selectOnResumeRef.current = false;
      if (checkZoneOnResume.current) handleDateChange(dateRequest.date);
      else goToDate(dateRequest.date, true);
    } else if (dateRequest.fromScheduleId === schedule.id && schedules.some(item => item.id === dateRequest.scheduleId)) {
      // The inbox requested a switch, but its previous schedule is still visible.
      return;
    }
    handledDateRequestRef.current = dateRequest;
    finishDateRequest(dateRequest);
  }, [dateRequest, finishDateRequest, goToDate, handleDateChange, schedule.id, schedules]);

  const handleClockChange = useCallback((active) => {
    if (!active) {
      selectOnResumeRef.current = true;
      checkZoneOnResume.current = true;
      return;
    }
    const now = new Date(plannerNow());
    const zone = checkZoneOnResume.current ? getScheduleTimeZone(now.getTime()) : timeZone;
    checkZoneOnResume.current = false;
    if (zone !== timeZone) setTimeZone(zone);
    const nextDay = initialScheduleDay(schedule, autoSelectLessonDay, weeklyPlan, now);
    const dayNumber = getCalendarDayNumber(now);
    const homeDay = getCalendarDayNumber(nextDay);
    setDays(previous => previous.today === dayNumber && previous.homeDay === homeDay
      ? previous : { homeDay, today: dayNumber });
    if (previousTime.current !== fixedTime) {
      previousTime.current = fixedTime;
      setCurrentDayNumber(homeDay);
    }
    if (selectOnResumeRef.current && autoSelectLessonDay) {
      if (zone !== timeZone) setCurrentDayNumber(homeDay);
      else goToDate(nextDay, false);
    }
    selectOnResumeRef.current = false;
  }, [schedule, autoSelectLessonDay, weeklyPlan, fixedTime, goToDate, timeZone]);

  const openEditorTimerRef = useRef(null);

  useEffect(() => () => {
    if (openEditorTimerRef.current) clearTimeout(openEditorTimerRef.current);
  }, [schedule.id, schedule.liveCode, canEditClass]);

  const openViewer = useCallback((lesson, date) => {
    setViewerSelection({ lesson, dateKey: date && getCalendarDayKey(date), scheduleId: schedule?.id });
    setViewerVisible(true);
  }, [schedule?.id]);
  const closeViewer = useCallback(() => setViewerVisible(false), []);
  // Pages keep stable handlers while the selected day and the schedule change.
  const latestRef = useRef(null);
  latestRef.current = { currentDate, schedule, dialog, lang, makeChange: changes.make };
  const restoreDay = useCallback((date, source) => {
    const { makeChange, dialog: prompt, lang: language } = latestRef.current;
    if (!makeChange(previous => isLessonDraftCurrent(source, previous) && hasOneTimeDay(previous, date)
      ? restoreRegularDay(previous, date) : previous)) {
      prompt.alert({ title: t("common.error", language), message: t("schedule.one_time.changed", language) });
    }
  }, []);
  const confirmRestoreDay = useCallback(async (date) => {
    const source = latestRef.current.schedule;
    if (await dialog.confirm({
      title: t("schedule.one_time.restore_title", lang),
      message: t("schedule.one_time.restore_message", lang),
      confirmLabel: t("schedule.one_time.restore_confirm", lang),
      destructive: true,
    })) restoreDay(date, source);
  }, [dialog, lang, restoreDay]);
  // Classes on a day with one-time changes are not part of the cycle, so the cycle editors cannot change them.
  const isDayLocked = useCallback((...dates) => {
    const { schedule: current, dialog: prompt, lang: language } = latestRef.current;
    const date = dates.find(item => hasOneTimeDay(current, item));
    if (!date) return false;
    prompt.confirm({
      title: t("schedule.one_time.title", language),
      message: t("schedule.one_time.locked", language),
      confirmLabel: t("schedule.one_time.restore", language),
    }).then(confirmed => confirmed && restoreDay(date, current));
    return true;
  }, [restoreDay]);
  const openEditor = useCallback((lesson, initialTarget = null, date = latestRef.current.currentDate) => {
    const { schedule: source } = latestRef.current;
    if (!source.liveCode && isDayLocked(date)) return;
    const dayNumber = getCalendarDayNumber(date);
    setViewerVisible(false);
    if (openEditorTimerRef.current) clearTimeout(openEditorTimerRef.current);
    openEditorTimerRef.current = setTimeout(() => {
      openEditorTimerRef.current = null;
      const current = latestRef.current;
      if (!isEditorSourceCurrent(source, current.schedule) || (source.liveCode && !matchesLiveClass(source, date, lesson))) {
        current.dialog.alert({ title: t("common.error", current.lang), message: t("schedule.scope.changed", current.lang) });
        return;
      }
      setEditor({ lesson, initialTarget, date, dayNumber, source });
    }, 100);
  }, [isDayLocked]);

  const openNewLessonEditor = useCallback((date, placement) => {
    const { schedule: source, currentDate: selectedDate } = latestRef.current;
    if (!source.liveCode && isDayLocked(date || selectedDate)) return;
    if (openEditorTimerRef.current) clearTimeout(openEditorTimerRef.current);
    setEditor({
      source,
      lesson: { index: null, subjectId: null, ...placement },
      initialTarget: { type: "subject" },
      date: date || selectedDate,
      dayNumber: date || source.liveCode ? getCalendarDayNumber(date || selectedDate) : null,
    });
  }, [isDayLocked]);

  const createRequest = route?.params?.createRequest;
  useEffect(() => {
    if (!createRequest || !schedule) return;
    navigation?.setParams?.({ createRequest: undefined });
    if (!canAddClass) return;
    triggerHaptic("open");
    openNewLessonEditor();
  }, [createRequest, navigation, openNewLessonEditor, schedule, canAddClass]);

  const openWeekLesson = useCallback((date, lesson) => {
    handleDateChange(date);
    openViewer(lesson, date);
  }, [handleDateChange, openViewer]);

  const editWeekLesson = useCallback((date, lesson) => {
    handleDateChange(date);
    openEditor(lesson, null, date);
  }, [handleDateChange, openEditor]);

  // A cell asks for its slot, or for a time of its own ({ start, end }). `beside` keeps that time when another class has it.
  const addWeekLesson = useCallback((date, slotNumber, customTime, { beside = false } = {}) => {
    handleDateChange(date);
    openNewLessonEditor(date, { slotNumber, customTime, beside });
  }, [handleDateChange, openNewLessonEditor]);

  const showTimeFull = () => dialog.alert({
    title: t('schedule.scope.time_full_title', lang),
    message: t('schedule.scope.time_full', lang, { count: MAX_CONCURRENT_LESSONS }),
  });
  const addLessonBeside = (date, { slotNumber, timeInfo }) => {
    const times = getPreparedDay(date).cards.map(card => card?.timeInfo);
    if (isLessonTimeFull(timeInfo, times)) return showTimeFull();
    addWeekLesson(date, slotNumber, slotNumber == null ? { start: timeInfo.start, end: timeInfo.end } : undefined, { beside: true });
  };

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

  const { record: recordChange } = changes;
  const deleteWeekLesson = useCallback(async (date, lesson) => {
    if (await deleteLesson(lesson, getScheduleDayIndex(date), calculateScheduleWeek(schedule, date), date)) {
      setViewerVisible(false);
    }
  }, [deleteLesson, schedule]);

  const selectLessonToMove = (date, lesson, { fromViewer = false } = {}) => {
    if (isDayLocked(date)) return;
    setMoveDraft({ source: { date, lesson }, fromViewer });
    closeViewer();
  };
  // Cancelling a move started from the class details returns to them.
  const closeMoveSheet = () => {
    if (moveDraft?.fromViewer) setViewerVisible(true);
    setMoveDraft(null);
  };

  const getLessonMoveCheck = useCallback((source) => createLessonMoveCheck(schedule, source), [schedule]);
  const getSwapTargets = useCallback((first, second) => getLessonSwapTargets(schedule, first, second), [schedule]);
  // Check the other weeks only when the user asks to change the whole series.
  const applyLessonChange = (run, { text, weeks = [], scope, week, getSeriesInfo } = {}) => {
    const scopes = weeks.length > 1 ? [
      { id: 'week', label: t('common.week', lang, { week }) },
      { id: 'series', label: t('schedule.scope.weeks', lang, { weeks: weeks.join(', ') }) },
    ] : null;
    if (!changes.make(run, { text, scope, scopes, getSeriesInfo })) {
      if (scope === 'series' && getSeriesInfo?.().seriesFull) showTimeFull();
      else dialog.alert({ title: t("common.error", lang), message: t("schedule.week_grid.move_failed", lang) });
      return false;
    }
    setMoveDraft(null);
    closeViewer();
    triggerHaptic("success");
    return true;
  };
  const rescopeChange = (scope) => {
    if (changes.remake(scope)) setChangeScope(scope);
    else if (scope === 'series' && notice?.getSeriesInfo?.().seriesFull) showTimeFull();
  };
  const undoChange = () => {
    setNotice(null);
    return changes.undo();
  };
  const getScope = (weeks, usual) => (weeks.length > 1 ? changeScope || usual : 'week');
  const getSourceWeeks = ({ date, lesson }) => (
    getLessonSeriesContext(schedule, getScheduleDayIndex(date), calculateScheduleWeek(schedule, date), lesson.index).selection.weeks
  );
  // `target` is a slot ({ slotNumber }) or an own time ({ startTime, endTime }); a class keeps its time unless asked.
  // `beside` means the grid already showed the class next to the one that has this time.
  const moveLesson = (source, date, target, { beside = false, text = t('schedule.scope.moved', lang) } = {}) => {
    if (isDayLocked(source.date, date)) return;
    const plan = planLessonMove(schedule, source, date, target);
    const overlaps = beside && plan.canOverlap;
    if (plan.status !== 'available' && !overlaps) {
      setMoveDraft({ source, date, target, beside });
      closeViewer();
      return;
    }
    const { weeks } = plan.context.selection;
    const week = calculateScheduleWeek(schedule, source.date);
    const id = generateId();
    applyLessonChange((previous, scope) => (
      moveScheduleLesson(previous, source, date, target, id, scope, overlaps || scope === 'series' ? 'overlap' : undefined)
    ), {
      text, weeks, scope: getScope(weeks, 'week'), week,
      getSeriesInfo: () => {
        const series = planLessonMove(schedule, source, date, target, 'series');
        const sharedWeeks = series.entries.filter(entry => entry.blocked && entry.week !== week).map(entry => entry.week);
        return { sharedWeeks, seriesFull: series.reason === 'full' };
      },
    });
  };
  const commitMove = (source, date, target, scope, conflictAction) => {
    if (isDayLocked(source.date, date)) return false;
    const id = generateId();
    const result = applyLessonChange((previous) => moveScheduleLesson(previous, source, date, target, id, scope, conflictAction), {
      text: t('schedule.scope.moved', lang),
    });
    // The day view follows the class to its new day; the week already shows it.
    if (result !== false && !weekView) goToDate(date);
    return result;
  };
  // The grid already showed a stretched class beside any class whose time it now shares.
  const resizeLesson = (source, target) => moveLesson(source, source.date, target, { beside: true, text: t('schedule.scope.resized', lang) });
  const swapOnDrop = (first, second) => {
    if (isDayLocked(first.date, second.date)) return;
    const weeks = [...new Set([...getSourceWeeks(first), ...getSourceWeeks(second)])].sort((left, right) => left - right);
    const firstId = generateId();
    const secondId = generateId();
    applyLessonChange((previous, scope) => swapScheduleLessons(previous, first, second, firstId, secondId, scope, 'overlap'), {
      text: t('schedule.scope.swapped', lang), weeks, scope: getScope(weeks, 'week'), week: calculateScheduleWeek(schedule, first.date),
    });
  };
  // Adds a copy of a class, or a new class of a subject: it repeats like the class it was copied from, or every week,
  // unless another week already has a class at that time.
  const placeLesson = (source, date, target) => {
    if (isDayLocked(date)) return;
    const copy = source.copy === true ? pickLessonCopy(schedule, source) : source.copy;
    const plan = planLessonCopy(schedule, copy, date, target);
    if (plan.timeFull) return showTimeFull();
    const id = generateId();
    applyLessonChange((previous, scope) => pasteLessonCopy(previous, copy, date, target, id, scope), {
      text: t(source.date ? 'schedule.scope.copied' : 'schedule.scope.added', lang),
      weeks: plan.weeks, scope: plan.sharedWeeks.length ? 'week' : getScope(plan.weeks, 'series'), week: calculateScheduleWeek(schedule, date),
      getSeriesInfo: () => plan,
    });
  };
  const copyLesson = (date, lesson) => {
    copiedRef.current = { date, lesson, copy: pickLessonCopy(schedule, { date, lesson }) };
    return copiedRef.current;
  };
  // The class to copy from the menu is picked for the next clicks, on a week open for them.
  const startCopying = (date, lesson) => {
    setBrush(copyLesson(date, lesson));
    closeViewer();
    weekEdit.open();
  };
  const getSubjectSource = useCallback((subjectId) => (subjectId == null ? null : {
    lesson: { index: null, subjectId, slotNumber: null, data: {} },
    copy: { lesson: { subjectId }, mode: 'all', weeks: getScheduleWeekNumbers(schedule.repeat), week: 1 },
  }), [schedule.repeat]);
  const pickSubject = useCallback((subjectId) => setBrush(getSubjectSource(subjectId)), [getSubjectSource]);
  const carrySubject = useCallback((subjectId) => setCarried(getSubjectSource(subjectId)), [getSubjectSource]);
  const getSubjectName = (subjectId) => schedule.subjects?.find(subject => subject.id === subjectId)?.name || '';
  const describeSwap = (first, second) => {
    const describe = ({ date, lesson }) => t('schedule.scope.swap_line', lang, {
      name: getSubjectName(lesson.subjectId),
      week: calculateScheduleWeek(schedule, date),
      day: date.toLocaleDateString(t('locale', lang), { weekday: 'short' }),
      time: clock.range(lesson.timeInfo.start, lesson.timeInfo.end, '–'),
    });
    return `${describe(first)} ↔ ${describe(second)}\n\n${t('schedule.scope.swap_hint', lang)}`;
  };
  const swapLessons = async (first, second) => {
    if (isDayLocked(first.date, second.date)) return false;
    if (!await dialog.confirm({
      title: t('schedule.scope.swap_title', lang),
      message: describeSwap(first, second),
      confirmLabel: t('schedule.scope.swap_title', lang),
    })) return false;
    const firstId = generateId();
    const secondId = generateId();
    return applyLessonChange((previous) => swapScheduleLessons(previous, first, second, firstId, secondId), {
      text: t('schedule.scope.swapped', lang),
    });
  };
  const handleMoveSheetSwap = async (first, second) => {
    const swapped = await swapLessons(first, second);
    if (swapped && !weekView) goToDate(second.date);
    return swapped;
  };

  const buildLessonTaskContext = useCallback((lesson, date = currentDate) => {
    if (!schedule?.id || !lesson) return null;

    const draft = createTaskDraftFromLessonContext(schedule, lesson, date, undefined, new Date(plannerNow()));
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

    // A widget or notification can choose its day before the app or tab regains focus.
    selectOnResumeRef.current = false;
    setCalendarVisible(false);
    setEditor(null);
    handleDateChange(targetDate);
    goToDate(targetDate, false);
    setViewerSelection({
      scheduleId: schedule.id,
      dateKey: getCalendarDayKey(targetDate),
      lesson: viewerLesson(occurrence),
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
    if (pendingLessonViewIntent.legacyLessonId) {
      const match = findLegacyLesson(schedule, pendingLessonViewIntent.legacyLessonId);
      if (match?.date) openLessonViewerFromRef({ scheduleId: schedule.id, date: match.date, lessonIndex: match.lessonIndex });
      else if (match) openViewer(match.lesson);
    } else {
      openLessonViewerFromRef(pendingLessonViewIntent.lessonRef);
    }
  }, [editorVisible, openLessonViewerFromRef, openViewer, pendingLessonViewIntent, schedule, schedules, setGlobalDraft]);

  const viewerDateKey = viewerSelection?.dateKey;
  const liveViewingLesson = useMemo(() => {
    if (!viewingLesson || !schedule) return viewingLesson;
    // Once another day is shown the details close; until they are gone they keep the class that was chosen.
    if (viewerDateKey && viewerDateKey !== getCalendarDayKey(currentDate)) return viewingLesson;

    const lessonIndex = Number(viewingLesson.index);
    if (!Number.isInteger(lessonIndex)) return viewingLesson;

    if (schedule.liveCode && schedule.version > 0) {
      // A different class may occupy this slot after an owner update.
      const occurrence = resolveOccurrenceFromLessonContext(schedule, viewingLesson, currentDate);
      return occurrence ? viewerLesson(occurrence) : null;
    }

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
  const handleToggleTask = (task) => {
    triggerHaptic(task.completed ? "selection" : "success");
    toggleCompleted({ scheduleId: schedule.id, task });
  };
  const scheduleTasks = schedule?.tasks;
  const scheduleRepeat = schedule?.repeat;
  const scheduleStartingWeek = schedule?.starting_week;
  // A live edit can reorder a day without rewriting a follower's private task references.
  const liveTaskRefs = useMemo(() => {
    if (!schedule.liveCode || !schedule.version || !schedule.tasks?.length) return null;
    const resolve = createLessonRefResolver(schedule);
    const refs = new Map();
    for (const task of schedule.tasks) {
      const ref = task?.lessonRef;
      if (!ref?.date || (!ref.seriesId && !ref.subjectId)) continue;
      const occurrence = resolve(ref);
      refs.set(task, occurrence && { ...ref, lessonIndex: occurrence.lessonIndex, weekKey: occurrence.weekKey });
    }
    return refs;
  }, [schedule]);
  const lessonRefForTask = useCallback(task => (
    liveTaskRefs?.has(task) ? liveTaskRefs.get(task) : task?.lessonRef
  ), [liveTaskRefs]);
  const lessonTaskIndex = useMemo(() => {
    const byDate = new Map();
    const undated = new Map();
    if (!scheduleId || !Array.isArray(scheduleTasks) || !scheduleTasks.length) {
      return { byDate, undated, timing: null };
    }
    const timing = { repeat: scheduleRepeat, starting_week: scheduleStartingWeek };
    const increment = (map, key) => map.set(key, (map.get(key) || 0) + 1);

    for (const task of scheduleTasks) {
      const taskRef = lessonRefForTask(task);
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
  }, [lessonRefForTask, scheduleId, scheduleRepeat, scheduleStartingWeek, scheduleTasks]);

  const getRelatedTasks = useCallback((lesson, date) => {
    if (!Array.isArray(schedule?.tasks) || !schedule.tasks.length) return [];
    const lessonRef = createLessonRefForDate(schedule, lesson, date);
    if (lessonRef?.lessonIndex == null) return [];

    return schedule.tasks.filter((task) => {
      const taskRef = lessonRefForTask(task);
      if (taskRef?.lessonIndex == null || Number(taskRef.lessonIndex) !== lessonRef.lessonIndex) return false;
      if (taskRef.scheduleId && taskRef.scheduleId !== lessonRef.scheduleId) return false;
      if (taskRef.date && taskRef.date !== lessonRef.date) return false;
      if (taskRef.dayIndex != null && Number(taskRef.dayIndex) !== lessonRef.dayIndex) return false;
      return !taskRef.weekKey || taskRef.weekKey === lessonRef.weekKey;
    });
  }, [lessonRefForTask, schedule]);
  const relatedTasks = useMemo(() => (
    viewerVisible ? getRelatedTasks(liveViewingLesson, currentDate) : []
  ), [currentDate, getRelatedTasks, liveViewingLesson, viewerVisible]);
  const getLessonTaskCount = useCallback((lesson, date) => {
    const { byDate, undated, timing } = lessonTaskIndex;
    if ((!byDate.size && !undated.size) || !lesson || !Number.isInteger(lesson.index)) return 0;

    const targetDate = date === undefined ? new Date(plannerNow()) : date;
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

  const { schedule: weekLessons, dateLessons, start_time, duration, breaks, slotDurations } = schedule;
  const timetable = useMemo(() => ({
    id: scheduleId, schedule: weekLessons, dateLessons, repeat: scheduleRepeat, starting_week: scheduleStartingWeek,
    start_time, duration, breaks, slotDurations,
  }), [scheduleId, weekLessons, dateLessons, scheduleRepeat, scheduleStartingWeek, start_time, duration, breaks, slotDurations]);
  const getPreparedDay = useMemo(() => prepareScheduleDays(timetable), [timetable]);
  const renderDay = useCallback((date, decorationsReady, moving, active) => (
      <DayPage
         date={date}
         dayData={getPreparedDay(date)}
         getLessonTaskCount={getLessonTaskCount}
         decorationsReady={decorationsReady}
         moving={moving}
         headerHeight={dayContentTop}
         onActiveEdges={Platform.OS === 'ios' && dayContentTop > 0 && active ? setActiveEdges : undefined}
         openViewer={openViewer} openEditor={canEditClass ? openEditor : undefined}
         handleAddLesson={canAddClass ? openNewLessonEditor : undefined}
         onRestoreDay={readOnly ? undefined : confirmRestoreDay}
         // Only a day without classes has something to animate, so other days do not render again when shown.
         poseActive={active && !getPreparedDay(date).timeline.length}
      />
  ), [dayContentTop, getPreparedDay, getLessonTaskCount, openViewer, openEditor, openNewLessonEditor, canEditClass, canAddClass, readOnly, confirmRestoreDay]);

  const PlannedWork = weekView && !cycleView && globalSettings?.weeklyPlan?.blocks?.length
    ? require("./components/PlannedWork").default : null;
  const weekStartTime = getLastMondayDate(currentDate).getTime();
  // Zones with the same offset on Monday can disagree about later local midnights.
  const cycleGrids = useMemo(() => (
    cycleView ? buildCycleGrids(timetable, new Date(weekStartTime), getPreparedDay, MIN_WEEK_SLOTS) : []
  ), [cycleView, getPreparedDay, timetable, weekStartTime, timeZone]);
  const weekGrid = useMemo(() => {
    if (!weekView) return null;
    const selected = cycleGrids.find(({ grid }) => grid.weekStart.getTime() === weekStartTime);
    return selected?.grid ?? buildWeekGrid(timetable, new Date(weekStartTime), getPreparedDay, { minSlots: MIN_WEEK_SLOTS, fitWeek: true });
  }, [cycleGrids, weekView, timetable, weekStartTime, getPreparedDay, timeZone]);
  // How many classes of each subject the shown weeks have.
  const subjectCounts = useMemo(() => {
    const counts = new Map();
    (cycleView ? cycleGrids.map(({ grid }) => grid) : [weekGrid]).flatMap((grid) => grid?.days || []).forEach((day) => (
      day.lessons?.forEach(({ subjectId }) => counts.set(subjectId, (counts.get(subjectId) || 0) + 1))
    ));
    return counts;
  }, [cycleGrids, cycleView, weekGrid]);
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
  const homeWeekStart = getLastMondayDate(dateFromCalendarDayNumber(homeDay)).getTime();
  const showsToday = cycleView
    ? cycleGrids.some(({ grid }) => grid.weekStart.getTime() === homeWeekStart)
    : weekView ? weekStartTime === homeWeekStart : currentDayNumber === homeDay;
  const dayTitle = sideNavigation ? (() => {
    const sameYear = currentDate.getFullYear() === new Date(plannerNow()).getFullYear();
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

  if (viewerVisible && viewerSelection && (!liveViewingLesson || viewerSelection.scheduleId !== schedule?.id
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
  // The cycle's weeks share the width while each keeps a readable size; narrower windows scroll them sideways.
  const cycleFits = cycleGrids.length * (CYCLE_WEEK_MIN_WIDTH + CYCLE_GAP) + CYCLE_GAP <= contentWidth;
  const CycleContainer = cycleFits ? View : ScrollView;
  // The sidebar keeps the width the user chose; a panel that would squeeze the days floats over them instead.
  const inspectorDocked = (windowClass === 'large' || windowClass === 'xlarge')
    && getWeekGridDayWidth(contentWidth - inspectorWidth, weekGrid?.days.length) >= MIN_WEEK_DAY_COLUMN;

  const lessonMenuItems = lessonMenu ? [
    { key: "open", label: t("common.open", lang), icon: Info, onPress: () => openWeekLesson(lessonMenu.date, lessonMenu.lesson) },
    { key: "edit", label: t("common.edit", lang), icon: PencilSimple, onPress: () => editWeekLesson(lessonMenu.date, lessonMenu.lesson) },
    { key: "beside", label: t("schedule.week_grid.add_beside", lang), icon: Plus, onPress: () => addLessonBeside(lessonMenu.date, lessonMenu.lesson) },
    ...(Platform.OS === "web" ? [
      { key: "copy", label: t("schedule.week_grid.copy", lang), icon: Copy, onPress: () => startCopying(lessonMenu.date, lessonMenu.lesson) },
    ] : []),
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
              && (weekView || !id.startsWith("weekZoom"))
              && ((id !== "viewDay" && id !== "viewWeek") || weekViewAvailable))
              .map(({ id }) => `${keyBindings[id]} — ${t(`settings.keyboard.actions.${id}`, lang)}`),
            t("schedule.header.shortcuts_help", lang),
            ...(sideNavigation ? [t("schedule.header.shortcuts_customize", lang)] : []),
          ].join("\n"),
        });
        return true;
      case "close":
        if (moveDraft) {
          closeMoveSheet();
          return true;
        }
        if (brush) {
          setBrush(null);
          return true;
        }
        if (!inspectorLesson) return false;
        closeViewer();
        return true;
      case "today":
        goToToday();
        return true;
      case "weekZoomIn":
      case "weekZoomOut":
      case "weekZoomReset":
        if (!weekView || moveDraft) return false;
        changeWeekZoom(shortcut === "weekZoomReset" ? 0 : shortcut === "weekZoomIn" ? 1 : -1);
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
        if (!canAddClass) return false;
        openNewLessonEditor();
        return true;
      case "edit":
        if (!canEditClass || !inspectorLesson) return false;
        openEditor(inspectorLesson);
        return true;
      case "undo":
        return !readOnly && undoChange();
      case "redo":
        return !readOnly && changes.redo();
      case "copy": {
        // Selected text is copied by the browser.
        if (readOnly || !weekView || window.getSelection?.()?.toString()) return false;
        const { date, lesson } = pointedRef.current?.lesson ? pointedRef.current
          : { date: currentDate, lesson: inspectorLesson };
        if (!lesson) return false;
        copyLesson(date, lesson);
        setNotice({ text: t("schedule.scope.copy_ready", lang, { keys: keyBindings.pasteClass }) });
        return true;
      }
      case "paste":
        if (readOnly || !copiedRef.current || !pointedRef.current) return false;
        pointedRef.current.place(copiedRef.current);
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
  const LessonMoveSheet = moveDraft && !readOnly ? require('./components/LessonMoveSheet').default : null;
  const LiveScheduleNotice = readOnly && schedule.version > 0 ? require('./components/LiveScheduleNotice').default : null;
  const weekGridProps = {
    themeColors, lang, getLessonTaskCount,
    zoom: weekZoom, onZoom: hasPresentedSheets || moveDraft ? undefined : changeWeekZoom,
    cardStyle: globalSettings?.appearance?.lesson,
    selectedLesson: inspectorLesson ? { date: currentDate, index: inspectorLesson.index } : null,
    onLessonPress: openWeekLesson, onDayPress: openWeekDay,
    ...(canEditClass && { onLessonEdit: editWeekLesson }),
    ...(canAddClass && { onAddLesson: addWeekLesson }),
    ...(!readOnly && {
      onLessonDelete: deleteWeekLesson,
      onLessonMenu: (date, lesson, anchor) => setLessonMenu({ date, lesson, anchor }),
      onLessonDrop: moveLesson, onLessonSwap: swapOnDrop, onLessonResize: resizeLesson,
      onLessonAdd: placeLesson, onDragStart: () => setNotice(null), onPoint: (point) => { pointedRef.current = point; },
      getLessonMoveCheck, getLessonSwapTargets: getSwapTargets, editing: weekEdit.editing, brush, incoming: carried,
    }),
  };

  const weekStrip = !sidebarCalendar && (
    <WeekStrip
      key={timeZone}
      currentDate={currentDate}
      today={today}
      dayProgress={dayProgress}
      weekTransition={schedule ? weekTransition : undefined}
      weekProgress={schedule ? weekProgress : undefined}
      onSelectDate={goToDate}
    />
  );
  const dayPager = schedule && (
    <DayPager
      key={timeZone}
      ref={dayPagerRef}
      headerHeight={dayContentTop}
      weekTransition={weekTransition}
      weekProgress={weekProgress}
      dayProgress={dayProgress}
      date={currentDate}
      onDateChange={handleDateChange}
      renderDay={renderDay}
    />
  );

  const hasBackground = React.useContext(StudyBackgroundContext);
  return (
    // The week shows today's column live whichever day is selected.
    <ScheduleClock date={weekView ? new Date(plannerNow()) : currentDate} fixedTime={fixedTime}
      onClockChange={handleClockChange} onZoneChange={setTimeZone}>
    <Reanimated.View style={[styles.container, !hasBackground && screenColorStyle, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={{ flex: 1 }}>
      {LiveScheduleNotice && <LiveScheduleNotice key={`${schedule.id}:${schedule.liveCode}:${schedule.includeTasks}`}
        schedule={schedule} getPreparedDay={getPreparedDay} bottom={sideNavigation ? 16 : dynamicBottomOffset}
        themeColors={themeColors} lang={lang} reduceMotion={reduceMotion} />}
      {!!notice && (!notice.after || notice === changes.last) && (
        <LessonChangeBar text={notice.text} note={noticeNote} scopes={notice.scopes} scope={notice.scope} onScopeChange={rescopeChange}
          undoLabel={t('schedule.scope.undo', lang)} undoShortcut={sideNavigation ? keyBindings.undoChange : undefined}
          onUndo={notice.after ? undoChange : undefined} themeColors={themeColors}
          style={{ bottom: sideNavigation ? 16 : dynamicBottomOffset }} />
      )}
      {sideNavigation ? (
        <>
        {/* One toolbar for the day, the week and the cycle: only its title and the step of its arrows change. */}
        <Header
          currentDate={currentDate}
          onTodayPress={goToToday}
          onTitlePress={openCalendar}
          sideNavigation
          onAddLesson={canAddClass ? openNewLessonEditor : undefined}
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
          <WeekEditBar shown={weekEdit.editing} palette={weekEdit.locked} schedule={schedule} counts={subjectCounts} pickedSubjectId={brush?.lesson.subjectId}
            copiedName={brush?.date ? getSubjectName(brush.lesson.subjectId) : null} onPick={pickSubject} onCarry={carrySubject}
            canUndo={changes.canUndo} canRedo={changes.canRedo} onUndo={undoChange} onRedo={changes.redo}
            zoom={weekZoom} onZoom={changeWeekZoom} canZoomIn={weekZoom < MAX_WEEK_ZOOM} canZoomOut={weekZoom > MIN_WEEK_ZOOM}
            keyBindings={keyBindings} themeColors={themeColors} lang={lang} />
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
                  onToggleTask={inspectorLesson ? handleToggleTask : undefined}
                  onDeleted={recordChange}
                  onClose={closeViewer}
                  readOnly={readOnly} onEdit={canEditClass ? openEditor : undefined}
                  onMove={readOnly ? undefined : () => selectLessonToMove(currentDate, inspectorContent.lesson, { fromViewer: true })}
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
              onToggleTask={handleToggleTask}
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

      {LessonEditor && (
        <View 
          style={[StyleSheet.absoluteFill, { bottom: safeTabBarHeight }]}
          pointerEvents="box-none"
        >
          <DayScheduleProvider date={editorDate}>
            <LessonEditor
              lesson={editor.lesson}
              initialEditTarget={editor.initialTarget}
              minimizedInTabBar={usesNativeTabBar(globalSettings)}
              onPlaced={goToDate}
              liveSchedule={readOnly ? editor.source : undefined}
              onLiveSave={readOnly ? editLiveClass : undefined}
              onSaved={readOnly ? undefined : recordChange}
              onDelete={readOnly && !canEditLiveSchedule(schedule, 'deleteClass') ? undefined : async () => {
                if (!isEditorSourceCurrent(editor.source, schedule)) {
                  dialog.alert({ title: t("common.error", lang), message: t("schedule.scope.changed", lang) });
                  return;
                }
                if (await deleteLesson(editor.lesson, getScheduleDayIndex(editorDate), calculateScheduleWeek(schedule, editorDate), editorDate)) {
                  setEditor(current => current === editor ? null : current);
                  return true;
                }
                return false;
              }}
              onClose={() => setEditor(current => current === editor ? null : current)}
            />
          </DayScheduleProvider>
        </View>
      )}
      
      <DayScheduleProvider date={currentDate}>
        <LessonViewer
          visible={viewerVisible && !weekView}
          lesson={liveViewingLesson || viewingLesson}
          onDeleted={recordChange}
          relatedTasks={relatedTasks}
          onToggleTask={handleToggleTask}
          onClose={closeViewer}
          readOnly={readOnly} onEdit={canEditClass ? openEditor : undefined}
          onMove={readOnly ? undefined : () => selectLessonToMove(currentDate, liveViewingLesson, { fromViewer: true })}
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
