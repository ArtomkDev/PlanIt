import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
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
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { useDaySchedule } from "../../../context/DayScheduleProvider";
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
import { triggerHaptic } from "../../../utils/haptics";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import useWindowClass from "../../../hooks/useWindowClass";
import {
  deleteLocalAttachmentCaches,
  normalizeAttachmentDraftList,
  normalizeAttachmentLibrary,
  resolveAttachmentList,
} from "../../../services/attachmentService";
import {
  addMinutes,
  appendScheduleSlot,
  buildLessonTimes,
  buildScheduleSlots,
  createScheduleTimingDraft,
  extendScheduleSlots,
  findScheduleTimingConflict,
  materializeScheduleLessons,
  getDurationMinutes,
  normalizeScheduleRepeat,
  normalizeScheduleTiming,
  parseTimeToMinutes,
} from "../../../utils/scheduleTime";
import { removeScheduleEntity } from "../../../utils/scheduleDeletion";
import { getNextSubjectColor } from "../../../utils/scheduleColors";
import { hasScheduleDataChanged } from "../../../utils/scheduleDataFingerprint";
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
      inputType: null,
      editingItemData: requestedTeacherId,
    };
  }

  if (initialEditTarget?.type === "subject" || !subjectId) {
    const hasSubjects = (dataSource?.subjects || []).length > 0;
    return {
      currentScreen: hasSubjects ? "picker" : "input",
      pickerType: "subject",
      inputType: hasSubjects ? null : "subject_rename",
      editingItemData: hasSubjects ? null : generateLocalId(),
    };
  }

  return {
    currentScreen: "main",
    pickerType: null,
    inputType: null,
    editingItemData: null,
  };
};

export default function LessonEditor({ lesson, initialEditTarget = null, onClose, onDelete, onPlaced, minimizedInTabBar = false }) {
  const clock = useTimeFormat();
  const { global, schedule, lang, user } = useScheduleData();
  const { setGlobalDraft, setScheduleDraft } = useScheduleActions();
  const { getDayIndex, calculateCurrentWeek, currentDate } = useDaySchedule();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = useMemo(() => themes.getColors(mode, accent), [mode, accent]);
  const reduceMotion = useReducedMotionPreference();
  const { height: windowHeight, windowClass, isShort, supportsWideLayout } = useWindowClass();
  const dialogLayout = supportsWideLayout && !isShort && windowClass !== 'compact';
  const splitEditor = dialogLayout && windowClass !== 'medium';
  const iosSheet = Platform.OS === 'ios' && !dialogLayout;
  const isEditing = Number.isInteger(lesson?.index);
  const editorTitle = t(isEditing ? 'schedule.lesson_editor.edit' : 'schedule.lesson_editor.new_lesson', lang);

  const dataSource = schedule;
  // A new class asked for in a spare slot below the last one brings that slot along, as a class dropped there does.
  const initialTimingDraft = () => {
    const wanted = lesson?.slotNumber;
    if (isEditing || !Number.isInteger(wanted) || !Array.isArray(schedule?.slotDurations) || wanted <= schedule.slotDurations.length) return null;
    const extended = extendScheduleSlots(schedule, wanted);
    if (extended.slotDurations.length !== wanted) return null;
    return { ...createScheduleTimingDraft(extended), slotDurations: extended.slotDurations, breaks: extended.breaks };
  };
  const [timingDraft, setTimingDraft] = useState(initialTimingDraft);
  const timingSchedule = useMemo(() => timingDraft ? { ...normalizeScheduleTiming(schedule), ...timingDraft } : schedule, [schedule, timingDraft]);

  const [localData, setLocalData] = useState(() => ({
    subjects: deepClone(dataSource?.subjects),
    teachers: deepClone(dataSource?.teachers),
    links: deepClone(dataSource?.links),
    gradients: deepClone(dataSource?.gradients),
  }));

  const getCleanInstanceData = (data) => {
    if (!data || typeof data !== 'object') return {};
    const { subjectId, recurrence, ...rest } = data;
    return rest;
  };

  const [selectedSubjectId, setSelectedSubjectId] = useState(lesson?.subjectId || null);
  // A new class keeps its own day: it follows the shown day until a day is chosen here.
  const [newLessonDate, setNewLessonDate] = useState(currentDate);
  const placementDate = isEditing ? currentDate : newLessonDate;
  const dayChosenRef = useRef(false);
  const timingChosenRef = useRef(false);
  // A class asked for beside another one takes that time as it is, but only on the day it was asked for.
  const besideRef = useRef(!isEditing && !!lesson?.beside);
  const initialTimingData = (date = placementDate) => {
    const day = dataSource?.schedule?.[getDayIndex(date)]?.[`week${calculateCurrentWeek(date)}`] || [];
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
    const available = requested && (besideRef.current || isFree(requested)) ? requested : slots.find(isFree);
    return available ? { timeMode: "slot", slotNumber: available.number } : { timeMode: "slot" };
  };
  const [swapTiming] = useState(initialTimingData);
  const [instanceData, setInstanceData] = useState(swapTiming);
  const [selectedSlotNumbers, setSelectedSlotNumbers] = useState(() => (
    swapTiming.timeMode === 'slot' && Number.isInteger(swapTiming.slotNumber) ? [swapTiming.slotNumber] : []
  ));
  const [slotConflict, setSlotConflict] = useState(null);
  const [conflictResolutions, setConflictResolutions] = useState({});

  const dayIndex = getDayIndex(placementDate);
  const currentWeekNumber = calculateCurrentWeek(placementDate);
  const resolveInitialRecurrence = () => (
    isEditing ? getLessonSeriesContext(dataSource, dayIndex, currentWeekNumber, lesson.index).selection
      : getLessonRecurrenceSelection(dataSource, dayIndex, currentWeekNumber, lesson)
  );
  const [recurrenceSelection, setRecurrenceSelection] = useState(resolveInitialRecurrence);
  const [initialRecurrenceSelection, setInitialRecurrenceSelection] = useState(recurrenceSelection);
  const [editScope, setEditScope] = useState('week');
  const editId = useRef(generateLocalId()).current;
  // An edited class asks which cycle weeks to change only when it is saved.
  const recurrenceSummary = isEditing ? null
    : recurrenceSelection.mode === 'all'
    ? t('schedule.lesson_editor.repeat_every_week', lang)
    : t('schedule.lesson_editor.repeat_selected_weeks_value', lang, { weeks: recurrenceSelection.weeks.join(', ') });
  const placementDay = useMemo(
    () => placementDate.toLocaleDateString(t('locale', lang), { weekday: 'long', day: 'numeric', month: 'long' }),
    [lang, placementDate],
  );
  const placementLabel = isEditing ? `${placementDay} · ${t('common.week', lang, { week: currentWeekNumber })}` : placementDay;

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
    const canSwap = result.canSwap && isEditing && (!multipleSlots || selectedSlotNumbers.every(number => number === slotNumber));
    return { ...result, canSwap, slotNumber, signature: JSON.stringify([slotNumber, recurrenceSelection, result.conflicts]) };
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
    setNewLessonDate(date);
    const recurrence = getLessonRecurrenceSelection(dataSource, getDayIndex(date), calculateCurrentWeek(date), lesson);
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
    if (isEditing || dayChosenRef.current || newLessonDate.toDateString() === currentDate.toDateString()) return;
    placeNewLesson(currentDate, false);
  }, [currentDate]);

  const [scopes, setScopes] = useState({
    people: 'global',
    type: 'global',
    location: 'global',
    materials: 'global',
    attachments: 'global'
  });

  const initialEditorRouteRef = useRef(null);
  if (!initialEditorRouteRef.current) {
    initialEditorRouteRef.current = getInitialEditorRoute(initialEditTarget, dataSource, lesson?.subjectId);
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
  const [inputType, setInputType] = useState(initialEditorRouteRef.current.inputType);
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
  const [formDirty, setFormDirty] = useState(false);
  const [changesAlerts, setChangesAlerts] = useState(0);
  const hasDraftChanges = useMemo(() => [
    selectedSubjectId, instanceData, scopes, recurrenceSelection, localData, timingDraft, selectedSlotNumbers,
  ].some((value, index) => initialDraft.current && hasScheduleDataChanged(initialDraft.current[index], value)),
  [selectedSubjectId, instanceData, scopes, recurrenceSelection, localData, timingDraft, selectedSlotNumbers]);
  const hasUnsavedChanges = hasDraftChanges || formDirty || attachmentUploadState.uploading;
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
    setInputType(route.inputType);
    setEditingSlotIndex(null);
    setAttachAfterEdit(false);
    setRelatedEditReturnScreen("main");
  };

  useEffect(() => {
    const initialInstanceData = didSyncInitialRouteRef.current ? initialTimingData() : { ...swapTiming };
    if (isEditing) {
      const subject = dataSource?.subjects?.find(item => item.id === lesson?.subjectId) || {};
      for (const field of ['teachers', 'type', 'building', 'room', 'links', 'attachments']) {
        const value = field === 'teachers' ? normalizeTeacherIds(subject) : subject[field];
        if (initialInstanceData[field] === undefined && value !== undefined) initialInstanceData[field] = JSON.parse(JSON.stringify(value));
      }
    }
    const nextRecurrence = resolveInitialRecurrence();
    setInitialRecurrenceSelection(nextRecurrence);

    const nextScopes = {
      people: isEditing || initialInstanceData.teachers !== undefined ? 'local' : 'global',
      type: isEditing || initialInstanceData.type !== undefined ? 'local' : 'global',
      location: isEditing || initialInstanceData.building !== undefined || initialInstanceData.room !== undefined ? 'local' : 'global',
      materials: isEditing || initialInstanceData.links !== undefined ? 'local' : 'global',
      attachments: isEditing || initialInstanceData.attachments !== undefined ? 'local' : 'global'
    };

    const nextLocalData = {
        subjects: deepClone(dataSource?.subjects),
        teachers: deepClone(dataSource?.teachers),
        links: deepClone(dataSource?.links),
        gradients: deepClone(dataSource?.gradients),
    };
    const nextTimingDraft = didSyncInitialRouteRef.current ? initialTimingDraft() : timingDraft;
    const initialSlots = initialInstanceData.timeMode === 'slot' && Number.isInteger(initialInstanceData.slotNumber)
      ? [initialInstanceData.slotNumber] : [];
    initialDraft.current = [lesson?.subjectId || null, initialInstanceData, nextScopes, nextRecurrence, nextLocalData, nextTimingDraft, initialSlots];

    const nextRoute = didSyncInitialRouteRef.current
      ? getInitialEditorRoute(initialEditTarget, dataSource, lesson?.subjectId)
      : initialEditorRouteRef.current;
    didSyncInitialRouteRef.current = true;
    restoreDraft(initialDraft.current, nextRoute);

    if (isMinimized) {
      handleExpand(false);
    }
  }, [initialEditTarget, lesson]);

  const handleExpand = (withHaptic = true) => {
    if (withHaptic) triggerHaptic("expand");
    minimizedBarRef.current?.dismiss(() => setIsMinimized(false));
  };

  const closeEditor = () => {
    onClose?.();
  };

  const requestClose = async (navigationAction) => {
    if (attachmentUploadState.uploading) return warnUnsavedChanges();
    if (hasUnsavedChanges) {
      const action = await dialog.choose({
        title: t('common.unsaved_prompt', lang),
        message: t('common.discard_desc', lang),
        options: [
          ...(!formDirty && selectedSubjectId ? [{ label: t('common.save', lang), value: 'save', primary: true }] : []),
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
      setNewLessonDate(currentDate);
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
  const effectiveAttachmentRefs = scopes.attachments === 'global'
    ? normalizeAttachmentDraftList(currentSubject.attachments)
    : normalizeAttachmentDraftList(instanceData.attachments);

  const sanitizeArray = (arr) => {
      if (!Array.isArray(arr)) return [];
      return arr.flat(Infinity).filter(id => id && id !== 0 && id !== "0");
  };

  const goToScreen = (screenName, data = null) => {
    Keyboard.dismiss();
    setFormDirty(false);
    if (screenName === "main" && !selectedSubjectId) {
      setPickerType("subject");
      setInputType(null);
      setCurrentScreen("picker");
      return;
    }
    if (data !== null) setEditingItemData(data);
    setCurrentScreen(screenName);
  };
  const handleEditSlot = (slotNumber) => {
    goToScreen("slotTime", slotNumber);
  };

  const [newSubjectName, setNewSubjectName] = useState("");
  const [newRelatedItemName, setNewRelatedItemName] = useState("");
  const newRelatedItemFallback = useMemo(
    () => (newRelatedItemName ? { name: newRelatedItemName } : EMPTY_ENTITY),
    [newRelatedItemName],
  );
  const openNewSubjectInput = (name = "") => {
    const newId = generateLocalId();
    setNewSubjectName(typeof name === "string" ? name : "");
    setPickerType("subject");
    setInputType("subject_rename");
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
    setInputType(null);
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

    if (currentScreen === "input" && inputType === "subject_rename") {
      return goToScreen(localData.subjects.length > 0 ? "picker" : "main");
    }

    if (["picker", "input", "subjectColor"].includes(currentScreen)) {
        return goToScreen("main");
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
        case "input":
            if (inputType === 'building') return t('common.building', lang);
            if (inputType === 'room') return t('common.room', lang);
            if (inputType === 'type') return t('common.class_type', lang);
            if (inputType === 'subject_rename') {
                const isExistingSubject = localData.subjects.some((subject) => subject.id === editingItemData);
                return isExistingSubject ? t('schedule.lesson_editor.change_name', lang) : t('schedule.lesson_editor.new_subject', lang);
            }
            return t('schedule.lesson_editor.input', lang);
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
    if (slotConflict) return;
    const { slotNumber: _slotNumber, ...ownTimeData } = instanceData;
    const lessonData = oneClass && slotRun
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
    const lessonChanged = isEditing && [[0, selectedSubjectId], [1, lessonData], [2, scopes], [6, selectedSlotNumbers]]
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
    const conflictActions = Object.fromEntries(Object.entries(conflictResolutions).map(([number, resolution]) => [number, resolution.action]));
    const editOptions = { ...placementOptions, editScope: isEditing ? scope : undefined };
    if (lessonData.timeMode === 'slot') {
      for (const slotNumber of selectedSlotNumbers) {
        const conflict = getSlotConflict(slotNumber, applyLessonEdit(timingSchedule, {
          ...editOptions, lesson: { timeMode: 'slot', slotNumber }, preview: true,
        }));
        const resolution = conflictResolutions[slotNumber];
        if (!conflict.conflicts.length || (resolution?.signature === conflict.signature && (resolution.action !== 'swap' || conflict.canSwap))) continue;
        if (isAgreedTime({ timeMode: 'slot', slotNumber })) {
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
        const day = new Date(2024, 0, 1 + conflict.dayIndex).toLocaleDateString(lang, { weekday: 'long' });
        dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.conflict', lang, { ...conflict, day, start: clock.time(conflict.start), end: clock.time(conflict.end) }) });
        return;
      }
    }
    const draftAttachments = normalizeAttachmentDraftList(effectiveAttachmentRefs);
    const resolvedDraftAttachments = resolveAttachmentList(draftAttachments, fileLibrary);
    const hasPendingAttachments = resolvedDraftAttachments.some((attachment) => (
      !attachment?.fileId
      && !attachment?.storagePath
    ));

    if (attachmentUploadState.uploading || hasPendingAttachments) {
      triggerHaptic("error");
      setAttachmentUploadState({
        uploading: false,
        attachmentId: null,
        progress: 0,
        error: t('attachments.errors.upload_incomplete', lang),
      });
      return;
    }

    const persistedAttachments = normalizeAttachmentDraftList(draftAttachments);

    let savedScheduleSnapshot = null;
    setScheduleDraft((prev) => {
      const next = { ...prev, ...timingDraft };
      const removedEntities = ["subjects", "teachers", "links", "gradients"].flatMap((collection) => {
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
          savedScheduleSnapshot = finishDeletionCleanup(next);
          return savedScheduleSnapshot;
      }

      const lessonObject = { ...lessonData };
      if (selectedSubjectId) {
        lessonObject.subjectId = selectedSubjectId;
        delete lessonObject.subjectDeleted;
      } else {
        delete lessonObject.subjectId;
        lessonObject.subjectDeleted = true;
      }
      if (scopes.attachments === 'local') {
        lessonObject.attachments = persistedAttachments;
      } else {
        delete lessonObject.attachments;
      }

      if (scopes.people === 'global') delete lessonObject.teachers;
      if (scopes.type === 'global') delete lessonObject.type;
      if (scopes.location === 'global') {
          delete lessonObject.building;
          delete lessonObject.room;
      }
      if (scopes.materials === 'global') delete lessonObject.links;
      if (scopes.attachments === 'global') delete lessonObject.attachments;

      Object.keys(lessonObject).forEach(key => {
          if (lessonObject[key] === undefined || lessonObject[key] === null) {
              delete lessonObject[key];
          }
      });

      delete lessonObject.defaultStartTime;
      delete lessonObject.defaultEndTime;
      if (lessonObject.timeMode === "slot") {
        delete lessonObject.startTime;
        delete lessonObject.endTime;
      } else {
        delete lessonObject.slotNumber;
      }

      const fieldGroups = { teachers: 'people', type: 'type', building: 'location', room: 'location', links: 'materials', attachments: 'attachments' };
      const unchangedFields = isEditing && selectedSubjectId === initialDraft.current[0]
        ? Object.keys(fieldGroups).filter(field => !hasScheduleDataChanged(lessonData[field], initialDraft.current[1][field])
          && scopes[fieldGroups[field]] === initialDraft.current[2][fieldGroups[field]]) : [];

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

      savedScheduleSnapshot = finishDeletionCleanup(withRecurrence);
      return savedScheduleSnapshot;
    });

    const attachmentsToDelete = scopes.attachments === 'local' ? [] : (() => {
      if (!removedStoredAttachments.length) return [];
      const referencedPaths = new Set();
      const addPaths = (list) => {
        if (!Array.isArray(list)) return;
        list.forEach((item) => {
          if (item?.storagePath) referencedPaths.add(item.storagePath);
        });
      };
      addPaths(fileLibrary);
      (savedScheduleSnapshot?.subjects || []).forEach((subject) => addPaths(subject?.attachments));
      (savedScheduleSnapshot?.schedule || []).forEach((day) => {
        if (!day || typeof day !== 'object') return;
        Object.values(day).forEach((weekLessons) => {
          if (!Array.isArray(weekLessons)) return;
          weekLessons.forEach((entry) => addPaths(entry?.attachments));
        });
      });
      return removedStoredAttachments.filter((item) => item?.storagePath && !referencedPaths.has(item.storagePath));
    })();
    if (attachmentsToDelete.length > 0) {
      deleteLocalAttachmentCaches(attachmentsToDelete).catch(() => {});
    }
    setRemovedStoredAttachments([]);
    setAttachmentUploadState({ uploading: false });
    // A class placed on another day than the one shown is shown there, so it does not seem lost.
    if (!isEditing && dayChosenRef.current) onPlaced?.(placementDate);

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
    if (scope === 'local' && scopes[group] !== 'local') {
      const fields = {
        people: ['teachers'], type: ['type'], location: ['building', 'room'],
        materials: ['links'], attachments: ['attachments'],
      }[group];
      setInstanceData(previous => {
        const next = { ...previous };
        for (const field of fields) {
          if (next[field] !== undefined) continue;
          const inherited = field === 'teachers'
            ? normalizeTeacherIds(currentSubject)
            : currentSubject[field];
          next[field] = inherited ?? (['teachers', 'links', 'attachments'].includes(field) ? [] : '');
        }
        return next;
      });
    }
    setScopes(previous => ({ ...previous, [group]: scope }));
  };

  const handleAttachmentsChange = (nextAttachments) => {
    const cleanAttachments = normalizeAttachmentDraftList(nextAttachments);
    if (scopes.attachments === 'global') {
      handleUpdateSubject({ attachments: cleanAttachments });
      setInstanceData((prev) => {
        const next = { ...prev };
        delete next.attachments;
        return next;
      });
    } else {
      handleUpdateInstance({ attachments: cleanAttachments });
    }
  };

  const handleFileLibraryChange = (nextFiles) => {
    setGlobalDraft((prev) => ({
      ...prev,
      fileLibrary: normalizeAttachmentLibrary(nextFiles),
    }));
  };

  const handleRemoveStoredAttachment = (attachment) => {
    if (!attachment?.storagePath) return;
    setRemovedStoredAttachments((prev) => (
      prev.some((item) => item.storagePath === attachment.storagePath)
        ? prev
        : [...prev, attachment]
    ));
  };

  const handleGenericSave = (field, value, groupName) => {
      const cleanValue = Array.isArray(value) ? sanitizeArray(value) : value;
      const scope = scopes[groupName] || 'global';

      if (scope === 'global') {
          handleUpdateSubject({ [field]: cleanValue });
          setInstanceData(prev => {
              const next = { ...prev };
              delete next[field];
              return next;
          });
      } else {
          handleUpdateInstance({ [field]: cleanValue });
      }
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

  const handleRenameSubject = (name) => {
    const newName = name.trim();
    const isNewSubject = !localData.subjects.some((s) => s.id === editingItemData);
    const sameName = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    const existing = isNewSubject && localData.subjects.find((s) => !s.isDeleted && sameName(s.name) === sameName(newName));
    if (existing) {
      setFormDirty(false);
      setSelectedSubjectId(existing.id);
      setCurrentScreen("main");
      return;
    }
    if (editingItemData) {
       setLocalData((prev) => {
        const nextSubjects = [...prev.subjects];
        const idx = nextSubjects.findIndex((s) => s.id === editingItemData);
        if (idx !== -1) {
            nextSubjects[idx] = { ...nextSubjects[idx], name: newName };
        } else {
            nextSubjects.push({ id: editingItemData, name: newName, color: getNextSubjectColor(nextSubjects), typeColor: "color" });
        }
        return { ...prev, subjects: nextSubjects };
      });

      const isNew = !localData.subjects.some((s) => s.id === editingItemData);
      if (isNew) {
          setFormDirty(false);
          setSelectedSubjectId(editingItemData);
          setCurrentScreen("main");
      } else {
          goToScreen("picker");
      }
    }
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
    if (["building", "room", "type"].includes(type)) {
        setInputType(type);
        setPickerType(null);
        setAttachAfterEdit(false);
        setRelatedEditReturnScreen("main");
        goToScreen("input");
        return;
    }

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
    setInputType(null);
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

  const getScopedValue = (field, scopeGroup) => {
    const source = scopes[scopeGroup] === 'global' ? currentSubject : instanceData;
    return field === 'teachers' ? normalizeTeacherIds(source) : source[field];
  };
  const handleScopedFieldChange = (field, scopeGroup, value) => {
    if (scopes[scopeGroup] === 'global') handleUpdateSubject({ [field]: value });
    else handleUpdateInstance({ [field]: value });
  };
  const getArrayData = (field, scopeGroup) => ({ array: sanitizeArray(getScopedValue(field, scopeGroup)), isInherited: false });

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
            onEdit: (id) => { if (id !== 'none') { setAttachAfterEdit(false); setRelatedEditReturnScreen("picker"); goToScreen("teacherEditor", id); } },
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
            onAdd: openNewSubjectInput,
            onEdit: (id) => { setPickerType("subject"); setInputType("subject_rename"); goToScreen("input", id); },
            onSave: (key) => { setSelectedSubjectId(key); setCurrentScreen("main"); }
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
                goToScreen("main");
            }
        };
    }
    return { options: [], selected: [], multi: false };
  };

  const pickerData = currentScreen === "picker" ? getPickerData() : null;

  const getInputData = () => {
      if (inputType === "building") {
          const scope = scopes.location;
          const hasLocal = instanceData.building !== undefined;
          const currentBuilding = scope === 'local' ? (hasLocal ? instanceData.building : "") : currentSubject.building;

          return {
            val: currentBuilding || "",
            ph: t('schedule.lesson_editor.placeholder_building', lang),
            onSave: (val) => handleGenericSave("building", val, 'location'),
            onReset: scope === 'local' && hasLocal ? () => handleResetLocal("building") : null
          };
      }
      if (inputType === "room") {
          const scope = scopes.location;
          const hasLocal = instanceData.room !== undefined;
          const currentRoom = scope === 'local' ? (hasLocal ? instanceData.room : "") : currentSubject.room;

          return {
            val: currentRoom || "",
            ph: t('schedule.lesson_editor.placeholder_room', lang),
            onSave: (val) => handleGenericSave("room", val, 'location'),
            onReset: scope === 'local' && hasLocal ? () => handleResetLocal("room") : null
          };
      }
      if (inputType === "type") {
          const scope = scopes.type;
          const hasLocal = instanceData.type !== undefined;
          const currentType = scope === 'local' ? (hasLocal ? instanceData.type : "") : currentSubject.type;

          return {
            val: currentType || "",
            ph: t('common.class_type', lang),
            onSave: (val) => handleGenericSave("type", val, 'type'),
            onReset: scope === 'local' && hasLocal ? () => handleResetLocal("type") : null
          };
      }
      if (inputType === "subject_rename") {
          const subj = localData.subjects.find(s => s.id === editingItemData);
          return {
              val: subj?.name || newSubjectName,
              ph: t('common.subject_name', lang),
              inputPlaceholder: t('schedule.lesson_editor.placeholder_subject_name', lang),
              requiredMessage: t('schedule.lesson_editor.subject_name_required', lang),
              onSave: handleRenameSubject,
              onDelete: subj
                ? () => handleDeleteEntity("subjects", subj.id, subj.name)
                : null,
          };
      }
      return { val: "", ph: "", onSave: () => {} };
  };
  const inputData = currentScreen === "input" ? getInputData() : null;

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

  const canSave = (selectedSubjectId !== null || Number.isInteger(lesson?.index)) && !attachmentUploadState.uploading;
  const choosingSubject = currentScreen === 'picker' && !selectedSubjectId;
  const saveDraft = () => {
    if (attachmentUploadState.uploading) return warnUnsavedChanges();
    if (canSave && !formDirty && !choosingSubject) return handleSave();
    dialog.alert({
      title: editorTitle,
      message: t(choosingSubject
        ? 'schedule.lesson_editor.start_with_subject_hint' : 'schedule.lesson_editor.finish_field_before_saving', lang),
    });
  };
  const deleteClass = isEditing && onDelete ? () => {
    if (hasUnsavedChanges) return warnUnsavedChanges();
    onDelete();
  } : undefined;
  // A class started from an empty subject would only reset back to the subject list, so it offers no reset.
  const changes = hasUnsavedChanges ? { save: saveDraft, reset: lesson?.subjectId ? resetDraft : undefined } : null;
  const savedSubject = initialDraft.current?.[4]?.subjects?.find(subject => subject.id === selectedSubjectId) || {};
  const sharedFields = [
    { fields: ['name', 'fullName', 'color', 'typeColor', 'colorGradient', 'picture', 'pattern', 'icon', 'reminder'], label: 'common.subject' },
    { fields: ['type'], label: 'common.class_type' },
    { fields: ['room', 'building'], label: 'schedule.main_screen.location' },
    { fields: ['teachers', 'teacher'], label: 'schedule.main_screen.people' },
    { fields: ['links', 'link'], label: 'schedule.main_screen.materials' },
    { fields: ['attachments'], label: 'attachments.title' },
  ].filter(group => group.fields.some(field => hasScheduleDataChanged(currentSubject[field], savedSubject[field])))
    .map(group => t(group.label, lang));
  const changesSummary = [recurrenceSummary, sharedFields.length
    ? t('schedule.lesson_editor.shared_changes_summary', lang, { fields: sharedFields.join(', ') }) : null].filter(Boolean).join(' · ');
  const scrollBehindChanges = iosSheet && currentScreen === 'main';

  const renderHeader = () => {
    const closesEditor = splitEditor || currentScreen === 'main' || choosingFirstSubject;
    return (
      <View style={[styles.header, dialogLayout ? styles.dialogHeader : styles.sheetHeader, { borderBottomColor: themeColors.borderColor }]}>
        {!closesEditor && (
          <IconButton icon={CaretLeft} iconSize={22} variant={iosSheet ? 'glass' : 'plain'} themeColors={themeColors}
            onPress={handleBack} accessibilityLabel={t('common.back', lang)} />
        )}
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={[styles.headerTitle, { color: themeColors.textColor }]}>
            {splitEditor || choosingFirstSubject ? editorTitle : getHeaderTitle()}
          </Text>
          {closesEditor && (
            <Text numberOfLines={3} style={[styles.headerSubtitle, { color: themeColors.textColor2 }]}>
              {[currentSubject.name, placementLabel, recurrenceSummary].filter(Boolean).join(' · ')}
            </Text>
          )}
        </View>
        {closesEditor && (
          <CloseButton themeColors={themeColors} onPress={() => requestClose()} showEscHint={dialogLayout}
            size={iosSheet ? CONTROL_HEIGHT.md : undefined} />
        )}
      </View>
    );
  };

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
        const inputExtraHeight = (inputData?.onDelete ? 60 : 0) + (inputData?.onReset ? 60 : 0);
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
          : inputSheetSizing?.snapPoints ?? (['gradientEdit', 'subjectColor'].includes(currentScreen) ? ['100%'] : ['62%', '100%']);
        return <BottomSheet
        ref={sheetRef}
        visible={!isMinimized}
        onClose={closeEditor}
        onRequestClose={dialogLayout || hasUnsavedChanges ? () => requestClose() : undefined}
        onMinimize={dialogLayout || hasUnsavedChanges ? undefined : () => {
          triggerHaptic("minimize");
          setIsMinimized(true);
        }}
        snapPoints={editorSnapPoints}
        initialSnapIndex={inputSheetSizing?.initialSnapIndex}
        maxWidth={SURFACE.dialogWidth.md}
        wideDialog={splitEditor}
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.key !== 'Enter' || !event.ctrlKey
            || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing
            || !hasDraftChanges || !canSave || formDirty || choosingSubject) return;
          event.preventDefault();
          if (!event.repeat) handleSave();
        }}
        backgroundColor={themeColors.backgroundColor}
        handleColor={themeColors.borderColor || "#ccc"}
        header={renderHeader()}
        floatingHeader
        enableContentPanningGesture={false}
        accessibilityLabel={splitEditor ? editorTitle : getHeaderTitle()}
        closeAccessibilityLabel={t('common.close', lang)}
        testID="lesson-editor-sheet"
      >
          <View style={styles.editorBody}>
          {(splitEditor || currentScreen === "main") && (
            <View style={styles.editorPane}>
              <LessonEditorMainScreen
                scrollOffsetRef={mainScrollOffset}
                split={splitEditor && currentScreen === 'main'}
                onDelete={deleteClass}
                changesBarHeight={scrollBehindChanges ? changesBarHeight : 0}
                themeColors={themeColors}
                selectedSubjectId={selectedSubjectId}
                currentSubject={currentSubject}
                gradients={localData.gradients}
                setActivePicker={handleOpenPicker}
                onDirectEdit={handleDirectEdit}
                onEditSubjectColor={() => goToScreen("subjectColor")}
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
                onEditSlot={handleEditSlot}
                onSlotChange={handleSlotChange}
                slotConflict={slotConflict}
                onConflictResolution={handleConflictResolution}
                onTimeModeChange={handleTimeModeChange}
                multipleSlots={multipleSlots}
                onMultipleSlotsChange={handleMultipleSlotsChange}
                slotRun={slotRun}
                oneClass={oneClass}
                onOneClassChange={setOneClass}
                placementDate={placementDate}
                onDayChange={isEditing ? undefined : date => placeNewLesson(date, true)}
                recurrenceSelection={recurrenceSelection}
                recurrenceSummary={recurrenceSummary}
                onRecurrenceChange={setRecurrenceSelection}
                scheduleRepeat={normalizeScheduleRepeat(schedule?.repeat)}
                currentWeekNumber={currentWeekNumber}
                onClearSubject={() => { setSelectedSubjectId(null); setPickerType("subject"); goToScreen("picker"); }}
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
            )}

          {currentScreen !== "main" && (
          <Animated.View
            style={[styles.editorPane, { opacity: screenOpacity }, splitEditor && { borderLeftWidth: StyleSheet.hairlineWidth, borderColor: themeColors.borderColor }]}
          >
            {splitEditor && (
              <View style={[styles.header, styles.dialogHeader, { borderBottomColor: themeColors.borderColor }]}>
                {!choosingFirstSubject && (
                  <IconButton icon={CaretLeft} iconSize={22} themeColors={themeColors} onPress={handleBack} accessibilityLabel={t('common.back', lang)} />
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
                  onEditGradient={(grad) => {
                      setEditingGradient(grad);
                      goToScreen("gradientEdit");
                  }}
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
                onDelete={localData.gradients.some(g => g.id === editingGradient.id)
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
                groupedSubjects={iosSheet && pickerType === 'subject'}
              />
            )}

            {currentScreen === "input" && (
              <LessonEditorInputScreen
                  key={`${inputType}:${editingItemData}`}
                  title={getHeaderTitle()}
                  initialValue={inputData.val}
                  placeholder={inputData.ph}
                  inputPlaceholder={inputData.inputPlaceholder}
                  onSave={inputData.onSave}
                  requiredMessage={inputData.requiredMessage}
                  onDirtyChange={setFormDirty}
                  onReset={inputData.onReset}
                  onDelete={inputData.onDelete}
                  themeColors={themeColors}
                  saveLabel={t(inputType === "subject_rename" && !localData.subjects.some((subject) => subject.id === editingItemData) ? "schedule.lesson_editor.create_subject" : "common.done", lang)}
                  autoFocusDelayMs={choosingFirstSubject ? 280 : 0}
              />
            )}

            {currentScreen === "teacherEditor" && (
                <TeacherEditor
                  key={editingItemData}
                  teacherId={editingItemData}
                  onDirtyChange={setFormDirty}
                  localTeacherData={localData.teachers.find(t => t.id === editingItemData) || newRelatedItemFallback}
                  initialContactId={
                    initialEditTarget?.type === "teacher" && initialEditTarget.teacherId === editingItemData
                      ? initialEditTarget.contactId
                      : null
                  }
                  initialContact={
                    initialEditTarget?.type === "teacher" && initialEditTarget.teacherId === editingItemData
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
                  onDelete={localData.teachers.some(t => t.id === editingItemData)
                    ? () => handleDeleteEntity("teachers", editingItemData, localData.teachers.find(t => t.id === editingItemData)?.name)
                    : null}
                  onBack={() => {
                    triggerHaptic("navigateBack");
                    setAttachAfterEdit(false);
                    goToScreen(pickerType === "teacher" ? getRelatedEditReturnScreen("teacher") : "main");
                  }}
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
                  onBack={() => {
                    triggerHaptic("navigateBack");
                    setAttachAfterEdit(false);
                    goToScreen(pickerType === "link" ? getRelatedEditReturnScreen("link") : "main");
                  }}
                  saveLabel={localData.links.some(l => l.id === editingItemData) ? undefined : t("common.create", lang)}
                  onOpenColorPicker={openAdvancedColorPicker}
                  themeColors={themeColors}
                />
            )}
          </Animated.View>
          )}
          </View>
          <View pointerEvents="box-none" onLayout={iosSheet ? event => setChangesBarHeight(event.nativeEvent.layout.height) : undefined}>
            <UnsavedChangesBar changes={['input', 'teacherEditor', 'linkEditor', 'gradientEdit'].includes(currentScreen) ? null : changes} alertCount={changesAlerts} themeColors={themeColors}
              reduceMotion={reduceMotion} inline pinned scrollBehind={scrollBehindChanges} compact={isShort}
              summary={isEditing ? changesSummary : placementDay}
              saveLabel={isEditing ? undefined : t('schedule.lesson_editor.add_class', lang)}
              saveShortcut={Platform.OS === 'web' ? 'Ctrl+Enter' : undefined}
              bottomOffset={dialogLayout ? 0 : insets.bottom} />
          </View>
      </BottomSheet>;
      })()}

      {advancedPickerTarget && (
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
