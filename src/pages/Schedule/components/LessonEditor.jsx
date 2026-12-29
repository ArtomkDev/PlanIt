import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  Keyboard,
  Easing,
  Platform,
  Animated,
} from "react-native";
import { useNavigation, usePreventRemove } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CaretLeft, PencilSimple } from "phosphor-react-native";
import { canEditLiveSchedule } from "../../../../functions/src/livePermissions.cjs";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { useDaySchedule } from "../../../context/DayScheduleProvider";
import { dateFromCalendarDayNumber, getCalendarDayNumber } from "../dayNavigation";
import { useAppDialog } from "../../../context/AppDialogContext";
import themes from "../../../config/themes";
import { BAR_HEIGHT, getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from "../../../config/layoutMetrics";
import { CONTROL_HEIGHT, SPACE, SURFACE, TYPE } from "../../../config/uiTokens";
import { SUBJECT_ICONS } from "../../../config/subjectIcons";
import {
  getContactIconComponent,
  getLinkIconComponent,
  getLinkTypeMeta,
  getTeacherContactTypeMeta,
} from "../../../config/contactTypes";
import { getTeacherAppearance, normalizeTeacherContacts } from "../../../utils/contactData";

import AppButton from "../../../components/ui/AppButton";
import BottomSheet, { SheetScrollView } from "../../../components/ui/BottomSheet";
import CloseButton from "../../../components/ui/CloseButton";
import IconButton from "../../../components/ui/IconButton";
import ScheduleTimeEditor from "../../../components/ScheduleTimeEditor";
import MinimizedEditorBar from "../../../components/ui/MinimizedEditorBar";

import LessonEditorMainScreen from "./LessonEditor/screens/MainScreen";
import { toggleSavedPattern } from "../../../config/classPatterns";
import LessonEditorSubjectColorScreen from "./LessonEditor/screens/ColorScreen";
import LessonEditorGradientEditScreen from "./LessonEditor/screens/GradientScreen";
import LessonEditorPickerScreen from "./LessonEditor/screens/PickerScreen";
import LessonEditorInputScreen from "./LessonEditor/screens/InputScreen";

import TeacherEditor from "./LessonEditor/forms/TeacherForm";
import LinkEditor from "./LessonEditor/forms/LinkForm";
import AdvancedColorPicker from "../../../components/ui/AdvancedColorPicker";
import SubjectMark from "../../../components/SubjectMark";
import UnsavedChangesBar from "../../Settings/components/UnsavedChangesBar";

import { t } from "../../../utils/i18n";
import { resolveStudyBackground } from "../../../utils/studyBackground";
import { triggerHaptic } from "../../../utils/haptics";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import useWindowClass from "../../../hooks/useWindowClass";
import {
  deleteLocalAttachmentCaches,
  normalizeAttachmentDraftList,
  normalizeAttachmentLibrary,
} from "../../../services/attachmentService";
import { getAttachmentDraftError } from "../../../utils/scheduleAttachments";
import {
  addMinutes,
  appendScheduleSlot,
  buildLessonTimes,
  buildScheduleSlots,
  createScheduleTimingDraft,
  extendScheduleSlots,
  findScheduleTimingConflict,
  formatLocalDateKey,
  formatScheduleConflictDay,
  getScheduleDateLessons,
  getScheduleDayLessons,
  materializeScheduleLessons,
  getDurationMinutes,
  MAX_CONCURRENT_LESSONS,
  normalizeScheduleRepeat,
  normalizeScheduleTiming,
  parseTimeToMinutes,
} from "../../../utils/scheduleTime";
import { removeScheduleEntity } from "../../../utils/scheduleDeletion";
import { getNextSubjectColor, getSubjectColorPatch } from "../../../utils/scheduleColors";
import { hasScheduleDataChanged } from "../../../utils/scheduleDataFingerprint";
import { getLiveEditErrorKey } from "../../../utils/liveScheduleData";
import { haveLessonsChanged, isLessonDraftCurrent, LESSON_EDIT_COLLECTIONS } from "../../../utils/scheduleLessonMove";
import {
  applyLessonEdit,
  getLessonRecurrenceSelection,
  getLessonSeriesContext,
  getLessonSeriesId,
} from "../../../utils/lessonRecurrence";

const deepClone = (data) => JSON.parse(JSON.stringify(data || []));
const generateLocalId = () => Date.now().toString(36) + Math.random().toString(36).substring(2, 8);


const EMPTY_ENTITY = Object.freeze({});
const normalizeTeacherIds = (source) => (
  Array.isArray(source?.teachers)
    ? source.teachers
    : (source?.teacher ? [source.teacher] : undefined)
);

const SCOPE_FIELDS = {
  people: ['teachers', 'teacher'], type: ['type'], location: ['building', 'room'],
  materials: ['links'], attachments: ['attachments'],
};

const LIVE_DETAILS = [...SCOPE_FIELDS.people, ...SCOPE_FIELDS.type, ...SCOPE_FIELDS.location, 'color', 'gradient'];
const LIVE_LESSON_FIELDS = [...LIVE_DETAILS, 'timeMode', 'startTime', 'endTime', 'slotNumber'];

function liveEditBlock(source, current) {
  if (!source) return null;
  if (current?.id !== source.id || current.liveCode !== source.liveCode || !current.version
    || current.sourceVersion !== source.sourceVersion) return 'schedule.live_edit.stale_version';
  if (['addClass', 'updateClass', 'changeTime', 'deleteClass'].some(permission =>
    canEditLiveSchedule(source, permission) && !canEditLiveSchedule(current, permission))) {
    return 'schedule.live_edit.access_changed';
  }
  return null;
}

function changedLiveCatalog(original, edited) {
  if (original === edited) return {};
  const { projectLiveSchedule } = require('../../../utils/scheduleValidation');
  const projected = projectLiveSchedule(edited, 'preview', false);
  const catalog = {};
  for (const collection of ['subjects', 'teachers', 'gradients']) {
    const baseline = new Map(original[collection].map(item => [item.id, item]));
    const changes = edited[collection].filter(item => hasScheduleDataChanged(baseline.get(item.id), item));
    if (!changes.length) continue;
    const items = new Map(projected[collection].map(item => [item.id, item]));
    if (changes.some(item => !items.has(item.id))) throw new Error('limit_reached');
    catalog[collection] = changes.map(item => items.get(item.id));
  }
  return catalog;
}

const getInitialScopes = (data, existingSubject) => Object.fromEntries(
  Object.entries(SCOPE_FIELDS).map(([group, fields]) => [
    group, existingSubject || fields.some(field => data[field] !== undefined) ? 'local' : 'global',
  ])
);

const getInitialEditorRoute = (initialEditTarget, dataSource, subjectId) => {
  const requestedTeacherId = initialEditTarget?.type === "teacher"
    ? initialEditTarget.teacherId
    : null;
  const canOpenRequestedTeacher = requestedTeacherId
    && (dataSource?.teachers || []).some((teacher) => teacher.id === requestedTeacherId);

  if (canOpenRequestedTeacher) {
    return {
      currentScreen: "teacherEditor",
      pickerType: null,
      editingItemData: requestedTeacherId,
    };
  }

  if (initialEditTarget?.type === "subject" || !subjectId) {
    const hasSubjects = (dataSource?.subjects || []).length > 0;
    return {
      currentScreen: hasSubjects ? "picker" : "input",
      pickerType: "subject",
      editingItemData: hasSubjects ? null : generateLocalId(),
    };
  }

  return {
    currentScreen: "main",
    pickerType: null,
    editingItemData: null,
  };
};

export default function LessonEditor({ lesson, initialEditTarget = null, onClose, onDelete, onPlaced, onSaved,
  liveSchedule, onLiveSave, minimizedInTabBar = false }) {
  const clock = useTimeFormat();
  const { global, schedule: currentSchedule, lang, user } = useScheduleData();
  const schedule = liveSchedule || currentSchedule;
  const { setGlobalDraft, setScheduleDraft, getDraftData } = useScheduleActions();
  const { getDayIndex, calculateCurrentWeek, currentDate } = useDaySchedule();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = useMemo(() => themes.getColors(mode, accent), [mode, accent]);
  const background = resolveStudyBackground(global?.appearance, 'schedule', themeColors.landscape);
  const Background = background ? require('../../../components/StudyBackground').default : null;
  const reduceMotion = useReducedMotionPreference();
  const { height: windowHeight, windowClass, isShort, supportsWideLayout } = useWindowClass();
  const dialogLayout = supportsWideLayout && !isShort && windowClass !== 'compact';
  const splitEditor = dialogLayout && windowClass !== 'medium';
  const iosSheet = Platform.OS === 'ios' && !dialogLayout;
  const isEditing = Number.isInteger(lesson?.index);
  const editorTitle = t(isEditing ? 'schedule.lesson_editor.edit' : 'schedule.lesson_editor.new_lesson', lang);
  const live = !!liveSchedule;
  const canAddClass = !live || canEditLiveSchedule(schedule, 'addClass');
  const canEditCatalog = !live || canEditLiveSchedule(schedule, 'updateClass');
  const canEditTiming = !live || canEditLiveSchedule(schedule, 'changeTime');
  const canDeleteClass = !live || canEditLiveSchedule(schedule, 'deleteClass');
  const canEditDetails = isEditing ? canEditCatalog : canAddClass;
  const canEditTime = isEditing ? canEditTiming : canAddClass;
  const livePending = useRef(false);
  const [savingLive, setSavingLive] = useState(false);
  const [liveFailure, setLiveFailure] = useState(null);
  const liveBlocked = liveFailure || liveEditBlock(liveSchedule, currentSchedule);
  const liveSaveLabel = live ? t(isEditing ? 'schedule.live_edit.save' : 'schedule.live_edit.add', lang) : undefined;
  const [newLessonDay, setNewLessonDay] = useState(() => getCalendarDayNumber(currentDate));
  const placementDate = isEditing ? currentDate : dateFromCalendarDayNumber(newLessonDay);
  const dayIndex = getDayIndex(placementDate);
  const currentWeekNumber = calculateCurrentWeek(placementDate);
  const dateLessons = live && getScheduleDateLessons(schedule, placementDate);
  const canEditSlots = canEditTiming && !dateLessons;
  const dataSource = schedule;
  // A new class asked for in a spare slot below the last one brings that slot along, as a class dropped there does.
  const initialTimingDraft = () => {
    const wanted = lesson?.slotNumber;
    if (!canEditSlots || isEditing || !Number.isInteger(wanted) || !Array.isArray(schedule?.slotDurations) || wanted <= schedule.slotDurations.length) return null;
    const extended = extendScheduleSlots(schedule, wanted);
    if (extended.slotDurations.length !== wanted) return null;
    return { ...createScheduleTimingDraft(extended), slotDurations: extended.slotDurations, breaks: extended.breaks };
  };
  const [timingDraft, setTimingDraft] = useState(initialTimingDraft);
  const timingSchedule = useMemo(() => {
    if (!dateLessons) return timingDraft ? { ...normalizeScheduleTiming(schedule), ...timingDraft } : schedule;
    // Preview conflicts on the one-time day, independently of the recurring classes it replaces.
    const grid = [...schedule.schedule];
    grid[dayIndex] = { [`week${currentWeekNumber}`]: dateLessons };
    return { ...schedule, schedule: grid };
  }, [schedule, timingDraft, dateLessons, dayIndex, currentWeekNumber]);

  const [localData, setLocalData] = useState(() => ({
    subjects: deepClone(dataSource?.subjects),
    teachers: deepClone(dataSource?.teachers),
    links: live ? [] : deepClone(dataSource?.links),
    gradients: deepClone(dataSource?.gradients),
  }));

  const getCleanInstanceData = (data) => {
    if (!data || typeof data !== 'object') return {};
    if (live) return Object.fromEntries(Object.entries(data).filter(([key]) => LIVE_LESSON_FIELDS.includes(key)));
    const { subjectId, recurrence, ...rest } = data;
    return rest;
  };

  const [selectedSubjectId, setSelectedSubjectId] = useState(lesson?.subjectId || null);
  // A new class keeps its own day: it follows the shown day until a day is chosen here.
  const dayChosenRef = useRef(false);
  const timingChosenRef = useRef(false);
  // A class asked for beside another one takes that time as it is, but only on the day it was asked for.
  const besideRef = useRef(!isEditing && !!lesson?.beside);
  const initialTimingData = (date = placementDate) => {
    const day = live ? getScheduleDayLessons(schedule, date)
      : dataSource?.schedule?.[getDayIndex(date)]?.[`week${calculateCurrentWeek(date)}`] || [];
    if (Number.isInteger(lesson?.index)) {
      const resolved = materializeScheduleLessons(dataSource, day)[lesson.index];
      if (resolved) return getCleanInstanceData(resolved);
    }
    const slots = buildScheduleSlots(timingSchedule?.start_time || "08:30", Number(timingSchedule?.duration) || 45, timingSchedule?.breaks || [], timingSchedule?.slotDurations);
    const times = buildLessonTimes(timingSchedule?.start_time || "08:30", Number(timingSchedule?.duration) || 45, timingSchedule?.breaks || [], day, timingSchedule?.slotDurations);
    const isFree = (slot) => !times.some((time, index) => day[index] && time.start < slot.end && slot.start < time.end);
    // A new class added from a week grid cell asks for that cell's slot or its row's own time.
    const customTime = lesson?.customTime;
    if (customTime) return { timeMode: "custom", startTime: customTime.start, endTime: customTime.end };
    const requested = slots.find((slot) => slot.number === lesson?.slotNumber);
    if (!requested && !canEditSlots && lesson?.slotNumber > slots.length) {
      const extended = extendScheduleSlots(schedule, lesson.slotNumber);
      const extra = buildScheduleSlots(extended.start_time, extended.duration, extended.breaks, extended.slotDurations)
        .find(slot => slot.number === lesson.slotNumber);
      if (extra) return { timeMode: 'custom', startTime: extra.start, endTime: extra.end };
    }
    const available = requested && (besideRef.current || isFree(requested)) ? requested : slots.find(isFree);
    return available ? { timeMode: "slot", slotNumber: available.number } : { timeMode: "slot" };
  };
  const [swapTiming] = useState(initialTimingData);
  const [instanceDraft, setInstanceData] = useState(swapTiming);
  const [scopes, setScopes] = useState(() => getInitialScopes(swapTiming, isEditing || lesson?.subjectId));
  // Keep local edits when switching scope, but compare and save only the active overrides.
  const instanceData = useMemo(() => {
    const data = { ...instanceDraft };
    for (const [group, fields] of Object.entries(SCOPE_FIELDS)) {
      if (scopes[group] === 'global') fields.forEach(field => { delete data[field]; });
    }
    return data;
  }, [instanceDraft, scopes]);
  const [selectedSlotNumbers, setSelectedSlotNumbers] = useState(() => (
    swapTiming.timeMode === 'slot' && Number.isInteger(swapTiming.slotNumber) ? [swapTiming.slotNumber] : []
  ));
  const [slotConflict, setSlotConflict] = useState(null);
  const [conflictResolutions, setConflictResolutions] = useState({});

  const resolveInitialRecurrence = () => (
    dateLessons ? { mode: 'selected', weeks: [currentWeekNumber] }
      : isEditing ? getLessonSeriesContext(dataSource, dayIndex, currentWeekNumber, lesson.index).selection
      : getLessonRecurrenceSelection(dataSource, dayIndex, currentWeekNumber, lesson)
  );
  const [recurrenceSelection, setRecurrenceSelection] = useState(resolveInitialRecurrence);
  const [initialRecurrenceSelection, setInitialRecurrenceSelection] = useState(recurrenceSelection);
  const [editScope, setEditScope] = useState('week');
  const editId = useRef(generateLocalId()).current;
  // An edited class asks which cycle weeks to change only when it is saved.
  const recurrenceSummary = dateLessons ? t('schedule.live_edit.once', lang) : isEditing ? null
    : recurrenceSelection.mode === 'all'
    ? t('schedule.lesson_editor.repeat_every_week', lang)
    : t('schedule.lesson_editor.repeat_selected_weeks_value', lang, { weeks: recurrenceSelection.weeks.join(', ') });
  const placementDay = useMemo(
    () => placementDate.toLocaleDateString(t('locale', lang), { weekday: 'long', day: 'numeric', month: 'long' }),
    [lang, isEditing ? currentDate : newLessonDay],
  );
  const placementLabel = dateLessons ? `${placementDay} · ${recurrenceSummary}`
    : isEditing ? `${placementDay} · ${t('common.week', lang, { week: currentWeekNumber })}` : placementDay;

  const placementOptions = useMemo(() => ({
    dayIndex, weekNumber: currentWeekNumber,
    lessonIndex: Number.isInteger(lesson?.index) ? lesson.index : null,
    selection: recurrenceSelection, previousSelection: initialRecurrenceSelection, swapTiming,
    editScope: isEditing ? editScope : undefined, editId,
  }), [dayIndex, currentWeekNumber, lesson?.index, recurrenceSelection, initialRecurrenceSelection, swapTiming, isEditing, editScope, editId]);
  const getSlotPreview = useMemo(() => {
    const previews = new Map();
    return (slotNumber) => {
      if (!previews.has(slotNumber)) {
        previews.set(slotNumber, applyLessonEdit(timingSchedule, {
          ...placementOptions, lesson: { timeMode: 'slot', slotNumber }, preview: true,
        }));
      }
      return previews.get(slotNumber);
    };
  }, [timingSchedule, placementOptions]);
  const getSlotConflict = (slotNumber, result = getSlotPreview(slotNumber)) => {
    // Only a class that already has a place can trade it, and only for one slot.
    const canSwap = canEditTime && result.canSwap && isEditing && (!multipleSlots || selectedSlotNumbers.every(number => number === slotNumber));
    return { ...result, canSwap, canReplace: canDeleteClass, slotNumber, signature: JSON.stringify([slotNumber, recurrenceSelection, result.conflicts, result.timeFull]) };
  };
  const timeSlots = useMemo(() => buildScheduleSlots(
    timingSchedule?.start_time || "08:30", Number(timingSchedule?.duration) || 45, timingSchedule?.breaks || [], timingSchedule?.slotDurations,
  ).map(slot => ({
    ...slot,
    // The collapsed picker only reads the times. Resolve occupancy when the choices are shown.
    get occupied() { return getSlotPreview(slot.number).conflicts.length > 0; },
  })), [timingSchedule, getSlotPreview]);
  const storedDefaultTime = timeSlots.find((slot) => slot.number === instanceData.slotNumber) || {};
  const nextTiming = useMemo(() => timingSchedule ? appendScheduleSlot(timingSchedule) : null, [timingSchedule]);
  const nextSlot = useMemo(() => nextTiming
    ? buildScheduleSlots(nextTiming.start_time, nextTiming.duration, nextTiming.breaks, nextTiming.slotDurations).at(-1)
    : null, [nextTiming]);
  const selectSlots = (numbers) => {
    setSelectedSlotNumbers(numbers);
    setInstanceData(prev => {
      const next = { ...prev, timeMode: 'slot' };
      if (numbers.length) next.slotNumber = numbers[0];
      else delete next.slotNumber;
      delete next.startTime;
      delete next.endTime;
      return next;
    });
  };
  // One slot is picked like a radio choice; several slots only when asked for.
  const [multipleSlots, setMultipleSlots] = useState(false);
  const selectSlot = (slotNumber) => {
    timingChosenRef.current = true;
    if (multipleSlots) return selectSlots([...new Set([...selectedSlotNumbers, slotNumber])]);
    setConflictResolutions(previous => (previous[slotNumber] ? { [slotNumber]: previous[slotNumber] } : {}));
    selectSlots([slotNumber]);
  };
  // Slots that follow one another can also hold one long class, stored at a time of its own.
  const [oneClass, setOneClass] = useState(false);
  const slotRun = useMemo(() => {
    const numbers = [...selectedSlotNumbers].sort((left, right) => left - right);
    const adjacent = numbers.length > 1 && numbers.every((number, index) => !index || number === numbers[index - 1] + 1);
    const first = timeSlots.find((slot) => slot.number === numbers[0]);
    const last = timeSlots.find((slot) => slot.number === numbers.at(-1));
    return adjacent && first && last ? { start: first.start, end: last.end } : null;
  }, [selectedSlotNumbers, timeSlots]);
  const handleMultipleSlotsChange = (enabled) => {
    setMultipleSlots(enabled);
    setOneClass(false);
    if (!enabled && selectedSlotNumbers.length > 1) {
      const kept = selectedSlotNumbers[0];
      setConflictResolutions(previous => (previous[kept] ? { [kept]: previous[kept] } : {}));
      selectSlots([kept]);
    }
  };
  const handleSlotChange = (slotNumber) => {
    if (!multipleSlots && selectedSlotNumbers.length === 1 && selectedSlotNumbers[0] === slotNumber) return;
    if (selectedSlotNumbers.includes(slotNumber)) {
      timingChosenRef.current = true;
      selectSlots(selectedSlotNumbers.filter(number => number !== slotNumber));
      setConflictResolutions(previous => {
        const next = { ...previous };
        delete next[slotNumber];
        return next;
      });
      setSlotConflict(null);
      return;
    }
    const conflict = getSlotConflict(slotNumber);
    if (conflict.conflicts.length) {
      setSlotConflict(conflict);
      return;
    }
    setSlotConflict(null);
    selectSlot(slotNumber);
  };
  const handleConflictResolution = (action) => {
    if (action !== 'cancel') {
      setConflictResolutions(previous => ({ ...previous, [slotConflict.slotNumber]: { action, signature: slotConflict.signature } }));
      selectSlot(slotConflict.slotNumber);
    }
    setSlotConflict(null);
  };
  const handleAddSlot = () => {
    if (!nextTiming || !nextSlot) return;
    setTimingDraft(nextTiming);
    setSlotConflict(null);
    selectSlot(nextSlot.number);
  };
  const handleTimingChange = (next) => {
    setTimingDraft(next);
    setSlotConflict(null);
    setConflictResolutions({});
    if (instanceData.timeMode === 'slot') {
      const slots = buildScheduleSlots(next.start_time, next.duration, next.breaks, next.slotDurations);
      selectSlots(selectedSlotNumbers.filter(number => slots.some(slot => slot.number === number)));
    }
  };
  const handleTimeModeChange = (mode) => {
    timingChosenRef.current = true;
    setSlotConflict(null);
    setConflictResolutions({});
    if (mode === "slot") {
      const retained = selectedSlotNumbers.filter(number => timeSlots.some(slot => slot.number === number));
      if (retained.length) return selectSlots(retained);
      const available = timeSlots.find((slot) => slot.number === instanceData.slotNumber && !slot.occupied)
        || timeSlots.find((slot) => !slot.occupied);
      selectSlots(available ? [available.number] : []);
    } else {
      const fallbackTime = storedDefaultTime.start ? storedDefaultTime : nextSlot || timeSlots.at(-1) || {};
      setInstanceData((prev) => ({ ...prev, timeMode: "custom", startTime: prev.startTime || fallbackTime.start, endTime: prev.endTime || fallbackTime.end }));
    }
  };

  const placeNewLesson = (date, chosen) => {
    if (chosen) dayChosenRef.current = true;
    besideRef.current = false;
    setNewLessonDay(getCalendarDayNumber(date));
    const oneTime = live && getScheduleDateLessons(schedule, date);
    const recurrence = oneTime ? { mode: 'selected', weeks: [calculateCurrentWeek(date)] }
      : getLessonRecurrenceSelection(dataSource, getDayIndex(date), calculateCurrentWeek(date), lesson);
    if (oneTime) setTimingDraft(null);
    setRecurrenceSelection(recurrence);
    setInitialRecurrenceSelection(recurrence);
    setSlotConflict(null);
    setConflictResolutions({});
    if (timingChosenRef.current) return;
    const timing = initialTimingData(date);
    const slots = timing.timeMode === 'slot' && Number.isInteger(timing.slotNumber) ? [timing.slotNumber] : [];
    const withTiming = (data) => {
      const { timeMode, slotNumber, startTime, endTime, ...rest } = data || {};
      return { ...rest, ...timing };
    };
    setInstanceData(withTiming);
    setSelectedSlotNumbers(slots);
    // Following the shown day is not an edit, so the starting point moves along with it.
    if (!chosen && initialDraft.current) {
      const next = [...initialDraft.current];
      next[1] = withTiming(next[1]);
      next[3] = recurrence;
      next[6] = slots;
      initialDraft.current = next;
    }
  };
  useEffect(() => {
    if (isEditing || dayChosenRef.current || newLessonDay === getCalendarDayNumber(currentDate)) return;
    placeNewLesson(currentDate, false);
  }, [currentDate]);

  const initialEditorRouteRef = useRef(null);
  if (!initialEditorRouteRef.current) {
    initialEditorRouteRef.current = getInitialEditorRoute(canEditDetails ? initialEditTarget : null, dataSource, lesson?.subjectId);
  }
  const didSyncInitialRouteRef = useRef(false);

  const [currentScreen, setCurrentScreen] = useState(initialEditorRouteRef.current.currentScreen);
  const [changesBarHeight, setChangesBarHeight] = useState(0);
  const mainScrollOffset = useRef(0);
  const screenOpacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    screenOpacity.stopAnimation();
    screenOpacity.setValue(reduceMotion ? 1 : 0.7);
    if (reduceMotion) return;
    const animation = Animated.timing(screenOpacity, {
      toValue: 1, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [currentScreen, reduceMotion, screenOpacity]);

  const [pickerType, setPickerType] = useState(initialEditorRouteRef.current.pickerType);
  const [editingItemData, setEditingItemData] = useState(initialEditorRouteRef.current.editingItemData);
  const [editingSlotIndex, setEditingSlotIndex] = useState(null);
  const [attachAfterEdit, setAttachAfterEdit] = useState(false);
  const [relatedEditReturnScreen, setRelatedEditReturnScreen] = useState("main");

  const [editingGradient, setEditingGradient] = useState(null);
  const [showAdvancedPicker, setShowAdvancedPicker] = useState(false);
  const [advancedPickerTarget, setAdvancedPickerTarget] = useState(null);
  const [removedStoredAttachments, setRemovedStoredAttachments] = useState([]);
  const [attachmentUploadState, setAttachmentUploadState] = useState({ uploading: false });

  const [isMinimized, setIsMinimized] = useState(false);
  const minimizedBarRef = useRef(null);

  const sheetRef = useRef(null);
  const initialDraft = useRef(null);
  const editSource = useRef(null);
  const liveReady = useRef(false);
  useLayoutEffect(() => {
    liveReady.current = !liveBlocked;
    return () => { liveReady.current = false; };
  }, [liveBlocked]);
  const [formDirty, setFormDirty] = useState(false);
  const [changesAlerts, setChangesAlerts] = useState(0);
  const hasDraftChanges = useMemo(() => [
    [0, selectedSubjectId], [1, instanceData], [3, recurrenceSelection], [4, localData],
    [5, timingDraft], [6, selectedSlotNumbers],
  ].some(([index, value]) => initialDraft.current && hasScheduleDataChanged(initialDraft.current[index], value)),
  [selectedSubjectId, instanceData, recurrenceSelection, localData, timingDraft, selectedSlotNumbers]);
  const hasUnsavedChanges = !liveBlocked && (hasDraftChanges || formDirty || attachmentUploadState.uploading);
  const warnUnsavedChanges = useCallback(() => setChangesAlerts(count => count + 1), []);
  usePreventRemove(hasUnsavedChanges, ({ data }) => requestClose(data.action));

  useEffect(() => {
    if (Platform.OS !== 'web' || !hasUnsavedChanges || typeof window === 'undefined') return undefined;
    const warnBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasUnsavedChanges]);

  const restoreDraft = ([subjectId, data, scope, recurrence, entities, timing, slots], route) => {
    mainScrollOffset.current = 0;
    setTimingDraft(timing);
    setSelectedSubjectId(subjectId);
    setInstanceData(data);
    setSelectedSlotNumbers(slots);
    setMultipleSlots(slots.length > 1);
    setOneClass(false);
    setEditScope('week');
    setRecurrenceSelection(recurrence);
    setScopes(scope);
    setLocalData(entities);
    setSlotConflict(null);
    setConflictResolutions({});
    setRemovedStoredAttachments([]);
    setAttachmentUploadState({ uploading: false });
    setFormDirty(false);
    setEditingGradient(null);
    setAdvancedPickerTarget(null);
    setShowAdvancedPicker(false);
    setCurrentScreen(route.currentScreen);
    setEditingItemData(route.editingItemData);
    setPickerType(route.pickerType);
    setEditingSlotIndex(null);
    setAttachAfterEdit(false);
    setRelatedEditReturnScreen("main");
  };

  useEffect(() => {
    editSource.current = { schedule };
    const initialInstanceData = didSyncInitialRouteRef.current ? initialTimingData() : swapTiming;
    const nextRecurrence = resolveInitialRecurrence();
    setInitialRecurrenceSelection(nextRecurrence);

    const nextScopes = getInitialScopes(initialInstanceData, isEditing || lesson?.subjectId);

    const nextLocalData = {
        subjects: deepClone(dataSource?.subjects),
        teachers: deepClone(dataSource?.teachers),
        links: live ? [] : deepClone(dataSource?.links),
        gradients: deepClone(dataSource?.gradients),
    };
    const nextTimingDraft = didSyncInitialRouteRef.current ? initialTimingDraft() : timingDraft;
    const initialSlots = initialInstanceData.timeMode === 'slot' && Number.isInteger(initialInstanceData.slotNumber)
      ? [initialInstanceData.slotNumber] : [];
    initialDraft.current = [lesson?.subjectId || null, initialInstanceData, nextScopes, nextRecurrence, nextLocalData, nextTimingDraft, initialSlots];

    const nextRoute = didSyncInitialRouteRef.current
      ? getInitialEditorRoute(canEditDetails ? initialEditTarget : null, dataSource, lesson?.subjectId)
      : initialEditorRouteRef.current;
    didSyncInitialRouteRef.current = true;
    restoreDraft(initialDraft.current, nextRoute);

    if (isMinimized) {
      handleExpand(false);
    }
    return () => { editSource.current = null; };
  }, [initialEditTarget, lesson]);

  const handleExpand = (withHaptic = true) => {
    if (withHaptic) triggerHaptic("expand");
    minimizedBarRef.current?.dismiss(() => setIsMinimized(false));
  };

  const closeEditor = () => {
    onClose?.();
  };

  const requestClose = async (navigationAction) => {
    if (livePending.current) return;
    if (attachmentUploadState.uploading) return warnUnsavedChanges();
    if (hasUnsavedChanges) {
      const action = await dialog.choose({
        title: t('common.unsaved_prompt', lang),
        message: t('common.discard_desc', lang),
        options: [
          ...(!formDirty && selectedSubjectId ? [{ label: liveSaveLabel || t('common.save', lang), value: 'save', primary: true }] : []),
          { label: t('common.discard', lang), value: 'discard', destructive: true },
        ],
        cancelLabel: t('common.cancel', lang),
      });
      if (action === 'save') {
        if (!(await handleSave())) return;
        if (navigationAction) navigation.dispatch(navigationAction);
        return;
      } else if (action !== 'discard') return;
    }
    if (navigationAction?.type) navigation.dispatch(navigationAction);
    else sheetRef.current?.close();
  };

  const resetDraft = () => {
    if (attachmentUploadState.uploading) return warnUnsavedChanges();
    Keyboard.dismiss();
    const [subjectId, , , , entities] = initialDraft.current;
    if (!isEditing) {
      dayChosenRef.current = false;
      setNewLessonDay(getCalendarDayNumber(currentDate));
    }
    timingChosenRef.current = false;
    restoreDraft(initialDraft.current, getInitialEditorRoute(null, entities, subjectId));
  };

  const handleCloseMinimized = () => {
    if (hasUnsavedChanges) return requestClose();
    triggerHaptic("sheetClose");
    minimizedBarRef.current?.dismiss(closeEditor);
  };

  const currentSubject = localData.subjects.find((s) => s.id === selectedSubjectId) || {};
  const fileLibrary = useMemo(
    () => normalizeAttachmentLibrary(global?.fileLibrary),
    [global?.fileLibrary]
  );
  const getScopedValue = (field, scopeGroup) => {
    const local = field === 'teachers' ? normalizeTeacherIds(instanceData) : instanceData[field];
    if (scopes[scopeGroup] === 'local' && local !== undefined) return local;
    return field === 'teachers' ? normalizeTeacherIds(currentSubject) : currentSubject[field];
  };
  const effectiveAttachmentRefs = normalizeAttachmentDraftList(getScopedValue('attachments', 'attachments'));

  const sanitizeArray = (arr) => {
      if (!Array.isArray(arr)) return [];
      return arr.flat(Infinity).filter(id => id && id !== 0 && id !== "0");
  };

  const goToScreen = (screenName, data = null) => {
    Keyboard.dismiss();
    setFormDirty(false);
    if (screenName === "main" && !selectedSubjectId) {
      if (!localData.subjects.length) return openNewSubjectInput();
      setPickerType("subject");
      setCurrentScreen("picker");
      return;
    }
    if (data !== null) setEditingItemData(data);
    setCurrentScreen(screenName);
  };
  const leaveForm = async (action) => {
    if (formDirty && !await dialog.confirm({
      title: t('settings.layer.unsaved_changes', lang),
      message: t('common.discard_desc', lang),
      confirmLabel: t('common.discard', lang),
      destructive: true,
    })) return;
    action();
  };

  const handleEditSlot = (slotNumber) => {
    goToScreen("slotTime", slotNumber);
  };

  const [newRelatedItemName, setNewRelatedItemName] = useState("");
  const newRelatedItemFallback = useMemo(
    () => (newRelatedItemName ? { name: newRelatedItemName } : EMPTY_ENTITY),
    [newRelatedItemName],
  );
  const openNewSubjectInput = () => {
    const newId = generateLocalId();
    setPickerType("subject");
    setAttachAfterEdit(false);
    goToScreen("input", newId);
  };
  const getRelatedEditReturnScreen = () => {
    return relatedEditReturnScreen === "picker" ? "picker" : "main";
  };

  const openNewRelatedItemEditor = (type, index = editingSlotIndex, returnScreen = "main", initialName = "") => {
    const newId = generateLocalId();
    setNewRelatedItemName(typeof initialName === "string" ? initialName : "");
    setPickerType(type);
    setEditingSlotIndex(index);
    setAttachAfterEdit(true);
    setRelatedEditReturnScreen(returnScreen);
    goToScreen(type === "teacher" ? "teacherEditor" : "linkEditor", newId);
  };

  // A new class starts on the subject list; leaving it closes the editor, so it acts as the editor's first screen.
  const choosingFirstSubject = !selectedSubjectId
    && (currentScreen === "picker" || (currentScreen === "input" && localData.subjects.length === 0));

  const handleBack = () => {
    triggerHaptic("navigateBack");
    if (currentScreen === "slotTime" && !timeSlots.length) {
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.invalid', lang) });
      return;
    }
    if (choosingFirstSubject) {
      requestClose();
      return;
    }
    if (currentScreen === "gradientEdit") return goToScreen("subjectColor");
    if (currentScreen === "teacherEditor") {
      setAttachAfterEdit(false);
      return goToScreen(getRelatedEditReturnScreen("teacher"));
    }
    if (currentScreen === "linkEditor") {
      setAttachAfterEdit(false);
      return goToScreen(getRelatedEditReturnScreen("link"));
    }

    if (currentScreen === "input") {
      return goToScreen(localData.subjects.length > 0 ? "picker" : "main");
    }

    goToScreen("main");
  };

  const getHeaderTitle = () => {
    switch (currentScreen) {
        case "main": return Number.isInteger(lesson?.index) ? t('schedule.lesson_editor.edit', lang) : t('schedule.lesson_editor.new_lesson', lang);
        case "slotTime": return t('schedule.lesson_editor.slot_edit', lang, { number: editingItemData });
        case "subjectColor": return t('common.card_color', lang);
        case "gradientEdit": return t('schedule.lesson_editor.gradient_settings', lang);
        case "picker":
            if (pickerType === 'teacher') return t('schedule.lesson_editor.teachers', lang);
            if (pickerType === 'link') return t('common.links', lang);
            if (pickerType === 'subject') return t('schedule.lesson_editor.subjects', lang);
            if (pickerType === 'icon') return t('schedule.lesson_editor.choose_icon', lang);
            return t('schedule.lesson_editor.selection', lang);
        case "input": return t(editingSubject ? 'schedule.lesson_editor.change_name' : 'schedule.lesson_editor.new_subject', lang);
        case "teacherEditor": {
            const isExistingTeacher = localData.teachers.some((teacher) => teacher.id === editingItemData);
            return isExistingTeacher ? t('schedule.lesson_editor.edit_teacher', lang) : t('schedule.lesson_editor.new_teacher', lang);
        }
        case "linkEditor": {
            const isExistingLink = localData.links.some((link) => link.id === editingItemData);
            return isExistingLink ? t('schedule.lesson_editor.edit_link', lang) : t('schedule.lesson_editor.new_link', lang);
        }
        default: return "";
    }
  };

  // A class that keeps the time it already shares with another one needs no question about it.
  const isAgreedTime = ({ timeMode, slotNumber, startTime, endTime }) => (isEditing ? !timingDraft : besideRef.current)
    && swapTiming.timeMode === timeMode
    && (timeMode === 'slot' ? swapTiming.slotNumber === slotNumber : swapTiming.startTime === startTime && swapTiming.endTime === endTime);

  const handleSave = async () => {
    if (slotConflict || livePending.current || liveBlocked) return;
    const source = editSource.current;
    const { slotNumber: _slotNumber, ...ownTimeData } = instanceData;
    const lessonData = instanceData.timeMode === "slot" && oneClass && slotRun
      ? { ...ownTimeData, timeMode: 'custom', startTime: slotRun.start, endTime: slotRun.end } : instanceData;
    if (timingDraft && !timeSlots.length) {
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.invalid', lang) });
      return;
    }
    if (lessonData.timeMode === 'slot') {
      if (!selectedSlotNumbers.length || selectedSlotNumbers.some(number => !timeSlots.some(slot => slot.number === number))) {
        dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('schedule.lesson_editor.slot_choose_or_add', lang) });
        setCurrentScreen('main');
        return;
      }
    }
    const start = parseTimeToMinutes(lessonData.timeMode === "slot" ? storedDefaultTime.start : lessonData.startTime);
    const end = parseTimeToMinutes(lessonData.timeMode === "slot" ? storedDefaultTime.end : lessonData.endTime);
    if (start === null || end === null || end <= start) {
      dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('schedule.lesson_editor.invalid_time', lang) });
      return;
    }
    // Subject changes (name, color, icon, reminders) reach every class, so only changes to this class ask for its weeks.
    const lessonChanged = isEditing && [[0, selectedSubjectId], [1, lessonData], [6, selectedSlotNumbers]]
      .some(([index, value]) => hasScheduleDataChanged(initialDraft.current[index], value));
    let scope = editScope;
    if (lessonChanged && initialRecurrenceSelection.weeks.length > 1) {
      scope = await dialog.choose({
        title: t('schedule.scope.save_title', lang),
        message: t('schedule.scope.cycle_hint', lang),
        options: [
          { label: t('schedule.scope.week', lang, { week: currentWeekNumber }), value: 'week', primary: true },
          { label: t('schedule.scope.series', lang, { weeks: initialRecurrenceSelection.weeks.join(', ') }), value: 'series' },
        ],
        cancelLabel: t('common.cancel', lang),
      });
      if (!scope) return false;
      setEditScope(scope);
    }
    const conflictActions = Object.fromEntries(Object.entries(conflictResolutions)
      .filter(([number]) => selectedSlotNumbers.includes(Number(number)))
      .map(([number, resolution]) => [number, resolution.action]));
    const editOptions = { ...placementOptions, editScope: isEditing ? scope : undefined };
    if (lessonData.timeMode === 'slot') {
      for (const slotNumber of selectedSlotNumbers) {
        const conflict = getSlotConflict(slotNumber, applyLessonEdit(timingSchedule, {
          ...editOptions, lesson: { timeMode: 'slot', slotNumber }, preview: true,
        }));
        const resolution = conflictResolutions[slotNumber];
        if (!conflict.conflicts.length || (resolution?.signature === conflict.signature && (resolution.action !== 'swap' || conflict.canSwap))) continue;
        if (!conflict.timeFull && isAgreedTime({ timeMode: 'slot', slotNumber })) {
          conflictActions[slotNumber] = 'overlap';
          continue;
        }
        setSlotConflict(conflict);
        setCurrentScreen('main');
        return;
      }
    }
    let conflictAction;
    if (lessonData.timeMode === 'custom') {
      const preview = applyLessonEdit(timingSchedule, { ...editOptions, lesson: lessonData, preview: true });
      if (preview.timeFull) {
        dialog.alert({ title: t('schedule.scope.time_full_title', lang),
          message: t('schedule.scope.time_full', lang, { count: MAX_CONCURRENT_LESSONS }) });
        return;
      }
      if (preview.conflicts.length) {
        const subjects = [...new Set(preview.conflicts.map((item) => getLabel('subject', item.lesson.subjectId)))].filter(Boolean).join(', ');
        if (!isAgreedTime(lessonData) && !await dialog.confirm({
          title: t('schedule.lesson_editor.time_taken_title', lang),
          message: [subjects, t('schedule.lesson_editor.custom_time_conflict', lang)].filter(Boolean).join('\n\n'),
          confirmLabel: t('schedule.lesson_editor.place_beside', lang),
        })) return;
        conflictAction = 'overlap';
      }
    }
    if (timingDraft) {
      const placedSeriesIds = new Set();
      const candidate = applyLessonEdit(timingSchedule, {
        ...editOptions, lesson: { ...lessonData, subjectId: selectedSubjectId },
        slotNumbers: selectedSlotNumbers,
        conflictActions, conflictAction, placedSeriesIds,
      });
      const conflict = findScheduleTimingConflict(schedule, candidate, (item) => placedSeriesIds.has(getLessonSeriesId(item)));
      if (conflict) {
        const day = formatScheduleConflictDay(conflict, lang);
        dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.conflict', lang, { ...conflict, day, start: clock.time(conflict.start), end: clock.time(conflict.end) }) });
        return;
      }
    }
    if (!source || editSource.current !== source) return false;
    const lessonObject = { ...lessonData };
    if (selectedSubjectId) {
      lessonObject.subjectId = selectedSubjectId;
      delete lessonObject.subjectDeleted;
    } else {
      delete lessonObject.subjectId;
      lessonObject.subjectDeleted = true;
    }
    for (const key of Object.keys(lessonObject)) {
      if (lessonObject[key] == null) delete lessonObject[key];
    }
    delete lessonObject.defaultStartTime;
    delete lessonObject.defaultEndTime;
    if (lessonObject.timeMode === "slot") {
      delete lessonObject.startTime;
      delete lessonObject.endTime;
    } else {
      delete lessonObject.slotNumber;
    }
    const unchangedFields = isEditing && selectedSubjectId === initialDraft.current[0]
      ? (live ? LIVE_DETAILS : Object.values(SCOPE_FIELDS).flat())
        .filter(field => !hasScheduleDataChanged(lessonData[field], initialDraft.current[1][field]))
      : [];

    if (live) {
      if (!liveReady.current || livePending.current || !selectedSubjectId) return false;
      livePending.current = true;
      setSavingLive(true);
      try {
        const edit = {};
        if (!isEditing || lessonChanged) {
          edit.lesson = lessonObject;
          edit.selection = { mode: recurrenceSelection.mode, weeks: recurrenceSelection.weeks };
          if (isEditing) edit.editScope = scope;
          if (unchangedFields.length) edit.unchangedFields = unchangedFields;
          if (lessonObject.timeMode === 'slot') {
            edit.slotNumbers = selectedSlotNumbers;
            if (Object.keys(conflictActions).length) edit.conflictActions = conflictActions;
          } else if (conflictAction) edit.conflictAction = conflictAction;
        }
        if (timingDraft && canEditSlots && hasScheduleDataChanged(createScheduleTimingDraft(schedule), timingDraft)) {
          edit.timing = timingDraft;
        }
        const catalog = changedLiveCatalog(initialDraft.current[4], localData);
        if (Object.keys(catalog).length) edit.catalog = catalog;
        if (Object.keys(edit).length) {
          await onLiveSave(liveSchedule, {
            action: isEditing ? 'updateClass' : 'addClass', dayIndex, week: currentWeekNumber,
            ...(isEditing && { index: lesson.index }),
            ...(dateLessons && { date: formatLocalDateKey(placementDate) }),
            edit,
          });
        }
      } catch (error) {
        triggerHaptic("error");
        const message = getLiveEditErrorKey(error);
        if (['stale_version', 'not_found', 'forbidden'].includes(error?.message)) setLiveFailure(message);
        else dialog.alert({ title: t('common.error', lang), message: t(message, lang) });
        return false;
      } finally {
        livePending.current = false;
        setSavingLive(false);
      }
      if (!isEditing && dayChosenRef.current) onPlaced?.(placementDate);
      triggerHaptic("success");
      sheetRef.current?.close();
      return true;
    }

    const persistedAttachments = normalizeAttachmentDraftList(effectiveAttachmentRefs);
    const previousFiles = (scopes.attachments === 'local' ? initialDraft.current[1].attachments : undefined)
      ?? source.schedule.subjects?.find(subject => subject.id === selectedSubjectId)?.attachments;
    const attachmentError = getAttachmentDraftError(persistedAttachments, previousFiles, getDraftData()?.global?.fileLibrary);
    if (attachmentUploadState.uploading || attachmentError) {
      triggerHaptic("error");
      setAttachmentUploadState({
        uploading: false,
        attachmentId: null,
        progress: 0,
        error: t(attachmentError === 'library_changed' ? 'attachments.errors.library_changed' : 'attachments.errors.upload_incomplete', lang),
      });
      return;
    }

    let before, after;
    const saved = setScheduleDraft((prev) => {
      if (!isLessonDraftCurrent(source.schedule, prev)) return prev;
      before = prev;
      const next = { ...prev, ...timingDraft };
      const removedEntities = LESSON_EDIT_COLLECTIONS.flatMap((collection) => {
        const retainedIds = new Set((localData[collection] || []).map((item) => item.id));
        return (prev[collection] || [])
          .filter((item) => !retainedIds.has(item.id))
          .map((item) => ({ collection, id: item.id }));
      });
      const finishDeletionCleanup = (candidate) => removedEntities.reduce(
        (current, { collection, id }) => removeScheduleEntity(current, collection, id),
        candidate,
      );

      next.subjects = localData.subjects;
      next.teachers = localData.teachers;
      next.links = localData.links;
      next.gradients = localData.gradients;

      const weekKey = `week${currentWeekNumber}`;

      next.schedule = next.schedule ? [...next.schedule] : Array(7).fill(null).map(() => ({}));
      next.schedule[dayIndex] = next.schedule[dayIndex] ? { ...next.schedule[dayIndex] } : {};

      const weekArr = next.schedule[dayIndex][weekKey] ? [...next.schedule[dayIndex][weekKey]] : [];

      if ((!selectedSubjectId && !isEditing) || (isEditing && !lessonChanged)) {
          next.schedule[dayIndex][weekKey] = weekArr;
          after = finishDeletionCleanup(next);
          return after;
      }

      if (scopes.attachments === 'local' && instanceData.attachments !== undefined) {
        lessonObject.attachments = persistedAttachments;
      } else {
        delete lessonObject.attachments;
      }

      const withRecurrence = applyLessonEdit(next, {
        dayIndex,
        weekNumber: currentWeekNumber,
        lessonIndex: Number.isInteger(lesson?.index) ? lesson.index : null,
        lesson: lessonObject,
        selection: recurrenceSelection,
        previousSelection: initialRecurrenceSelection,
        slotNumbers: selectedSlotNumbers,
        conflictActions,
        conflictAction,
        swapTiming,
        editScope: isEditing ? scope : undefined, editId,
        unchangedFields,
      });

      if (withRecurrence === next) return prev;
      after = finishDeletionCleanup(withRecurrence);
      return after;
    });

    if (!after) {
      dialog.alert({ title: t('common.error', lang), message: t('schedule.scope.changed', lang) });
      return false;
    }
    if (haveLessonsChanged(before, after)) onSaved?.(before, { after: normalizeScheduleTiming(after) });
    if (scopes.attachments !== 'local' && removedStoredAttachments.length && saved?.schedules) {
      const removed = removedStoredAttachments.filter(item => item?.storagePath);
      deleteLocalAttachmentCaches(removed, {
        schedules: saved.schedules, fileLibrary: saved.global?.fileLibrary,
      }).catch(() => {});
    }
    setRemovedStoredAttachments([]);
    setAttachmentUploadState({ uploading: false });
    // A class placed on another day than the one shown is shown there, so it does not seem lost.
    if (!isEditing && dayChosenRef.current) onPlaced?.(dateFromCalendarDayNumber(newLessonDay));

    if (isMinimized) {
      triggerHaptic("success");
      minimizedBarRef.current?.dismiss(closeEditor);
    } else {
      triggerHaptic("success");
      sheetRef.current?.close();
    }
    return true;
  };

  const handleUpdateSubject = (updates) => {
    if (!selectedSubjectId) return;
    setLocalData((prev) => {
      const nextSubjects = [...prev.subjects];
      const subjIndex = nextSubjects.findIndex((s) => s.id === selectedSubjectId);
      if (subjIndex !== -1) nextSubjects[subjIndex] = { ...nextSubjects[subjIndex], ...updates };
      return { ...prev, subjects: nextSubjects };
    });
  };

  const pickQuickColor = color => {
    const apply = () => handleUpdateSubject(getSubjectColorPatch(currentSubject, color));
    if (currentScreen !== 'subjectColor' || !formDirty) return apply();
    return leaveForm(() => {
      apply();
      goToScreen("main");
    });
  };

  const handleUpdateSubjectReminder = (nextReminder) => {
    if (!selectedSubjectId) return;
    setLocalData((prev) => {
      const nextSubjects = [...prev.subjects];
      const subjIndex = nextSubjects.findIndex((s) => s.id === selectedSubjectId);
      if (subjIndex === -1) return prev;

      const nextSubject = { ...nextSubjects[subjIndex] };
      if (nextReminder === undefined) {
        delete nextSubject.reminder;
      } else {
        nextSubject.reminder = nextReminder;
      }

      nextSubjects[subjIndex] = nextSubject;
      return { ...prev, subjects: nextSubjects };
    });
  };

  const handleUpdateInstance = (updates) => {
      setInstanceData(prev => ({ ...prev, ...updates }));
  };

  const handleScopeChange = (group, scope) => {
    setScopes(previous => ({ ...previous, [group]: scope }));
  };

  const handleScopedFieldChange = (field, group, value) => {
    if (scopes[group] === 'global') handleUpdateSubject({ [field]: value });
    else handleUpdateInstance({ [field]: value });
  };

  const handleAttachmentsChange = nextAttachments => {
    handleScopedFieldChange('attachments', 'attachments', normalizeAttachmentDraftList(nextAttachments));
  };

  const handleFileLibraryChange = update => setGlobalDraft(prev => ({
    ...prev, fileLibrary: update(prev.fileLibrary || []),
  }));

  const handleRemoveStoredAttachment = (attachment) => {
    if (!attachment?.storagePath) return;
    setRemovedStoredAttachments((prev) => (
      prev.some((item) => item.storagePath === attachment.storagePath)
        ? prev
        : [...prev, attachment]
    ));
  };

  const handleGenericSave = (field, value, group) => {
    handleScopedFieldChange(field, group, sanitizeArray(value));
    goToScreen("main");
  };

  const handleResetLocal = (field) => {
      setInstanceData(prev => {
          const next = { ...prev };
          delete next[field];
          return next;
      });
      goToScreen("main");
  };

  const handleTimeChange = (field, value) => {
    timingChosenRef.current = true;
    if (!value) {
        setInstanceData(prev => {
            const next = { ...prev };
            delete next[field];
            return next;
        });
        return;
    }

    if (field === "startTime") {
        const currentStart = instanceData.startTime !== undefined ? instanceData.startTime : storedDefaultTime.start;
        const currentEnd = instanceData.endTime !== undefined ? instanceData.endTime : storedDefaultTime.end;

        const duration = getDurationMinutes(currentStart, currentEnd);

        setInstanceData(prev => {
            const updates = { startTime: value };
            if (duration !== null) {
                const newEndTime = addMinutes(value, duration);
                if (newEndTime) {
                    updates.endTime = newEndTime;
                }
            }
            return { ...prev, ...updates };
        });
    } else {
        handleUpdateInstance({ [field]: value });
    }
  };

  const selectSubject = (id, existing = true) => {
    if (id !== selectedSubjectId) setScopes(getInitialScopes(instanceData, existing || isEditing));
    setFormDirty(false);
    setSelectedSubjectId(id);
    setCurrentScreen("main");
  };

  const saveSubjectName = (name, id = editingItemData) => {
    const newName = name.trim();
    if (!newName || !id) return;
    if (localData.subjects.some(subject => subject.id === id)) {
      setLocalData(prev => ({
        ...prev,
        subjects: prev.subjects.map(subject => subject.id === id ? { ...subject, name: newName } : subject),
      }));
      goToScreen("picker");
      return;
    }
    const normalizeName = value => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    const existing = localData.subjects.find(subject => !subject.isDeleted && normalizeName(subject.name) === normalizeName(newName));
    if (existing) return selectSubject(existing.id);
    setLocalData(prev => ({
      ...prev,
      subjects: [...prev.subjects, { id, name: newName, color: getNextSubjectColor(prev.subjects), typeColor: "color" }],
    }));
    selectSubject(id, false);
  };

  const handleSaveGradient = (newGradient) => {
    triggerHaptic("success");
    setLocalData((prev) => {
      const grads = [...prev.gradients];
      const idx = grads.findIndex((g) => g.id === newGradient.id);
      if (idx !== -1) grads[idx] = newGradient;
      else grads.push(newGradient);
      return { ...prev, gradients: grads };
    });

    handleUpdateSubject({ colorGradient: newGradient.id, typeColor: "gradient", ...(currentSubject.picture && { picture: null }), ...(currentSubject.pattern && { pattern: null }) });
    goToScreen("main");
  };

  const handleDeleteEntity = async (collection, id, name) => {
    if (!id) return;

    triggerHaptic("warning");
    const confirmed = await dialog.confirm({
      title: t("common.warning", lang),
      message: collection === "gradients"
        ? t("schedule.lesson_editor.delete_gradient_confirm", lang)
        : t("schedule.lesson_editor.delete_entity_confirm", lang, { name: name || t("common.untitled", lang) }),
      confirmLabel: t("common.delete", lang),
      destructive: true,
    });
    if (!confirmed) return;
    triggerHaptic("success");
    setLocalData((prev) => {
      const cleaned = removeScheduleEntity(
        { ...prev, schedule: [], tasks: [] },
        collection,
        id,
      );
      return {
        subjects: cleaned.subjects,
        teachers: cleaned.teachers,
        links: cleaned.links,
        gradients: cleaned.gradients,
      };
    });
    setInstanceData((prev) => {
      const cleaned = removeScheduleEntity(
        {
          subjects: [],
          teachers: [],
          links: [],
          gradients: [],
          schedule: [{ week1: [prev] }],
        },
        collection,
        id,
      );
      return cleaned.schedule[0].week1[0];
    });
    if (collection === "subjects" && selectedSubjectId === id) {
      setSelectedSubjectId(null);
    }
    setAttachAfterEdit(false);
    if (collection === "subjects" && selectedSubjectId === id) {
      setPickerType("subject");
      goToScreen("picker");
    } else {
      goToScreen("main");
    }
  };

  const handleOpenPicker = (type, index = null) => {
    if (type === "subject" && localData.subjects.length === 0) {
        setEditingSlotIndex(null);
        openNewSubjectInput();
        return;
    }

    if ((type === 'link' && localData.links.length === 0) || (type === 'teacher' && localData.teachers.length === 0)) {
      setEditingSlotIndex(index);
      setPickerType(type);
      setAttachAfterEdit(true);
      setRelatedEditReturnScreen('main');
      goToScreen(type === 'teacher' ? 'teacherEditor' : 'linkEditor', generateLocalId());
      return;
    }

    setPickerType(type);
    setEditingSlotIndex(index);
    setAttachAfterEdit(false);
    setRelatedEditReturnScreen("picker");
    goToScreen("picker");
  };

  const handleDirectEdit = (type, id, index) => {
    if (!id) return;
    triggerHaptic("open");
    setEditingSlotIndex(index);
    setPickerType(null);
    setAttachAfterEdit(false);
    setRelatedEditReturnScreen("main");

    if (type === "teacher") goToScreen("teacherEditor", id);
    if (type === "link") goToScreen("linkEditor", id);
  };

  const openAdvancedColorPicker = (colorValue, setter) => {
    triggerHaptic("open");
    setAdvancedPickerTarget({ colorValue, setter });
    setShowAdvancedPicker(true);
  };

  const getArrayData = (field, scopeGroup) => ({ array: sanitizeArray(getScopedValue(field, scopeGroup)) });

  const bindItemToCurrentSlot = (type, id) => {
      const field = type === "teacher" ? "teachers" : "links";
      const groupName = type === "teacher" ? "people" : "materials";
      const { array } = getArrayData(field, groupName);
      let nextArray = [...array];

      if (editingSlotIndex !== null && editingSlotIndex < nextArray.length) {
          nextArray[editingSlotIndex] = id;
      } else {
          nextArray.push(id);
      }

      handleGenericSave(field, [...new Set(nextArray)], groupName);
  };

  const getItemVisual = (type, id) => {
      if (type === "teacher") {
          const teacher = localData.teachers.find((item) => item.id === id);
          const appearance = getTeacherAppearance(teacher);
          return {
            icon: getContactIconComponent(appearance.icon, "user"),
            color: appearance.color,
          };
      }
      if (type === "link") {
          const link = localData.links.find((item) => item.id === id);
          const meta = getLinkTypeMeta(link?.type, link?.url);
          return { icon: getLinkIconComponent(link), color: link?.color || meta.color };
      }
      return null;
  };

  const getPickerData = () => {
    if (pickerType === "teacher") {
        const { array: cleanSelected } = getArrayData("teachers", "people");
        const currentSelectedId = editingSlotIndex !== null && editingSlotIndex < cleanSelected.length ? cleanSelected[editingSlotIndex] : null;
        const alreadySelected = cleanSelected.filter((_, i) => i !== editingSlotIndex);

        const options = localData.teachers.map((teacher) => {
            const primaryContact = normalizeTeacherContacts(teacher, () => "")[0];
            const meta = getTeacherContactTypeMeta(primaryContact?.type || "phone");
            const appearance = getTeacherAppearance(teacher);
            return {
                key: teacher.id,
                label: teacher.name,
                hint: primaryContact ? `${t(meta.labelKey, lang)} · ${primaryContact.label || primaryContact.value}` : null,
                iconComponent: getContactIconComponent(appearance.icon, "user"),
                iconColor: appearance.color,
            };
        });
        if (currentSelectedId) options.unshift({ key: 'none', label: t('schedule.lesson_editor.delete_slot', lang) });

        return {
            options,
            selected: currentSelectedId ? [currentSelectedId] : [],
            alreadySelected,
            multi: false,
            onAdd: (name) => openNewRelatedItemEditor("teacher", editingSlotIndex, "picker", name),
            onEdit: canEditCatalog ? (id) => { if (id !== 'none') { setAttachAfterEdit(false); setRelatedEditReturnScreen("picker"); goToScreen("teacherEditor", id); } } : undefined,
            onSave: (key) => {
                let newArr = [...cleanSelected];
                if (key === 'none') {
                    if (editingSlotIndex !== null && editingSlotIndex < newArr.length) newArr.splice(editingSlotIndex, 1);
                } else {
                    if (editingSlotIndex !== null && editingSlotIndex < newArr.length) newArr[editingSlotIndex] = key;
                    else newArr.push(key);
                }
                newArr = [...new Set(newArr)];
                handleGenericSave("teachers", newArr, 'people');
            },
            onReset: scopes.people === 'local' && instanceData.teachers !== undefined ? () => handleResetLocal("teachers") : null
        };
    }

    if (pickerType === "link") {
        const { array: cleanSelected } = getArrayData("links", "materials");
        const currentSelectedId = editingSlotIndex !== null && editingSlotIndex < cleanSelected.length ? cleanSelected[editingSlotIndex] : null;
        const alreadySelected = cleanSelected.filter((_, i) => i !== editingSlotIndex);

        const options = localData.links.map((link) => {
            const meta = getLinkTypeMeta(link.type, link.url);
            return {
                key: link.id,
                label: link.name,
                hint: t(meta.labelKey, lang),
                iconComponent: getLinkIconComponent(link),
                iconColor: link.color || meta.color,
            };
        });
        if (currentSelectedId) options.unshift({ key: 'none', label: t('schedule.lesson_editor.delete_slot', lang) });

        return {
            options,
            selected: currentSelectedId ? [currentSelectedId] : [],
            alreadySelected,
            multi: false,
            onAdd: (name) => openNewRelatedItemEditor("link", editingSlotIndex, "picker", name),
            onEdit: (id) => { if (id !== 'none') { setAttachAfterEdit(false); setRelatedEditReturnScreen("picker"); goToScreen("linkEditor", id); } },
            onSave: (key) => {
                let newArr = [...cleanSelected];
                if (key === 'none') {
                    if (editingSlotIndex !== null && editingSlotIndex < newArr.length) newArr.splice(editingSlotIndex, 1);
                } else {
                    if (editingSlotIndex !== null && editingSlotIndex < newArr.length) newArr[editingSlotIndex] = key;
                    else newArr.push(key);
                }
                newArr = [...new Set(newArr)];
                handleGenericSave("links", newArr, 'materials');
            },
            onReset: scopes.materials === 'local' && instanceData.links !== undefined ? () => handleResetLocal("links") : null
        };
    }

    if (pickerType === "subject") {
        return {
            options: localData.subjects.map((s) => ({ key: s.id, label: s.name, leading: <SubjectMark subject={s} schedule={localData} /> })),
            selected: selectedSubjectId ? [selectedSubjectId] : [],
            multi: false,
            onAdd: name => name?.trim() ? saveSubjectName(name, generateLocalId()) : openNewSubjectInput(),
            onEdit: canEditCatalog ? (id) => { setPickerType("subject"); goToScreen("input", id); } : undefined,
            onSave: selectSubject,
        };
    }

    if (pickerType === "icon") {
        const iconOptions = Object.keys(SUBJECT_ICONS).map((key) => ({
            key: key,
            iconComponent: SUBJECT_ICONS[key]
        }));
        iconOptions.unshift({ key: 'none', iconComponent: null });

        return {
            options: iconOptions,
            selected: currentSubject.icon ? [currentSubject.icon] : ['none'],
            multi: false,
            onSave: (key) => {
                const valueToSave = key === 'none' ? null : key;
                handleUpdateSubject({ icon: valueToSave });
                if (!splitEditor) goToScreen("main");
            }
        };
    }
    return { options: [], selected: [], multi: false };
  };

  const pickerData = currentScreen === "picker" ? getPickerData() : null;

  const editingSubject = currentScreen === "input" && localData.subjects.find(subject => subject.id === editingItemData);

  const getLabel = (type, value) => {
    if (value === "" || value === null || value === undefined) return null;
    if (type === "subject") return localData.subjects.find((s) => s.id === value)?.name;
    if (type === "link" || type === "teacher") {
        const list = sanitizeArray(Array.isArray(value) ? value : [value]);
        if (list.length === 0) return t('schedule.lesson_editor.not_selected', lang);
        const source = type === "link" ? localData.links : localData.teachers;
        const names = list.map(id => source.find(item => item.id === id)?.name).filter(Boolean);
        if (names.length === 0) return t('schedule.lesson_editor.not_selected', lang);
        return names.join(", ");
    }

    if (type === "type") {
        switch (value) {
            case "Лекція": return t('schedule.lesson_types.lecture', lang);
            case "Практика": return t('schedule.lesson_types.practice', lang);
            case "Лабораторна": return t('schedule.lesson_types.lab', lang);
            case "Семінар": return t('schedule.lesson_types.seminar', lang);
            default: return value;
        }
    }

    return value;
  };

  const canSave = (selectedSubjectId !== null || (!live && isEditing)) && !attachmentUploadState.uploading
    && !savingLive && !liveBlocked;
  const choosingSubject = !selectedSubjectId && currentScreen !== 'main';
  const showClassActions = !choosingSubject && !formDirty && (currentScreen === 'main'
    || (splitEditor && ['picker', 'subjectColor'].includes(currentScreen)));
  const saveDraft = () => {
    if (attachmentUploadState.uploading) return warnUnsavedChanges();
    if (canSave && showClassActions) return handleSave();
  };
  const deleteClass = isEditing && canDeleteClass && onDelete ? () => {
    if (livePending.current || liveBlocked) return;
    if (hasUnsavedChanges) return warnUnsavedChanges();
    onDelete();
  } : undefined;
  // A class started from an empty subject would only reset back to the subject list, so it offers no reset.
  const changes = hasUnsavedChanges ? { save: saveDraft, reset: lesson?.subjectId ? resetDraft : undefined } : null;
  const savedSubjects = initialDraft.current?.[4]?.subjects;
  const savedSubject = savedSubjects?.find(subject => subject.id === selectedSubjectId);
  const changedSubjects = useMemo(() => {
    if (!savedSubjects || savedSubjects === localData.subjects) return [];
    const originals = new Map(savedSubjects.map(subject => [subject.id, subject]));
    return localData.subjects.filter(subject => originals.has(subject.id)
      && hasScheduleDataChanged(originals.get(subject.id), subject));
  }, [savedSubjects, localData.subjects]);
  const sharedFields = [
    { fields: ['name', 'fullName'], label: 'common.subject_name' },
    { fields: ['color', 'typeColor', 'colorGradient', 'picture', 'pattern', 'icon'], label: 'settings.sections.appearance' },
    { fields: ['reminder'], label: 'schedule.reminders.title' },
    { fields: ['type'], label: 'common.class_type' },
    { fields: ['room', 'building'], label: 'schedule.main_screen.location' },
    { fields: ['teachers', 'teacher'], label: 'schedule.main_screen.people' },
    { fields: ['links', 'link'], label: 'schedule.main_screen.materials' },
    { fields: ['attachments'], label: 'attachments.title' },
  ].filter(group => savedSubject && group.fields.some(field => hasScheduleDataChanged(currentSubject[field], savedSubject[field])))
    .map(group => t(group.label, lang));
  const changesSummary = changedSubjects.some(subject => subject.id !== selectedSubjectId)
    ? t('schedule.lesson_editor.shared_subjects_summary', lang, { subjects: changedSubjects.map(subject => subject.name).join(', ') })
    : sharedFields.length
    ? t('schedule.lesson_editor.shared_changes_summary', lang, { fields: sharedFields.join(', ') })
    : isEditing ? '' : recurrenceSummary;
  const headerTime = instanceData.timeMode === 'custom'
    ? clock.range(instanceData.startTime, instanceData.endTime)
    : oneClass && slotRun ? clock.range(slotRun.start, slotRun.end)
    : selectedSlotNumbers.length > 1
      ? t('schedule.lesson_editor.selected_slots', lang, { count: selectedSlotNumbers.length })
      : clock.range(storedDefaultTime.start, storedDefaultTime.end);
  const scrollBehindChanges = iosSheet && currentScreen === 'main';

  const renderHeader = () => {
    const closesEditor = splitEditor || currentScreen === 'main' || choosingFirstSubject || !!liveBlocked || savingLive;
    return (
      <View style={[styles.header, dialogLayout ? styles.dialogHeader : styles.sheetHeader, { borderBottomColor: themeColors.borderColor }]}>
        {!closesEditor && (
          <IconButton icon={CaretLeft} iconSize={22} variant={iosSheet ? 'glass' : 'plain'} themeColors={themeColors}
            onPress={() => leaveForm(handleBack)} accessibilityLabel={t('common.back', lang)} />
        )}
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={[styles.headerTitle, { color: themeColors.textColor }]}>
            {splitEditor || choosingFirstSubject ? editorTitle : getHeaderTitle()}
          </Text>
          {closesEditor && (
            <Text numberOfLines={3} style={[styles.headerSubtitle, { color: themeColors.textColor2 }]}>
              {[currentScreen !== 'main' && currentSubject.name, placementLabel, headerTime].filter(Boolean).join(' · ')}
            </Text>
          )}
        </View>
        {closesEditor && (
          <CloseButton themeColors={themeColors} onPress={() => requestClose()} showEscHint={dialogLayout} disabled={savingLive}
            size={iosSheet ? CONTROL_HEIGHT.md : undefined} />
        )}
      </View>
    );
  };

  const handleEditorKeyDown = event => {
    if (event.defaultPrevented || event.key !== 'Enter' || !event.ctrlKey
      || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing
      || !hasDraftChanges || !canSave || !showClassActions) return;
    event.preventDefault();
    if (!event.repeat) handleSave();
  };

  const subjectFirst = splitEditor && !selectedSubjectId;
  const mainPane = (splitEditor || currentScreen === "main") && (
    <View key="main" style={styles.editorPane}>
      <LessonEditorMainScreen
        scrollOffsetRef={mainScrollOffset}
        split={splitEditor && currentScreen === 'main'}
        onDelete={deleteClass}
        onKeyPress={Platform.OS === "web" ? handleEditorKeyDown : undefined}
        changesBarHeight={scrollBehindChanges ? changesBarHeight : 0}
        themeColors={themeColors}
        selectedSubjectId={selectedSubjectId}
        currentSubject={currentSubject}
        gradients={localData.gradients}
        sharedSubject={!!savedSubject || !!lesson?.subjectId}
        liveAccess={live ? {
          details: canEditDetails, time: canEditTime, subject: canEditCatalog || !savedSubject,
          catalog: canEditCatalog, slots: canEditSlots,
        } : undefined}
        setActivePicker={(...args) => leaveForm(() => handleOpenPicker(...args))}
        onDirectEdit={(...args) => leaveForm(() => handleDirectEdit(...args))}
        onEditSubjectColor={() => { if (currentScreen !== "subjectColor") leaveForm(() => goToScreen("subjectColor")); }}
        onPickColor={pickQuickColor}
        getLabel={getLabel}
        scopes={scopes}
        onScopeChange={handleScopeChange}
        getScopedValue={getScopedValue}
        onScopedFieldChange={handleScopedFieldChange}
        getArrayData={getArrayData}
        instanceData={instanceData}
        isEditing={isEditing}
        selectedSlotNumbers={selectedSlotNumbers}
        defaultTime={storedDefaultTime}
        onTimeChange={handleTimeChange}
        timeSlots={timeSlots}
        nextSlot={nextSlot}
        onAddSlot={handleAddSlot}
        onEditSlot={number => leaveForm(() => handleEditSlot(number))}
        onSlotChange={handleSlotChange}
        slotConflict={slotConflict}
        onConflictResolution={handleConflictResolution}
        onTimeModeChange={handleTimeModeChange}
        multipleSlots={multipleSlots}
        onMultipleSlotsChange={canAddClass ? handleMultipleSlotsChange : undefined}
        slotRun={slotRun}
        oneClass={oneClass}
        onOneClassChange={setOneClass}
        placementDate={placementDate}
        onDayChange={isEditing || dateLessons ? undefined : date => placeNewLesson(date, true)}
        recurrenceSelection={recurrenceSelection}
        onRecurrenceChange={setRecurrenceSelection}
        scheduleRepeat={dateLessons ? 1 : normalizeScheduleRepeat(schedule?.repeat)}
        currentWeekNumber={currentWeekNumber}
        scheduleReminder={schedule?.reminder}
        onSubjectReminderChange={handleUpdateSubjectReminder}
        attachments={effectiveAttachmentRefs}
        onAttachmentsChange={handleAttachmentsChange}
        onRemoveStoredAttachment={handleRemoveStoredAttachment}
        onUploadedAttachments={null}
        onAttachmentUploadStateChange={setAttachmentUploadState}
        attachmentUploadState={attachmentUploadState}
        attachmentUserId={user?.uid}
        fileLibrary={fileLibrary}
        getItemVisual={getItemVisual}
        onFileLibraryChange={handleFileLibraryChange}
        enableFileDrop={splitEditor}
      />
    </View>
  );

  return (
    <>
      {isMinimized && (
        <MinimizedEditorBar
          ref={minimizedBarRef}
          title={Number.isInteger(lesson?.index) ? t('schedule.lesson_editor.editing', lang) : t('schedule.lesson_editor.new_lesson_ellipsis', lang)}
          subtitle={currentSubject.name || t('schedule.lesson_editor.subject_not_selected', lang)}
          icon={PencilSimple}
          themeColors={themeColors}
          reduceMotion={reduceMotion}
          tabBarAccessory={minimizedInTabBar}
          onExpand={handleExpand}
          onClose={handleCloseMinimized}
          closeLabel={t('common.close', lang)}
        />
      )}

      {(() => {
        const compactPhoneInput = !dialogLayout && currentScreen === "input";
        const inputExtraHeight = editingSubject ? 60 : 0;
        const inputSheetSizing = compactPhoneInput
          ? getFittedSheetSnapPoints({
            contentHeight: SHEET_HANDLE_HEIGHT + 286 + inputExtraHeight + getSafeBottomPadding(insets.bottom, 16, 10),
            windowHeight,
            topInset: insets.top,
            minHeight: 320,
            initialMaxRatio: 1,
            alwaysExpandable: true,
          })
          : null;
        const editorSnapPoints = dialogLayout ? ['86%']
          : inputSheetSizing?.snapPoints ?? ['100%'];
        return <BottomSheet
        ref={sheetRef}
        visible={!isMinimized}
        onClose={closeEditor}
        onRequestClose={dialogLayout || hasUnsavedChanges || savingLive || liveBlocked ? () => requestClose() : undefined}
        onMinimize={dialogLayout || hasUnsavedChanges || savingLive || liveBlocked ? undefined : () => {
          triggerHaptic("minimize");
          setIsMinimized(true);
        }}
        snapPoints={editorSnapPoints}
        initialSnapIndex={inputSheetSizing?.initialSnapIndex}
        maxWidth={SURFACE.dialogWidth.md}
        wideDialog={splitEditor}
        onKeyDown={handleEditorKeyDown}
        backgroundColor={themeColors.backgroundColor}
        handleColor={themeColors.borderColor || "#ccc"}
        header={renderHeader()}
        floatingHeader
        enableContentPanningGesture={false}
        accessibilityLabel={splitEditor ? editorTitle : getHeaderTitle()}
        closeAccessibilityLabel={t('common.close', lang)}
        testID="lesson-editor-sheet"
      >
          {savingLive || liveBlocked ? <View style={styles.liveStatus}>
            {!savingLive && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.dangerColor }]}>
              {t(liveBlocked, lang)}
            </Text>}
            <AppButton themeColors={themeColors} loading={savingLive} label={savingLive ? liveSaveLabel : t('common.close', lang)}
              onPress={() => requestClose()} />
          </View> : <>
          <View style={styles.editorBody}>
          {Background && <Background {...background} />}
          {!subjectFirst && mainPane}
          {currentScreen !== "main" && (
          <Animated.View
            style={[styles.editorPane, { opacity: screenOpacity }, splitEditor && { [subjectFirst ? 'borderRightWidth' : 'borderLeftWidth']: StyleSheet.hairlineWidth, borderColor: themeColors.borderColor }]}
          >
            {splitEditor && (
              <View style={[styles.header, styles.dialogHeader, { borderBottomColor: themeColors.borderColor }]}>
                {!choosingFirstSubject && (
                  <IconButton icon={CaretLeft} iconSize={22} themeColors={themeColors} onPress={() => leaveForm(handleBack)} accessibilityLabel={t('common.back', lang)} />
                )}
                <Text accessibilityRole="header" style={[styles.headerText, styles.headerTitle, { color: themeColors.textColor }]}>{getHeaderTitle()}</Text>
              </View>
            )}
            {currentScreen === "slotTime" && (
              <SheetScrollView underHeader contentContainerStyle={{
                padding: SPACE.lg,
                paddingBottom: dialogLayout ? SPACE.lg : getSafeBottomPadding(insets.bottom, SPACE.lg, 10),
                gap: SPACE.md,
              }}>
                <Text style={{ color: themeColors.textColor2, fontSize: 14, lineHeight: 20 }}>{t('schedule.lesson_editor.slot_edit_scope', lang)}</Text>
                <ScheduleTimeEditor value={timingDraft || createScheduleTimingDraft(schedule)} onChange={handleTimingChange}
                  slotNumber={editingItemData} themeColors={themeColors} lang={lang} mode={mode} />
                <AppButton size="lg" label={t('common.done', lang)} onPress={handleBack} themeColors={themeColors} fullWidth />
              </SheetScrollView>
            )}

            {currentScreen === "subjectColor" && (
              <LessonEditorSubjectColorScreen
                  key={selectedSubjectId}
                  onLeavePattern={leaveForm}
                  onDirtyChange={setFormDirty}
                  onToggleSavedPattern={pattern => setGlobalDraft(prev => ({
                      savedPatterns: toggleSavedPattern(prev.savedPatterns, pattern),
                  }))}
                  split={splitEditor}
                  themeColors={themeColors}
                  currentSubject={currentSubject}
                  gradients={localData.gradients}
                  onSelect={(updates) => {
                      handleUpdateSubject(updates);
                      if (!splitEditor || updates.pattern) goToScreen("main");
                  }}
                  onOpenColorPicker={openAdvancedColorPicker}
                  onEditGradient={canEditCatalog ? (grad) => {
                      setEditingGradient(grad);
                      goToScreen("gradientEdit");
                  } : undefined}
                  onAddGradient={() => {
                      const newG = { id: generateLocalId(), colors: ["#4facfe", "#00f2fe"] };
                      setEditingGradient(newG);
                      goToScreen("gradientEdit");
                  }}
              />
            )}

            {currentScreen === "gradientEdit" && editingGradient && (
              <LessonEditorGradientEditScreen
                themeColors={themeColors}
                gradientToEdit={editingGradient}
                onSave={handleSaveGradient}
                onDirtyChange={setFormDirty}
                onDelete={!live && localData.gradients.some(g => g.id === editingGradient.id)
                  ? () => handleDeleteEntity("gradients", editingGradient.id)
                  : null}
              />
            )}

            {currentScreen === "picker" && (
              <LessonEditorPickerScreen
                key={pickerType}
                title={getHeaderTitle()}
                options={pickerData.options}
                selectedValues={pickerData.selected}
                alreadySelected={pickerData.alreadySelected}
                multiSelect={pickerData.multi}
                onSave={pickerData.onSave}
                onReset={pickerData.onReset}
                onEdit={pickerData.onEdit}
                onAdd={pickerData.onAdd}
                themeColors={themeColors}
                layout={pickerType === 'icon' ? 'grid' : 'list'}
                subjectPicker={pickerType === 'subject'}
                groupedSubjects={iosSheet && pickerType === 'subject'}
              />
            )}

            {currentScreen === "input" && (
              <LessonEditorInputScreen
                  key={editingItemData}
                  title={getHeaderTitle()}
                  initialValue={editingSubject?.name || ""}
                  placeholder={t('common.subject_name', lang)}
                  inputPlaceholder={t('schedule.lesson_editor.placeholder_subject_name', lang)}
                  onSave={saveSubjectName}
                  requiredMessage={t('schedule.lesson_editor.subject_name_required', lang)}
                  onDirtyChange={setFormDirty}
                  onDelete={!live && editingSubject ? () => handleDeleteEntity("subjects", editingSubject.id, editingSubject.name) : null}
                  themeColors={themeColors}
                  saveLabel={t(editingSubject ? "common.done" : "schedule.lesson_editor.create_subject", lang)}
                  autoFocusDelayMs={choosingFirstSubject ? 280 : 0}
              />
            )}

            {currentScreen === "teacherEditor" && (
                <TeacherEditor
                  key={editingItemData}
                  allowContacts={!live}
                  teacherId={editingItemData}
                  onDirtyChange={setFormDirty}
                  localTeacherData={localData.teachers.find(t => t.id === editingItemData) || newRelatedItemFallback}
                  initialContactId={
                    !live && initialEditTarget?.type === "teacher" && initialEditTarget.teacherId === editingItemData
                      ? initialEditTarget.contactId
                      : null
                  }
                  initialContact={
                    !live && initialEditTarget?.type === "teacher" && initialEditTarget.teacherId === editingItemData
                      ? initialEditTarget.contact
                      : null
                  }
                  onSaveLocal={(updated) => {
                      triggerHaptic("success");
                      setLocalData(prev => {
                          const exists = prev.teachers.some(t => t.id === updated.id);
                          return {
                              ...prev,
                              teachers: exists
                                  ? prev.teachers.map(t => t.id === updated.id ? updated : t)
                                  : [...prev.teachers, updated]
                          };
                      });
                      if (attachAfterEdit) {
                        bindItemToCurrentSlot("teacher", updated.id);
                        setAttachAfterEdit(false);
                      } else {
                        goToScreen(pickerType === "teacher" ? getRelatedEditReturnScreen("teacher") : "main");
                      }
                  }}
                  onDelete={!live && localData.teachers.some(t => t.id === editingItemData)
                    ? () => handleDeleteEntity("teachers", editingItemData, localData.teachers.find(t => t.id === editingItemData)?.name)
                    : null}
                  onBack={() => leaveForm(handleBack)}
                  saveLabel={localData.teachers.some(t => t.id === editingItemData) ? undefined : t("common.create", lang)}
                  onOpenColorPicker={openAdvancedColorPicker}
                  themeColors={themeColors}
                />
            )}

            {currentScreen === "linkEditor" && (
                <LinkEditor
                  key={editingItemData}
                  linkId={editingItemData}
                  onDirtyChange={setFormDirty}
                  localLinkData={localData.links.find(l => l.id === editingItemData) || newRelatedItemFallback}
                  onSaveLocal={(updated) => {
                      triggerHaptic("success");
                      setLocalData(prev => {
                          const exists = prev.links.some(l => l.id === updated.id);
                          return {
                              ...prev,
                              links: exists
                                  ? prev.links.map(l => l.id === updated.id ? updated : l)
                                  : [...prev.links, updated]
                          };
                      });
                      if (attachAfterEdit) {
                        bindItemToCurrentSlot("link", updated.id);
                        setAttachAfterEdit(false);
                      } else {
                        goToScreen(pickerType === "link" ? getRelatedEditReturnScreen("link") : "main");
                      }
                  }}
                  onDelete={localData.links.some(l => l.id === editingItemData)
                    ? () => handleDeleteEntity("links", editingItemData, localData.links.find(l => l.id === editingItemData)?.name)
                    : null}
                  onBack={() => leaveForm(handleBack)}
                  saveLabel={localData.links.some(l => l.id === editingItemData) ? undefined : t("common.create", lang)}
                  onOpenColorPicker={openAdvancedColorPicker}
                  themeColors={themeColors}
                />
            )}
          </Animated.View>
          )}
          {subjectFirst && mainPane}
          </View>
          <View pointerEvents="box-none" onLayout={iosSheet ? event => setChangesBarHeight(event.nativeEvent.layout.height) : undefined}>
            <UnsavedChangesBar changes={showClassActions ? changes : null} alertCount={changesAlerts} themeColors={themeColors}
              reduceMotion={reduceMotion} inline pinned scrollBehind={scrollBehindChanges} compact={isShort}
              summary={changesSummary}
              saveLabel={liveSaveLabel || (isEditing ? undefined : t('schedule.lesson_editor.add_class', lang))}
              saveShortcut={Platform.OS === 'web' ? 'Ctrl+Enter' : undefined}
              bottomOffset={dialogLayout ? 0 : insets.bottom} />
          </View>
          </>}
      </BottomSheet>;
      })()}

      {advancedPickerTarget && !liveBlocked && (
        <AdvancedColorPicker
          visible={showAdvancedPicker}
          initialColor={advancedPickerTarget.colorValue}
          onSave={(color) => {
            advancedPickerTarget.setter(color);
            setShowAdvancedPicker(false);
          }}
          onClose={() => {
            setShowAdvancedPicker(false);
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  liveStatus: { flex: 1, padding: SPACE.xl, gap: SPACE.lg, alignItems: 'center', justifyContent: 'center' },
  editorBody: { flex: 1, flexDirection: 'row' },
  editorPane: { flex: 1, minWidth: 0, minHeight: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  sheetHeader: {
    paddingLeft: SPACE.lg, paddingRight: SPACE.md, paddingBottom: SPACE.sm,
    ...(Platform.OS === 'ios' && { borderBottomWidth: 0, paddingRight: SPACE.lg }),
  },
  dialogHeader: { minHeight: BAR_HEIGHT, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  headerText: { flex: 1, minWidth: 0 },
  headerTitle: TYPE.title,
  headerSubtitle: { fontSize: 13, lineHeight: 18 },
});
