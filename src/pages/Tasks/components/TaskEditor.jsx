import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import TextInput from '../../../components/ui/AppTextInput';
import {
  BookOpen,
  CalendarDots,
  CaretLeft,
  Check,
  CheckCircle,
  CircleIcon,
  Clock,
  Link as LinkIcon,
  NotePencil,
  Trash,
  X,
  XCircle,
} from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import tinycolor from "tinycolor2";

import CalendarSheet from "../../../components/CalendarSheet/CalendarSheet";
import MinimizedEditorBar from "../../../components/ui/MinimizedEditorBar";
import AppButton from "../../../components/ui/AppButton";
import AttachmentManager from "../../../components/attachments/AttachmentManager";
import BottomSheet, { SheetFlatList, SheetScrollView } from "../../../components/ui/BottomSheet";
import { ClassPictureBackground } from "../../../components/ClassPicture";
import { getClassPicture } from "../../../config/classPictures";
import GradientBackground from "../../../components/ui/GradientBackground";
import IconButton from "../../../components/ui/IconButton";
import SidePanel from "../../../components/ui/SidePanel";
import SettingsActionRow from "../../../components/ui/SettingsKit/SettingsActionRow";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { useAppDialog } from "../../../context/AppDialogContext";
import { useBottomSheetPresentation } from "../../../context/BottomSheetPresentationContext";
import { useAccountAccess } from "../../Settings/AccountAccessContext";
import { savedTaskDetails, taskDetails } from "../../../utils/taskDetails";
import { getIconComponent } from "../../../config/subjectIcons";
import themes from "../../../config/themes";
import { generateId } from "../../../utils/idGenerator";
import { t } from "../../../utils/i18n";
import { getScheduleDisplayName } from "../../../utils/scheduleDisplay";
import { resolveScheduleColor } from "../../../utils/scheduleColors";
import { getGradientColor } from "../../../utils/gradientColors";
import { addScheduleRecordToMap } from "../../../utils/scheduleRecordMerge";
import { normalizeScheduleRepeat } from "../../../utils/scheduleTime";
import { createTaskDraftResolver } from "../../../utils/taskDraftLinking";
import { triggerHaptic } from "../../../utils/haptics";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import {
  deleteLocalAttachmentCaches,
  normalizeAttachmentDraftList,
  normalizeAttachmentLibrary,
  resolveAttachmentList,
} from "../../../services/attachmentService";
import {
  areLessonRefsSame,
  buildScheduleGroupedLessonCatalogue,
  buildScheduleLessonGroups,
  createLessonRefFromOccurrence,
  createTaskDraftFromOccurrence,
  findAutoLessonGroupOccurrence,
  findNextLessonGroupOccurrence,
  formatLessonRefLabel as formatTaskLessonRefLabel,
  formatOccurrenceDayLabel,
  getLocalISODate,
  createTaskDateRef as buildDateOnlyLessonRef,
  listLessonGroupOccurrences,
  normalizeLessonRef,
  resolveLessonLinkIds,
  uniqueIds,
} from "../../../utils/taskLessonLinking";
import LinkEditor from "../../Schedule/components/LessonEditor/forms/LinkForm";
import LessonEditorPickerScreen from "../../Schedule/components/LessonEditor/screens/PickerScreen";

const deepCloneArray = (value) => JSON.parse(JSON.stringify(Array.isArray(value) ? value : []));

const sanitizeIdArray = (value) => (
  Array.isArray(value)
    ? [...new Set(value.filter(Boolean))]
    : []
);

const getScheduleName = (schedule, lang) => getScheduleDisplayName(schedule, lang);

const getGroupTitle = (lessonGroup, lang) => (
  lessonGroup?.label
  || lessonGroup?.fullName
  || t("tasks.no_subject", lang)
);

const getGroupSubtitle = (lessonGroup) => (
  [lessonGroup?.fullName, lessonGroup?.lessonType].filter(Boolean).join(" · ")
);

const formatOccurrenceCount = (count, lang) => (
  t("tasks.editor.occurrences_count", lang, { count: count || 0 })
);

const colorWithAlpha = (color, alpha, fallback) => {
  const parsed = tinycolor(color);
  return parsed.isValid()
    ? parsed.setAlpha(alpha).toRgbString()
    : fallback;
};

const getSubjectPalette = (subject, schedule, themeColors) => {
  const fallbackColor = themeColors.accentColor;
  const gradients = Array.isArray(schedule?.gradients) ? schedule.gradients : [];
  const gradient = subject?.typeColor === "gradient" && subject?.colorGradient
    ? gradients.find((item) => item?.id === subject.colorGradient) || null
    : null;
  const gradientColor = getGradientColor(gradient);
  const rawSubjectColor = themes.accentColors[subject?.color] || subject?.color;
  const parsedSubjectColor = tinycolor(rawSubjectColor);
  const subjectColor = parsedSubjectColor.isValid() ? parsedSubjectColor.toHexString() : fallbackColor;
  const accentColor = gradientColor || subjectColor || fallbackColor;

  return {
    accentColor,
    gradient,
    panelBackground: colorWithAlpha(accentColor, 0.12, themeColors.backgroundColor2),
    panelBorder: colorWithAlpha(accentColor, 0.38, themeColors.borderColor),
    iconBackground: colorWithAlpha(accentColor, 0.18, themeColors.backgroundColor3),
  };
};

const buildTaskEditorSessionKey = (task, sourceScheduleId) => {
  if (task?.id) {
    return JSON.stringify({
      type: "task",
      scheduleId: sourceScheduleId || null,
      taskId: task.id,
    });
  }

  const lessonRef = normalizeLessonRef(task?.lessonRef, sourceScheduleId);
  return JSON.stringify({
    type: "draft",
    scheduleId: sourceScheduleId || null,
    subjectId: task?.subjectId || null,
    text: task?.text || "",
    links: sanitizeIdArray(task?.links),
    attachments: normalizeAttachmentDraftList(task?.attachments).map((attachment) => [
      attachment.id,
      attachment.fileId,
      attachment.name,
      attachment.size,
      attachment.storagePath,
      attachment.cacheKey,
      attachment.cloudRevision,
    ].join(":")),
    lessonRef: lessonRef
      ? {
        scheduleId: lessonRef.scheduleId || null,
        subjectId: lessonRef.subjectId || null,
        date: lessonRef.date || null,
        weekKey: lessonRef.weekKey || null,
        lessonIndex: lessonRef.lessonIndex ?? null,
        start: lessonRef.start || null,
        end: lessonRef.end || null,
      }
      : null,
  });
};

const getInitialTaskEditorScreen = () => "main";

const getLessonRefDate = (lessonRef) => {
  if (!lessonRef?.date) return null;

  const date = new Date(`${String(lessonRef.date).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

const getInitialTaskSubjectId = (task, fallbackScheduleId) => (
  task?.subjectId || normalizeLessonRef(task?.lessonRef, fallbackScheduleId)?.subjectId || null
);

const getInitialTaskLessonRef = (task, fallbackScheduleId, fallbackSubjectId = null) => (
  normalizeLessonRef(task?.lessonRef, fallbackScheduleId)
  || buildDateOnlyLessonRef(fallbackScheduleId, new Date(), task?.subjectId || fallbackSubjectId)
);

const groupOccurrencesByDay = (schedule, occurrences, lang) => {
  const groups = [];
  const groupByKey = new Map();

  occurrences.forEach((occurrence) => {
    const key = getLocalISODate(occurrence.date);
    if (!groupByKey.has(key)) {
      const dayLabel = formatOccurrenceDayLabel(occurrence.date, lang);
      const weekLabel = formatOccurrenceWeekLabel(schedule, occurrence, lang);
      const group = {
        key,
        label: [dayLabel, weekLabel].filter(Boolean).join(" · "),
        items: [],
      };
      groupByKey.set(key, group);
      groups.push(group);
    }
    groupByKey.get(key).items.push(occurrence);
  });

  return groups;
};

const getOccurrenceEndTime = (occurrence) => (
  occurrence?.endAt?.getTime?.()
  || occurrence?.startAt?.getTime?.()
  || 0
);

const formatOccurrenceWeekLabel = (schedule, occurrence, lang) => {
  const repeatWeeks = normalizeScheduleRepeat(schedule?.repeat);
  if (repeatWeeks <= 1) return "";

  const weekNumber = occurrence?.weekNumber
    || Number(String(occurrence?.weekKey || "").replace("week", ""));
  if (!Number.isFinite(weekNumber) || weekNumber <= 0) return "";

  return t("common.week", lang, { week: String(weekNumber) });
};

function LessonCatalogueScreen({
  schedules,
  selectedScheduleIds,
  selectedLessonRef,
  onOpenLessonGroup,
  onDetachLessonOccurrence,
  themeColors,
  lang,
}) {
  const [query, setQuery] = useState("");
  const canDetachLessonOccurrence = selectedLessonRef?.lessonIndex !== undefined
    && selectedLessonRef?.lessonIndex !== null;
  const catalogue = useMemo(() => (
    buildScheduleGroupedLessonCatalogue(schedules, { selectedScheduleIds })
  ), [schedules, selectedScheduleIds]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredSections = useMemo(() => (
    catalogue
      .map((section) => ({
        ...section,
        schedules: section.schedules
          .map((record) => {
            const scheduleName = getScheduleName(record.schedule, lang);
            const scheduleMatches = normalizedQuery
              ? scheduleName.toLowerCase().includes(normalizedQuery)
              : false;
            const lessonGroups = record.lessonGroups.filter((lessonGroup) => {
              if (!normalizedQuery) return true;
              if (scheduleMatches) return true;

              const searchable = [
                lessonGroup.label,
                lessonGroup.fullName,
                lessonGroup.lessonType,
                lessonGroup.subject?.name,
                lessonGroup.subject?.fullName,
              ].filter(Boolean).join(" ").toLowerCase();

              return searchable.includes(normalizedQuery);
            });

            return lessonGroups.length > 0 ? { ...record, lessonGroups } : null;
          })
          .filter(Boolean),
      }))
      .filter((section) => section.schedules.length > 0)
  ), [catalogue, lang, normalizedQuery]);

  const renderLessonGroup = (record, lessonGroup) => {
    const selected = String(selectedLessonRef?.scheduleId || "") === String(record.scheduleId || "")
      && String(selectedLessonRef?.subjectId || "") === String(lessonGroup.subjectId || "");
    const subtitle = getGroupSubtitle(lessonGroup);
    const lessonPalette = getSubjectPalette(lessonGroup.subject, record.schedule, themeColors);
    const LessonIcon = getIconComponent(lessonGroup.subject?.icon) || BookOpen;

    return (
      <TouchableOpacity
        key={lessonGroup.key}
        activeOpacity={0.76}
        accessibilityRole="button"
        accessibilityLabel={[getGroupTitle(lessonGroup, lang), subtitle, formatOccurrenceCount(lessonGroup.occurrenceCount, lang)].filter(Boolean).join(" · ")}
        accessibilityState={{ selected }} aria-selected={selected}
        onPress={() => {
          triggerHaptic(selected ? "selection" : "open");
          onOpenLessonGroup(record, lessonGroup);
        }}
        style={[
          styles.lessonGroupRow,
          {
            backgroundColor: selected ? lessonPalette.panelBackground : themeColors.backgroundColor2,
            borderColor: selected ? lessonPalette.accentColor : themeColors.borderColor,
          },
        ]}
      >
        <View style={[styles.lessonGroupIcon, { backgroundColor: lessonPalette.iconBackground }]}>
          <LessonIcon size={18} color={lessonPalette.accentColor} weight="bold" />
        </View>
        <View style={styles.lessonGroupBody}>
          <Text style={[styles.lessonGroupTitle, { color: themeColors.textColor }]} numberOfLines={1}>
            {getGroupTitle(lessonGroup, lang)}
          </Text>
          <Text style={[styles.lessonGroupSubtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
            {[subtitle, formatOccurrenceCount(lessonGroup.occurrenceCount, lang)].filter(Boolean).join(" · ")}
          </Text>
        </View>
        {selected && <CheckCircle size={21} color={lessonPalette.accentColor} weight="fill" />}
      </TouchableOpacity>
    );
  };

  return (
    <SheetScrollView
      underHeader
      contentContainerStyle={styles.lessonPickerContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {canDetachLessonOccurrence && (
        <TouchableOpacity
          activeOpacity={0.76}
          accessibilityRole="button"
          accessibilityLabel={t("tasks.editor.detach_lesson_occurrence", lang)}
          onPress={() => {
            triggerHaptic("warning");
            onDetachLessonOccurrence();
          }}
          style={[
            styles.lessonActionRow,
            {
              backgroundColor: themeColors.accentColor + "14",
              borderColor: themeColors.accentColor + "30",
            },
          ]}
        >
          <XCircle size={20} color={themeColors.accentTextColor} weight="bold" />
          <View style={styles.lessonActionText}>
            <Text style={[styles.lessonActionTitle, { color: themeColors.textColor }]}>
              {t("tasks.editor.detach_lesson_occurrence", lang)}
            </Text>
            <Text style={[styles.lessonActionSubtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
              {t("tasks.editor.detach_lesson_occurrence_hint", lang)}
            </Text>
          </View>
        </TouchableOpacity>
      )}

      <View dataSet={{ planitField: "true" }} style={[styles.lessonSearchBox, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}>
        <TextInput
          value={query}
          accessibilityLabel={t("tasks.editor.lesson_search_placeholder", lang)}
          onChangeText={setQuery}
          placeholder={t("tasks.editor.lesson_search_placeholder", lang)}
          placeholderTextColor={themeColors.textColor2 + "80"}
          style={[styles.lessonSearchInput, { color: themeColors.textColor }]}
          returnKeyType="search"
        />
      </View>

      {filteredSections.length === 0 ? (
        <View style={styles.lessonPickerEmpty} accessibilityRole="text">
          <Text style={[styles.lessonPickerEmptyTitle, { color: themeColors.textColor }]}>
            {t("tasks.editor.no_lessons_found", lang)}
          </Text>
          <Text style={[styles.lessonPickerEmptyText, { color: themeColors.textColor2 }]}>
            {t("tasks.editor.no_lessons_found_desc", lang)}
          </Text>
        </View>
      ) : (
        filteredSections.map((section) => (
          <View key={section.key} style={styles.catalogueSection}>
            <Text style={[styles.catalogueSectionTitle, { color: themeColors.textColor2 }]}>
              {section.selected
                ? t("tasks.editor.selected_schedules", lang)
                : t("tasks.editor.other_schedules", lang)}
            </Text>

            {section.schedules.map((record) => {
              const scheduleColor = resolveScheduleColor(record.schedule, themeColors.accentColor);
              return (
                <View key={record.scheduleId} style={styles.catalogueSchedule}>
                  <View style={styles.catalogueScheduleHeader}>
                    <View style={[styles.scheduleDot, { backgroundColor: scheduleColor }]} />
                    <Text style={[styles.catalogueScheduleTitle, { color: themeColors.textColor }]} numberOfLines={1}>
                      {getScheduleName(record.schedule, lang)}
                    </Text>
                  </View>
                  {record.lessonGroups.map((lessonGroup) => renderLessonGroup(record, lessonGroup))}
                </View>
              );
            })}
          </View>
        ))
      )}
    </SheetScrollView>
  );
}

function LessonOccurrenceScreen({
  schedule,
  lessonGroup,
  selectedLessonRef,
  dateFilter,
  onSelectOccurrence,
  onChooseDate,
  showQuickActions = true,
  themeColors,
  lang,
}) {
  const clock = useTimeFormat();
  const { groups, nextOccurrence } = useMemo(() => {
    const now = new Date();
    const nowTime = now.getTime();
    const occurrences = listLessonGroupOccurrences(schedule, lessonGroup, dateFilter
      ? { date: dateFilter, maxOccurrences: 80 }
      : {
        from: now,
        horizonDays: 90,
        pastDays: 21,
        includePast: true,
        maxOccurrences: 260,
      });
    const next = showQuickActions
      ? (!dateFilter
        ? (occurrences.find((occurrence) => occurrence.startAt.getTime() > nowTime)
          || (occurrences.length >= 260 ? findNextLessonGroupOccurrence(schedule, lessonGroup, now) : null))
        : findNextLessonGroupOccurrence(schedule, lessonGroup, now))
      : null;
    const groupSection = (items, title) => {
      const days = groupOccurrencesByDay(schedule, items, lang);
      return days.map((day, index) => ({
        ...day,
        key: `${title}:${day.key}`,
        title: index === 0 ? title : null,
        last: index === days.length - 1,
      }));
    };
    if (dateFilter) {
      return { groups: groupSection(occurrences, "tasks.editor.selected_date_occurrences"), nextOccurrence: next };
    }
    const upcoming = [];
    const past = [];
    for (const occurrence of occurrences) {
      (getOccurrenceEndTime(occurrence) >= nowTime ? upcoming : past).push(occurrence);
    }
    past.sort((left, right) => right.startAt.getTime() - left.startAt.getTime());
    return {
      groups: [
        ...groupSection(upcoming, "tasks.editor.upcoming_occurrences"),
        ...groupSection(past, "tasks.editor.past_occurrences"),
      ],
      nextOccurrence: next,
    };
  }, [dateFilter, lang, lessonGroup, schedule, showQuickActions]);
  const lessonGroupPalette = useMemo(
    () => getSubjectPalette(lessonGroup?.subject, schedule, themeColors),
    [lessonGroup?.subject, schedule, themeColors],
  );

  const renderOccurrence = (occurrence) => {
    const ref = createLessonRefFromOccurrence(schedule, occurrence);
    if (!ref) return null;

    const selected = areLessonRefsSame(selectedLessonRef, ref);
    const timeLabel = clock.range(occurrence.timeInfo?.start, occurrence.timeInfo?.end);
    const lessonNumber = Number.isInteger(occurrence.lessonIndex) ? occurrence.lessonIndex + 1 : null;
    const roomLabel = [
      occurrence.lessonData?.building || occurrence.subject?.building,
      occurrence.lessonData?.room || occurrence.subject?.room,
    ].filter(Boolean).join(", ");
    const subtitle = [
      occurrence.lessonData?.type || occurrence.subject?.type,
      roomLabel,
    ].filter(Boolean).join(" · ");
    const occurrencePalette = occurrence.subject && occurrence.subject !== lessonGroup?.subject
      ? getSubjectPalette(occurrence.subject, schedule, themeColors)
      : lessonGroupPalette;

    return (
      <TouchableOpacity
        key={`${ref.date}:${ref.weekKey}:${ref.lessonIndex}`}
        activeOpacity={0.76}
        accessibilityRole="button"
        accessibilityLabel={[timeLabel || "--:--", subtitle].filter(Boolean).join(" · ")}
        accessibilityState={{ selected }} aria-selected={selected}
        onPress={() => {
          triggerHaptic(selected ? "selection" : "success");
          onSelectOccurrence(schedule, occurrence);
        }}
        style={[
          styles.lessonOptionCard,
          {
            backgroundColor: selected ? occurrencePalette.panelBackground : themeColors.backgroundColor2,
            borderColor: selected ? occurrencePalette.accentColor : themeColors.borderColor,
          },
        ]}
      >
        <View style={[styles.lessonOptionNumber, { backgroundColor: occurrencePalette.iconBackground }]}>
          <Text style={[styles.lessonOptionNumberText, { color: occurrencePalette.accentColor }]}>
            {lessonNumber || "-"}
          </Text>
          <Text style={[styles.lessonOptionNumberLabel, { color: occurrencePalette.accentColor }]} numberOfLines={1}>
            {t("tasks.editor.lesson_number_short", lang)}
          </Text>
        </View>
        <View style={styles.lessonOptionBody}>
          <View style={styles.lessonOptionTimeRow}>
            <Clock size={17} color={occurrencePalette.accentColor} weight="bold" />
            <Text style={[styles.lessonOptionTimeTitle, { color: themeColors.textColor }]} numberOfLines={1}>
              {timeLabel || "--:--"}
            </Text>
          </View>
          {!!subtitle && (
            <Text style={[styles.lessonOptionMeta, { color: themeColors.textColor2 }]} numberOfLines={1}>
              {subtitle}
            </Text>
          )}
        </View>
        {selected && <CheckCircle size={22} color={occurrencePalette.accentColor} weight="fill" />}
      </TouchableOpacity>
    );
  };

  const renderDay = ({ item: group }) => (
    <View style={group.last && styles.lessonPickerSection}>
      {group.title && (
        <Text style={[styles.lessonPickerSectionTitle, { color: themeColors.textColor2 }]}>
          {t(group.title, lang)}
        </Text>
      )}
      <View style={styles.dayGroup}>
        <Text style={[styles.dayGroupTitle, { color: themeColors.textColor }]} numberOfLines={1}>
          {group.label}
        </Text>
        {group.items.map(renderOccurrence)}
      </View>
    </View>
  );

  const nextLabel = nextOccurrence
    ? [
      formatOccurrenceDayLabel(nextOccurrence.date, lang),
      formatOccurrenceWeekLabel(schedule, nextOccurrence, lang),
      clock.range(nextOccurrence.timeInfo?.start, nextOccurrence.timeInfo?.end),
    ]
      .filter(Boolean)
      .join(" · ")
    : t("tasks.editor.no_upcoming_occurrence", lang);

  const quickActions = showQuickActions ? (
        <View style={styles.lessonActionsStack}>
          <TouchableOpacity
            activeOpacity={0.76}
            disabled={!nextOccurrence}
            accessibilityRole="button"
            accessibilityLabel={t("tasks.editor.bind_next_same_lesson", lang)}
            accessibilityState={{ disabled: !nextOccurrence }} aria-disabled={!nextOccurrence}
            onPress={() => {
              if (!nextOccurrence) return;
              triggerHaptic("success");
              onSelectOccurrence(schedule, nextOccurrence);
            }}
            style={[
              styles.lessonActionRow,
              {
                backgroundColor: lessonGroupPalette.panelBackground,
                borderColor: lessonGroupPalette.panelBorder,
                opacity: nextOccurrence ? 1 : 0.5,
              },
            ]}
          >
            <CalendarDots size={20} color={lessonGroupPalette.accentColor} weight="bold" />
            <View style={styles.lessonActionText}>
              <Text style={[styles.lessonActionTitle, { color: themeColors.textColor }]}>
                {t("tasks.editor.bind_next_same_lesson", lang)}
              </Text>
              <Text style={[styles.lessonActionSubtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
                {nextLabel}
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.76}
            accessibilityRole="button"
            accessibilityLabel={dateFilter ? t("tasks.editor.choose_another_date", lang) : t("tasks.editor.choose_date", lang)}
            onPress={() => {
              onChooseDate();
            }}
            style={[
              styles.lessonActionRow,
              {
                backgroundColor: themeColors.backgroundColor2,
                borderColor: themeColors.borderColor,
              },
            ]}
          >
            <CalendarDots size={20} color={lessonGroupPalette.accentColor} weight="bold" />
            <View style={styles.lessonActionText}>
              <Text style={[styles.lessonActionTitle, { color: themeColors.textColor }]}>
                {dateFilter
                  ? t("tasks.editor.choose_another_date", lang)
                  : t("tasks.editor.choose_date", lang)}
              </Text>
              {!!dateFilter && (
                <Text style={[styles.lessonActionSubtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
                  {formatOccurrenceDayLabel(dateFilter, lang)}
                </Text>
              )}
            </View>
          </TouchableOpacity>
        </View>
  ) : null;
  return (
    <SheetFlatList
      style={styles.occurrenceList}
      contentContainerStyle={styles.lessonPickerContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      data={groups}
      renderItem={renderDay}
      ListHeaderComponent={quickActions}
      ListEmptyComponent={(
        <View style={styles.lessonPickerEmpty}>
          <Text style={[styles.lessonPickerEmptyTitle, { color: themeColors.textColor }]}>
            {t(dateFilter ? "tasks.editor.no_occurrences_on_date" : "tasks.editor.no_lessons_found", lang)}
          </Text>
          <Text style={[styles.lessonPickerEmptyText, { color: themeColors.textColor2 }]}>
            {t(dateFilter ? "tasks.editor.no_occurrences_on_date_desc" : "tasks.editor.no_lessons_found_desc", lang)}
          </Text>
        </View>
      )}
    />
  );
}

export default function TaskEditor({
  task,
  sourceSchedule,
  selectedScheduleIds = [],
  onSave,
  onDelete,
  onClose,
  onLeaveGuardChange,
  presentation = "sheet",
  allowMinimize = true,
  minimizedBottomInset = 0,
  minimizedInTabBar = false,
  panelMode = "docked",
  windowClass,
  visible = true,
  appear = false,
  onExited,
  canFocus = true,
}) {
  const { global, schedule, schedules, lang, user, premiumAppearance } = useScheduleData();
  const { isPremium } = useAccountAccess();
  const TaskDetailsEditor = isPremium ? require("./TaskDetailsEditor").default : null;
  const clock = useTimeFormat();
  const { setGlobalDraft } = useScheduleActions();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const sheetRef = useRef(null);
  const textRef = useRef(null);
  const panel = presentation === "panel";
  const { usesDialogs } = useBottomSheetPresentation();

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = useMemo(() => themes.getColors(mode, accent), [mode, accent]);
  const reduceMotion = useReducedMotionPreference();

  const allSchedules = useMemo(() => {
    const map = new Map();
    const addScheduleToMap = (item) => addScheduleRecordToMap(map, item, global);

    (Array.isArray(schedules) ? schedules : []).forEach(addScheduleToMap);
    addScheduleToMap(schedule);
    addScheduleToMap(sourceSchedule);

    return Array.from(map.values());
  }, [global, schedule, schedules, sourceSchedule]);

  const scheduleById = useMemo(() => {
    const map = new Map();
    allSchedules.forEach((item) => {
      if (item?.id) map.set(item.id, item);
    });
    return map;
  }, [allSchedules]);

  const getInitialTargetScheduleId = () => {
    const taskLessonRef = normalizeLessonRef(task?.lessonRef, sourceSchedule?.id);
    return taskLessonRef?.scheduleId
      || sourceSchedule?.id
      || schedule?.id
      || allSchedules[0]?.id
      || null;
  };

  const [targetScheduleId, setTargetScheduleId] = useState(getInitialTargetScheduleId);
  const targetSchedule = scheduleById.get(targetScheduleId)
    || sourceSchedule
    || schedule
    || allSchedules[0]
    || null;

  const subjects = useMemo(() => (
    Array.isArray(targetSchedule?.subjects) ? targetSchedule.subjects : []
  ), [targetSchedule]);

  const initialSubjectId = getInitialTaskSubjectId(task, targetSchedule?.id);
  const [currentScreen, setCurrentScreen] = useState(() => getInitialTaskEditorScreen(task));
  const [selectedSubjectId, setSelectedSubjectId] = useState(() => initialSubjectId);
  const [text, setText] = useState(task?.text || "");
  const [details, setDetails] = useState(() => taskDetails(task));
  const [selectedLinks, setSelectedLinks] = useState(() => sanitizeIdArray(task?.links));
  const [attachments, setAttachments] = useState(() => normalizeAttachmentDraftList(task?.attachments));
  const fileLibrary = useMemo(
    () => normalizeAttachmentLibrary(global?.fileLibrary),
    [global?.fileLibrary]
  );
  const [selectedLessonRef, setSelectedLessonRef] = useState(() => (
    getInitialTaskLessonRef(task, targetSchedule?.id, initialSubjectId)
      || buildDateOnlyLessonRef(targetSchedule?.id, new Date(), initialSubjectId)
  ));
  const [wasAutoLinked, setWasAutoLinked] = useState(() => {
    if (task?.id) return false;
    const initialRef = normalizeLessonRef(task?.lessonRef, targetSchedule?.id);
    return initialRef?.lessonIndex !== undefined && initialRef?.lessonIndex !== null;
  });
  const [localLinks, setLocalLinks] = useState(() => deepCloneArray(targetSchedule?.links));
  const [editingLinkId, setEditingLinkId] = useState(null);
  const [selectedLessonGroup, setSelectedLessonGroup] = useState(null);
  const [lessonPickerMode, setLessonPickerMode] = useState("manual");
  const [lessonOccurrenceBackScreen, setLessonOccurrenceBackScreen] = useState("lessonPicker");
  const [lessonOccurrenceQuickActionsVisible, setLessonOccurrenceQuickActionsVisible] = useState(true);
  const [lessonDateFilter, setLessonDateFilter] = useState(null);
  const [lessonCalendarVisible, setLessonCalendarVisible] = useState(false);
  const [lessonCalendarPurpose, setLessonCalendarPurpose] = useState(null);
  const [removedStoredAttachments, setRemovedStoredAttachments] = useState([]);
  const [attachmentUploadState, setAttachmentUploadState] = useState({ uploading: false });
  const draftSnapshot = JSON.stringify([targetScheduleId, selectedSubjectId, text, selectedLinks, attachments, selectedLessonRef, localLinks, details]);
  const initialDraft = useRef(draftSnapshot);
  const leaveConfirmed = useRef(false);
  const leaveGuard = useRef(null);
  const hasUnsavedChanges = draftSnapshot !== initialDraft.current || (!task?.id && !!text.trim());
  usePreventRemove((hasUnsavedChanges || attachmentUploadState.uploading) && !leaveConfirmed.current, async ({ data }) => {
    if (await leaveGuard.current?.()) navigation.dispatch(data.action);
  });
  useEffect(() => {
    onLeaveGuardChange?.(() => leaveGuard.current?.());
    return () => onLeaveGuardChange?.(null);
  }, [onLeaveGuardChange]);
  useEffect(() => {
    if (Platform.OS !== 'web' || !hasUnsavedChanges || typeof window === 'undefined') return undefined;
    const beforeUnload = event => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [hasUnsavedChanges]);
  const [isMinimized, setIsMinimized] = useState(false);
  const minimizedBarRef = useRef(null);
  const editorSessionKey = useMemo(
    () => buildTaskEditorSessionKey(task, sourceSchedule?.id),
    [sourceSchedule?.id, task?.id, task?.lessonRef, task?.links, task?.attachments, task?.subjectId, task?.text]
  );
  const previousEditorSessionKeyRef = useRef(editorSessionKey);
  useEffect(() => {
    if (!panel) return;
    setIsMinimized(false);
    if (!task?.id && currentScreen === "main" && !lessonCalendarVisible) textRef.current?.focus();
  }, [currentScreen, editorSessionKey, lessonCalendarVisible, panel, task?.id]);

  const handleExpand = (withHaptic = true) => {
    if (withHaptic) triggerHaptic("expand");
    minimizedBarRef.current?.dismiss(() => setIsMinimized(false));
  };

  const closeEditor = () => {
    onClose?.();
  };

  const handleCloseMinimized = async () => {
    const bar = minimizedBarRef.current;
    if (!(await leaveGuard.current?.()) || !bar || bar !== minimizedBarRef.current) return;
    triggerHaptic("sheetClose");
    bar.dismiss(closeEditor);
  };

  useEffect(() => {
    if (previousEditorSessionKeyRef.current === editorSessionKey) return;
    previousEditorSessionKeyRef.current = editorSessionKey;

    const normalizedTaskLessonRef = normalizeLessonRef(task?.lessonRef, sourceSchedule?.id);
    const nextScheduleId = normalizedTaskLessonRef?.scheduleId
      || sourceSchedule?.id
      || schedule?.id
      || allSchedules[0]?.id
      || null;
    const nextSchedule = scheduleById.get(nextScheduleId) || sourceSchedule || schedule || allSchedules[0] || null;
    const nextSubjectId = task?.subjectId || normalizedTaskLessonRef?.subjectId || null;
    const nextLessonRef = normalizedTaskLessonRef
      || buildDateOnlyLessonRef(nextSchedule?.id, new Date(), nextSubjectId);
    initialDraft.current = JSON.stringify([nextSchedule?.id || null, nextSubjectId, task?.text || '',
      sanitizeIdArray(task?.links), normalizeAttachmentDraftList(task?.attachments), nextLessonRef, deepCloneArray(nextSchedule?.links), taskDetails(task)]);
    leaveConfirmed.current = false;

    setCurrentScreen(getInitialTaskEditorScreen(task));
    setTargetScheduleId(nextSchedule?.id || null);
    setSelectedSubjectId(nextSubjectId);
    setText(task?.text || "");
    setDetails(taskDetails(task));
    setSelectedLinks(sanitizeIdArray(task?.links));
    setAttachments(normalizeAttachmentDraftList(task?.attachments));
    setSelectedLessonRef(nextLessonRef);
    setWasAutoLinked(
      !task?.id
      && normalizedTaskLessonRef?.lessonIndex !== undefined
      && normalizedTaskLessonRef?.lessonIndex !== null,
    );
    setLocalLinks(deepCloneArray(nextSchedule?.links));
    setEditingLinkId(null);
    setSelectedLessonGroup(null);
    setLessonPickerMode("manual");
    setLessonOccurrenceBackScreen("lessonPicker");
    setLessonOccurrenceQuickActionsVisible(true);
    setLessonDateFilter(null);
    setLessonCalendarVisible(false);
    setLessonCalendarPurpose(null);
    setRemovedStoredAttachments([]);
    setAttachmentUploadState({ uploading: false });

    if (isMinimized) {
      handleExpand(false);
    }
  }, [allSchedules, editorSessionKey, isMinimized, schedule, scheduleById, sourceSchedule, task]);

  useEffect(() => {
    if (!targetSchedule?.id || selectedLessonRef) return;
    setSelectedLessonRef(buildDateOnlyLessonRef(targetSchedule.id, new Date(), selectedSubjectId));
  }, [selectedLessonRef, selectedSubjectId, targetSchedule?.id]);

  const selectedSubject = useMemo(
    () => subjects.find((subject) => subject.id === selectedSubjectId) || null,
    [selectedSubjectId, subjects],
  );
  const activeLessonRef = useMemo(() => {
    if (!targetSchedule?.id) return null;
    return normalizeLessonRef(selectedLessonRef, targetSchedule.id)
      || buildDateOnlyLessonRef(targetSchedule.id, new Date(), selectedSubjectId);
  }, [selectedLessonRef, selectedSubjectId, targetSchedule?.id]);
  const hasMultipleSchedules = allSchedules.length > 1;
  const linkedLessonInfo = useMemo(() => {
    const ref = activeLessonRef;
    if (!ref || !targetSchedule) return null;

    const refSchedule = scheduleById.get(ref.scheduleId) || targetSchedule;
    const refSubjects = Array.isArray(refSchedule?.subjects) ? refSchedule.subjects : [];
    const refSubject = ref.subjectId
      ? refSubjects.find((subject) => String(subject.id) === String(ref.subjectId))
      : null;
    const subjectLabel = refSubject?.name
      || refSubject?.fullName
      || selectedSubject?.name
      || selectedSubject?.fullName
      || t("tasks.editor.no_subject", lang);
    const scheduleLabel = hasMultipleSchedules ? getScheduleName(refSchedule, lang) : "";
    const lessonLabel = formatTaskLessonRefLabel(ref, lang, clock);

    return {
      ref,
      schedule: refSchedule,
      scheduleId: ref.scheduleId || refSchedule?.id || targetSchedule.id,
      subject: refSubject || selectedSubject || null,
      subjectId: ref.subjectId || refSubject?.id || selectedSubject?.id || null,
      subjectLabel,
      scheduleLabel,
      lessonLabel,
      fullLabel: [scheduleLabel, subjectLabel, lessonLabel].filter(Boolean).join(" · "),
    };
  }, [activeLessonRef, clock, hasMultipleSchedules, lang, scheduleById, selectedSubject, targetSchedule]);
  const linkedLessonGroupTarget = useMemo(() => {
    if (!linkedLessonInfo?.scheduleId || !linkedLessonInfo?.subjectId) return null;

    const refSchedule = scheduleById.get(linkedLessonInfo.scheduleId)
      || linkedLessonInfo.schedule
      || targetSchedule;
    const lessonGroup = buildScheduleLessonGroups(refSchedule, linkedLessonInfo.subjectId)[0] || null;

    return lessonGroup && refSchedule?.id
      ? { scheduleId: refSchedule.id, lessonGroup }
      : null;
  }, [linkedLessonInfo?.schedule, linkedLessonInfo?.scheduleId, linkedLessonInfo?.subjectId, scheduleById, targetSchedule]);
  const suggestedLesson = useMemo(() => {
    if (!task?.id || task.completed || task.subjectId || !task.lessonRef?.date || task.text !== text
      || !targetSchedule?.id || targetSchedule.id !== activeLessonRef?.scheduleId
      || activeLessonRef.date !== task.lessonRef.date || linkedLessonInfo?.subjectId
      || activeLessonRef.lessonIndex != null || activeLessonRef.seriesId) return null;

    const resolve = createTaskDraftResolver(targetSchedule, new Date());
    const dated = resolve({ text, date: activeLessonRef.date });
    if (!dated.group) return null;
    if (dated.fields.lessonRef.lessonIndex != null) return dated;
    const next = resolve({ text });
    return next.fields.lessonRef.lessonIndex != null ? next : null;
  }, [activeLessonRef, linkedLessonInfo?.subjectId, targetSchedule, task, text]);
  const linkedPicture = getClassPicture(linkedLessonInfo?.subject?.picture, premiumAppearance);
  const linkedLessonPalette = useMemo(() => {
    if (linkedPicture) return {
      accentColor: "#ffffff",
      gradient: null,
      panelBackground: linkedPicture.colors[0],
      panelBorder: "rgba(255,255,255,0.24)",
      iconBackground: "rgba(0,0,0,0.35)",
    };
    return getSubjectPalette(linkedLessonInfo?.subject, linkedLessonInfo?.schedule, themeColors);
  }, [linkedPicture, linkedLessonInfo?.schedule, linkedLessonInfo?.subject, themeColors]);
  const linkColors = linkedPicture
    ? { ...themeColors, textColor: "#ffffff", textColor2: "rgba(255,255,255,0.92)", backgroundColor3: "rgba(0,0,0,0.48)" }
    : themeColors;
  const linkedScheduleBadgePalette = useMemo(() => {
    if (!linkedLessonInfo?.scheduleLabel) return null;
    const scheduleColor = resolveScheduleColor(linkedLessonInfo.schedule, linkedLessonPalette.accentColor);
    return {
      color: scheduleColor,
      backgroundColor: colorWithAlpha(scheduleColor, 0.14, themeColors.backgroundColor2),
      borderColor: colorWithAlpha(scheduleColor, 0.3, themeColors.borderColor),
    };
  }, [
    linkedLessonInfo?.schedule,
    linkedLessonInfo?.scheduleLabel,
    linkedLessonPalette.accentColor,
    themeColors.backgroundColor2,
    themeColors.borderColor,
  ]);

  if (!targetSchedule) return null;

  const resolvedSubjectId = selectedSubject ? selectedSubjectId : null;
  const selectedLinkObjects = selectedLinks
    .map((id) => localLinks.find((link) => link.id === id))
    .filter(Boolean);
  const isEditing = Boolean(task?.id);
  const canSave = text.trim().length > 0 && !attachmentUploadState.uploading;
  const isSaveMuted = isEditing && !hasUnsavedChanges && !attachmentUploadState.uploading;
  const isInitialLessonPicker = currentScreen === "lessonPicker"
    && !task?.id
    && !text.trim()
    && !selectedSubjectId
    && !activeLessonRef;
  const linkedLessonLabel = linkedLessonInfo?.fullLabel || "";
  const hasLinkedLessonOccurrence = linkedLessonInfo?.ref?.lessonIndex !== undefined
    && linkedLessonInfo?.ref?.lessonIndex !== null;

  const getScreenTitle = () => {
    if (currentScreen === "lessonPicker") return t("tasks.editor.choose_lesson", lang);
    if (currentScreen === "lessonOccurrence") {
      return getGroupTitle(selectedLessonGroup?.lessonGroup, lang);
    }
    if (currentScreen === "linkPicker") return t("common.links", lang);
    if (currentScreen === "linkEditor") return t("schedule.lesson_editor.edit_link", lang);
    return task?.id ? t("tasks.editor.edit_task", lang) : t("tasks.editor.new_task", lang);
  };

  const goBack = () => {
    triggerHaptic("navigateBack");
    if (currentScreen === "linkEditor") {
      setCurrentScreen("linkPicker");
      return;
    }
    if (currentScreen === "lessonOccurrence") {
      setLessonDateFilter(null);
      if (lessonOccurrenceBackScreen === "main") {
        setSelectedLessonGroup(null);
        setCurrentScreen("main");
        setLessonOccurrenceBackScreen("lessonPicker");
        setLessonOccurrenceQuickActionsVisible(true);
        return;
      }

      setLessonOccurrenceQuickActionsVisible(true);
      setCurrentScreen("lessonPicker");
      return;
    }
    setLessonPickerMode("manual");
    setCurrentScreen("main");
  };

  const closeSheet = () => {
    if (panel) closeEditor();
    else sheetRef.current?.close();
  };

  const handleCancel = async () => {
    if (!(await leaveGuard.current?.())) return;
    triggerHaptic("sheetClose");
    closeSheet();
  };

  const dismissEditor = () => {
    if (isMinimized) {
      handleCloseMinimized();
      return;
    }

    closeSheet();
  };

  const handleAttachmentsChange = (nextAttachments) => {
    setAttachments(normalizeAttachmentDraftList(nextAttachments));
  };

  const handleRemoveStoredAttachment = (attachment) => {
    if (attachment?.fileId || attachment?.libraryId) return;
    if (!attachment?.storagePath) return;
    setRemovedStoredAttachments((prev) => (
      prev.some((item) => item.storagePath === attachment.storagePath)
        ? prev
        : [...prev, attachment]
    ));
  };

  const handleFileLibraryChange = (nextFiles) => {
    setGlobalDraft((prev) => ({
      ...prev,
      fileLibrary: normalizeAttachmentLibrary(nextFiles),
    }));
  };

  const handleSave = async (closeAfterSave = true) => {
    const trimmedText = text.trim().slice(0, 10000);
    if (!trimmedText) return;

    const now = Date.now();
    const taskId = task?.id || generateId();
    const lessonRef = normalizeLessonRef(activeLessonRef, targetSchedule.id)
      || buildDateOnlyLessonRef(targetSchedule.id, new Date(), resolvedSubjectId);

    const draftAttachments = normalizeAttachmentDraftList(attachments);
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
        error: t("attachments.errors.upload_incomplete", lang),
      });
      return;
    }

    const persistedAttachments = normalizeAttachmentDraftList(draftAttachments);
    const nextTask = {
      ...(task || {}),
      ...(isPremium && savedTaskDetails(details)),
      id: taskId,
      subjectId: resolvedSubjectId,
      text: trimmedText,
      links: sanitizeIdArray(selectedLinks),
      attachments: persistedAttachments,
      lessonRef,
      completed: task?.completed === true,
      createdAt: task?.createdAt || now,
      updatedAt: now,
    };
    if (persistedAttachments.length === 0) delete nextTask.attachments;

    const saved = onSave?.({
      scheduleId: targetSchedule.id,
      task: nextTask,
      links: localLinks,
    });
    if (saved === false) {
      dialog.alert({ title: t("common.error", lang), message: t("tasks.errors.save_failed", lang) });
      return;
    }
    leaveConfirmed.current = true;

    if (removedStoredAttachments.length > 0) {
      deleteLocalAttachmentCaches(removedStoredAttachments).catch(() => {});
    }
    setRemovedStoredAttachments([]);
    setAttachmentUploadState({ uploading: false });

    triggerHaptic("success");
    if (closeAfterSave !== false) dismissEditor();
    return true;
  };

  leaveGuard.current = async () => {
    if (leaveConfirmed.current || (!hasUnsavedChanges && !attachmentUploadState.uploading)) return true;
    if (attachmentUploadState.uploading) {
      dialog.alert({ title: t('attachments.uploading', lang), message: t('attachments.errors.upload_incomplete', lang) });
      return false;
    }
    const action = await dialog.choose({
      title: t('common.unsaved_prompt', lang),
      message: t('common.discard_desc', lang),
      options: [
        ...(canSave && currentScreen === 'main' ? [{ label: t('common.save', lang), value: 'save', primary: true }] : []),
        { label: t('common.discard', lang), value: 'discard', destructive: true },
      ],
      cancelLabel: t('common.cancel', lang),
    });
    if (action === 'save') return (await handleSave(false)) === true;
    if (action !== 'discard') return false;
    leaveConfirmed.current = true;
    return true;
  };

  const deleteTask = () => {
    if (!task?.id) return;
    leaveConfirmed.current = true;

    triggerHaptic("success");
    onDelete?.(sourceSchedule?.id || targetSchedule.id, task);
    dismissEditor();
  };

  const handleDelete = async () => {
    const confirmed = await dialog.confirm({
      title: t("common.warning", lang),
      message: t("tasks.editor.delete_confirm", lang),
      confirmLabel: t("common.delete", lang),
      destructive: true,
    });
    if (confirmed) deleteTask();
  };

  const handleSaveLink = (updatedLink) => {
    triggerHaptic("success");
    setLocalLinks((prev) => {
      const exists = prev.some((link) => link.id === updatedLink.id);
      return exists
        ? prev.map((link) => (link.id === updatedLink.id ? updatedLink : link))
        : [...prev, updatedLink];
    });
    setSelectedLinks((prev) => sanitizeIdArray([...prev, updatedLink.id]));
    setCurrentScreen("linkPicker");
  };

  const mergeDraftLinks = (nextSchedule, linkIds, scheduleChanged) => {
    if (scheduleChanged) {
      setLocalLinks(deepCloneArray(nextSchedule?.links));
      setSelectedLinks(sanitizeIdArray(linkIds));
      return;
    }

    setSelectedLinks((previous) => sanitizeIdArray([...previous, ...(linkIds || [])]));
  };

  const applyLessonDraft = (nextSchedule, draft) => {
    if (!nextSchedule?.id || !draft?.lessonRef) return;

    const scheduleChanged = nextSchedule.id !== targetSchedule.id;
    setTargetScheduleId(nextSchedule.id);
    setSelectedLessonRef(draft.lessonRef);
    setSelectedSubjectId(draft.subjectId || null);

    mergeDraftLinks(nextSchedule, draft.linkIds, scheduleChanged);
  };

  const applyDateOnlyDraft = (nextSchedule, date, lessonGroup = null) => {
    if (!nextSchedule?.id) return;

    const subjectId = lessonGroup?.subjectId || null;
    const lessonRef = buildDateOnlyLessonRef(nextSchedule.id, date, subjectId);
    const scheduleChanged = nextSchedule.id !== targetSchedule.id;

    setTargetScheduleId(nextSchedule.id);
    setSelectedSubjectId(subjectId);
    setSelectedLessonRef(lessonRef);
    setWasAutoLinked(false);
    setLessonDateFilter(null);
    setSelectedLessonGroup(null);
    setLessonCalendarVisible(false);
    setLessonCalendarPurpose(null);
    mergeDraftLinks(nextSchedule, resolveLessonLinkIds(nextSchedule, {}, subjectId), scheduleChanged);
    setLessonPickerMode("manual");
    setCurrentScreen("main");
  };

  const applyAutoLessonGroupDraft = (record, lessonGroup) => {
    const nextSchedule = scheduleById.get(record?.scheduleId) || record?.schedule || targetSchedule;
    if (!nextSchedule?.id || !lessonGroup?.subjectId) return;

    const occurrence = findAutoLessonGroupOccurrence(nextSchedule, lessonGroup);
    const draft = occurrence ? createTaskDraftFromOccurrence(nextSchedule, occurrence) : null;

    if (draft?.lessonRef) {
      applyLessonDraft(nextSchedule, draft);
      setWasAutoLinked(!isEditing);
    } else {
      const scheduleChanged = nextSchedule.id !== targetSchedule.id;
      const lessonDate = getLessonRefDate(activeLessonRef) || new Date();
      const lessonRef = buildDateOnlyLessonRef(nextSchedule.id, lessonDate, lessonGroup.subjectId);
      setTargetScheduleId(nextSchedule.id);
      setSelectedSubjectId(lessonGroup.subjectId);
      setSelectedLessonRef(lessonRef);
      setWasAutoLinked(false);
      mergeDraftLinks(nextSchedule, resolveLessonLinkIds(nextSchedule, {}, lessonGroup.subjectId), scheduleChanged);
    }

    setSelectedLessonGroup(null);
    setLessonDateFilter(null);
    setLessonCalendarPurpose(null);
    setLessonCalendarVisible(false);
    setLessonPickerMode("manual");
    setLessonOccurrenceBackScreen("lessonPicker");
    setCurrentScreen("main");
  };

  const openAutoLessonPicker = () => {
    triggerHaptic("open");
    setSelectedLessonGroup(null);
    setLessonDateFilter(null);
    setLessonCalendarPurpose(null);
    setLessonOccurrenceQuickActionsVisible(true);
    setLessonPickerMode("auto");
    setCurrentScreen("lessonPicker");
  };

  const detachLessonOccurrence = () => {
    const ref = normalizeLessonRef(activeLessonRef, targetSchedule.id);
    const nextSchedule = scheduleById.get(ref?.scheduleId) || targetSchedule;
    const lessonDate = getLessonRefDate(ref) || new Date();

    applyDateOnlyDraft(nextSchedule, lessonDate);
  };

  const openTaskDateCalendar = () => {
    triggerHaptic("open");
    setSelectedLessonGroup(null);
    setLessonDateFilter(null);
    setLessonCalendarPurpose("taskDate");
    setLessonOccurrenceBackScreen("main");
    setLessonOccurrenceQuickActionsVisible(true);
    setLessonPickerMode("manual");
    setLessonCalendarVisible(true);
  };

  const openLessonGroupDateCalendar = () => {
    triggerHaptic("open");
    setLessonCalendarPurpose("lessonGroupDate");
    setLessonCalendarVisible(true);
  };

  const openLinkedSubjectOccurrencePicker = () => {
    triggerHaptic("open");
    if (!linkedLessonGroupTarget?.lessonGroup) {
      setLessonPickerMode("manual");
      setLessonOccurrenceQuickActionsVisible(true);
      setCurrentScreen("lessonPicker");
      return;
    }

    setSelectedLessonGroup({
      scheduleId: linkedLessonGroupTarget.scheduleId,
      lessonGroup: linkedLessonGroupTarget.lessonGroup,
    });
    setLessonOccurrenceBackScreen("main");
    setLessonDateFilter(null);
    setLessonCalendarPurpose(null);
    setLessonCalendarVisible(false);
    setLessonOccurrenceQuickActionsVisible(false);
    setCurrentScreen("lessonOccurrence");
  };

  const openLinkedSubjectDateCalendar = () => {
    triggerHaptic("open");
    if (!linkedLessonGroupTarget?.lessonGroup) {
      setLessonPickerMode("manual");
      setLessonOccurrenceQuickActionsVisible(true);
      setCurrentScreen("lessonPicker");
      return;
    }

    setSelectedLessonGroup({
      scheduleId: linkedLessonGroupTarget.scheduleId,
      lessonGroup: linkedLessonGroupTarget.lessonGroup,
    });
    setLessonOccurrenceBackScreen("main");
    setLessonOccurrenceQuickActionsVisible(true);
    setLessonDateFilter(null);
    setLessonCalendarPurpose("lessonGroupDate");
    setLessonCalendarVisible(true);
  };

  const handleSelectLessonOccurrence = (occurrenceSchedule, occurrence) => {
    const draft = createTaskDraftFromOccurrence(occurrenceSchedule, occurrence);
    if (!draft?.lessonRef) return;

    applyLessonDraft(occurrenceSchedule, draft);
    setWasAutoLinked(false);
    setLessonDateFilter(null);
    setLessonCalendarPurpose(null);
    setLessonPickerMode("manual");
    setLessonOccurrenceQuickActionsVisible(true);
    setCurrentScreen("main");
  };

  const handleOpenLessonGroup = (record, lessonGroup) => {
    if (lessonPickerMode === "auto") {
      applyAutoLessonGroupDraft(record, lessonGroup);
      return;
    }

    setSelectedLessonGroup({
      scheduleId: record.scheduleId,
      lessonGroup,
    });
    setLessonOccurrenceBackScreen("lessonPicker");
    setLessonOccurrenceQuickActionsVisible(true);
    setSelectedSubjectId(lessonGroup?.subjectId || null);
    setLessonDateFilter(null);
    setCurrentScreen("lessonOccurrence");
  };

  const selectedOccurrenceSchedule = selectedLessonGroup?.scheduleId
    ? scheduleById.get(selectedLessonGroup.scheduleId)
    : null;

  const handleCalendarSkip = () => {
    const today = new Date();
    if (lessonCalendarPurpose === "lessonGroupDate") {
      applyDateOnlyDraft(selectedOccurrenceSchedule || targetSchedule, today, selectedLessonGroup?.lessonGroup);
      return;
    }

    applyDateOnlyDraft(targetSchedule, today);
  };

  const handleDateSelect = (date) => {
    if (lessonCalendarPurpose === "taskDate") {
      applyDateOnlyDraft(targetSchedule, date);
      return;
    }

    if (lessonCalendarPurpose === "lessonGroupDate") {
      const occurrenceSchedule = selectedOccurrenceSchedule || targetSchedule;
      const occurrencesOnDate = listLessonGroupOccurrences(occurrenceSchedule, selectedLessonGroup?.lessonGroup, {
        date,
        maxOccurrences: Number.POSITIVE_INFINITY,
      });

      if (occurrencesOnDate.length === 0) {
        applyDateOnlyDraft(occurrenceSchedule, date, selectedLessonGroup?.lessonGroup);
        return;
      }

      setLessonDateFilter(date);
      setLessonCalendarPurpose(null);
      setCurrentScreen("lessonOccurrence");
      setLessonCalendarVisible(false);
      return;
    }

    setLessonDateFilter(date);
    setLessonCalendarVisible(false);
    setLessonCalendarPurpose(null);
  };

  const showCancel = currentScreen === "main" || isInitialLessonPicker;
  const iosSheet = Platform.OS === "ios" && !usesDialogs;
  const saveLabel = t(attachmentUploadState.uploading ? "attachments.uploading" : "common.save", lang);
  const renderHeader = () => (
    <View style={[styles.header, { borderBottomColor: themeColors.borderColor }]}>
      {iosSheet ? (
        <IconButton icon={showCancel ? X : CaretLeft} variant="glass" iconWeight="bold" themeColors={themeColors}
          onPress={showCancel ? handleCancel : goBack} accessibilityLabel={t(showCancel ? "common.cancel" : "common.back", lang)} />
      ) : showCancel ? (
        <TouchableOpacity onPress={handleCancel} hitSlop={15} accessibilityRole="button" accessibilityLabel={t("common.cancel", lang)}>
          <Text style={{ color: themeColors.accentTextColor, fontSize: 17 }}>{t("common.cancel", lang)}</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity onPress={goBack} style={styles.backButton} hitSlop={15} accessibilityRole="button" accessibilityLabel={t("common.back", lang)}>
          <CaretLeft size={24} color={themeColors.accentTextColor} weight="bold" />
          <Text style={{ color: themeColors.accentTextColor, fontSize: 17 }}>{t("common.back", lang)}</Text>
        </TouchableOpacity>
      )}

      <Text accessibilityRole="header" accessibilityLabel={getScreenTitle()} style={[styles.headerTitle, { color: themeColors.textColor }]} numberOfLines={iosSheet ? 2 : 1}>
        {currentScreen === 'main' ? t('tasks.editor.short_title', lang) : getScreenTitle()}
      </Text>

      <View style={iosSheet ? styles.iosHeaderRight : styles.headerRight}>
        {currentScreen === "main" && (iosSheet ? (
          <IconButton icon={Check} iconWeight="bold" themeColors={themeColors} accessibilityLabel={saveLabel}
            onPress={handleSave} disabled={!canSave} loading={attachmentUploadState.uploading}
            iconColor={canSave && !isSaveMuted ? themeColors.textOnAccent : themeColors.textColor}
            style={[styles.iosSave, { backgroundColor: canSave && !isSaveMuted ? themeColors.accentColor : themeColors.backgroundColor3 }]} />
        ) : (
          <TouchableOpacity onPress={handleSave} disabled={!canSave} hitSlop={15} accessibilityRole="button" accessibilityLabel={saveLabel} accessibilityState={{ disabled: !canSave, busy: attachmentUploadState.uploading }} aria-disabled={!canSave} aria-busy={attachmentUploadState.uploading}>
            <Text style={{ color: canSave && !isSaveMuted ? themeColors.accentTextColor : themeColors.textColor2, fontSize: 17, fontWeight: "600" }}>
              {saveLabel}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );

  const renderLinksValue = () => {
    if (selectedLinkObjects.length === 0) return t("tasks.editor.no_links", lang);
    return t("tasks.editor.links_count", lang, { count: String(selectedLinkObjects.length) });
  };

  const renderLessonQuickButton = ({
    label,
    onPress,
    primary = false,
    icon = CalendarDots,
    style,
  }) => (
    <AppButton
      variant={linkedPicture ? "secondary" : primary ? "primary" : "tinted"}
      color={linkedLessonInfo ? linkedLessonPalette.accentColor : themeColors.accentColor}
      fullWidth
      icon={icon}
      label={label}
      themeColors={linkColors}
      onPress={onPress}
      style={style}
    />
  );

  const renderLessonLinkMeta = () => {
    if (!linkedLessonInfo) {
      return (
        <Text style={[styles.lessonLinkMeta, { color: themeColors.textColor2 }]} numberOfLines={2}>
          {t("tasks.editor.linked_lesson_hint", lang)}
        </Text>
      );
    }

    return (
      <View style={styles.lessonLinkMetaRow}>
        {!!linkedLessonInfo.scheduleLabel && linkedScheduleBadgePalette && (
          <View
            style={[
              styles.lessonScheduleBadge,
              {
                backgroundColor: linkedScheduleBadgePalette.backgroundColor,
                borderColor: linkedScheduleBadgePalette.borderColor,
              },
            ]}
          >
            <View style={[styles.lessonScheduleDot, { backgroundColor: linkedScheduleBadgePalette.color }]} />
            <Text style={[styles.lessonScheduleBadgeText, { color: linkColors.textColor }]} numberOfLines={1}>
              {linkedLessonInfo.scheduleLabel}
            </Text>
          </View>
        )}

        {!!linkedLessonInfo.lessonLabel && (
          <Text style={[styles.lessonLinkMetaText, { color: linkColors.textColor2 }]} numberOfLines={1}>
            {linkedLessonInfo.lessonLabel}
          </Text>
        )}
      </View>
    );
  };

  const renderLessonLinkControl = () => {
    const LinkBlockIcon = linkedLessonInfo
      ? getIconComponent(linkedLessonInfo.subject?.icon) || BookOpen
      : CalendarDots;

    return (
      <GradientBackground
        gradient={linkedLessonInfo ? linkedLessonPalette.gradient : null}
        gradientOpacity={0.1}
        fallbackColor={linkedLessonInfo ? linkedLessonPalette.panelBackground : themeColors.backgroundColor2}
        style={[
          styles.lessonLinkPanel,
          {
            borderColor: linkedLessonInfo ? linkedLessonPalette.panelBorder : themeColors.borderColor,
          },
        ]}
      >
        {linkedPicture && <ClassPictureBackground picture={linkedPicture} fullWidthText />}
        <View style={styles.lessonLinkHeader}>
          <View
            style={[
              styles.lessonLinkIcon,
              { backgroundColor: linkedLessonInfo ? linkedLessonPalette.iconBackground : themeColors.backgroundColor3 },
            ]}
          >
            <LinkBlockIcon
              size={22}
              color={linkedLessonInfo ? linkedLessonPalette.accentColor : themeColors.textColor2}
              weight={linkedLessonInfo ? "fill" : "bold"}
            />
          </View>

          <View style={styles.lessonLinkText}>
            <Text style={[styles.lessonLinkStatus, { color: linkedLessonInfo ? linkedLessonPalette.accentColor : themeColors.textColor2 }]}>
              {hasLinkedLessonOccurrence
                ? t(!isEditing && wasAutoLinked ? "tasks.editor.linked_lesson_auto_ready" : "tasks.editor.linked_lesson_ready", lang)
                : t("tasks.editor.linked_lesson_date_only", lang)}
            </Text>
            <Text style={[styles.lessonLinkTitle, { color: linkColors.textColor }]} numberOfLines={2}>
              {linkedLessonInfo?.subjectLabel || t("tasks.editor.linked_lesson", lang)}
            </Text>
            {renderLessonLinkMeta()}
          </View>
        </View>

        <View style={styles.lessonQuickActions}>
          {hasLinkedLessonOccurrence ? (
            <>
              {renderLessonQuickButton({
                label: t("tasks.editor.change_lesson_subject", lang),
                onPress: openAutoLessonPicker,
                icon: BookOpen,
                style: styles.lessonQuickButtonFull,
              })}

              {!!linkedLessonGroupTarget && (
                <View style={styles.lessonQuickSecondaryRow}>
                  {renderLessonQuickButton({
                    label: t("tasks.editor.choose_same_subject_lesson", lang),
                    onPress: openLinkedSubjectOccurrencePicker,
                    icon: Clock,
                    style: styles.lessonQuickButtonHalf,
                  })}

                  {renderLessonQuickButton({
                    label: t("tasks.editor.choose_same_subject_date", lang),
                    onPress: openLinkedSubjectDateCalendar,
                    icon: CalendarDots,
                    style: styles.lessonQuickButtonHalf,
                  })}
                </View>
              )}
            </>
          ) : (
            <>
              {renderLessonQuickButton({
                label: t("tasks.editor.choose_lesson_subject_date", lang),
                onPress: openAutoLessonPicker,
                primary: true,
                icon: BookOpen,
                style: styles.lessonQuickButtonFull,
              })}

              {renderLessonQuickButton({
                label: t("tasks.editor.choose_same_subject_date", lang),
                onPress: linkedLessonGroupTarget ? openLinkedSubjectDateCalendar : openTaskDateCalendar,
                icon: CalendarDots,
                style: styles.lessonQuickButtonFull,
              })}
            </>
          )}
        </View>
      </GradientBackground>
    );
  };

  const renderMain = () => (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior="padding"
      enabled={Platform.OS === "ios" && presentation === "panel"}
    >
      <SheetScrollView
        underHeader
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SettingsGroup themeColors={themeColors} title={t("tasks.editor.task_text", lang)}>
          <View dataSet={{ planitField: "true" }} style={[styles.textAreaWrap, { backgroundColor: themeColors.backgroundColor2 }]}>
            <NotePencil size={22} color={themeColors.textColor2} weight="bold" style={styles.textAreaIcon} />
            <TextInput
              ref={textRef}
              value={text}
              maxLength={10000}
              accessibilityLabel={t("tasks.editor.task_text", lang)}
              onChangeText={setText}
              placeholder={t("tasks.editor.task_text_placeholder", lang)}
              placeholderTextColor={themeColors.textColor2 + "80"}
              style={[styles.textArea, { color: themeColors.textColor }]}
              multiline
              textAlignVertical="top"
            />
          </View>
        </SettingsGroup>

        <SettingsGroup
          themeColors={themeColors}
          title={t("common.class", lang)}
          contentStyle={styles.lessonLinkGroupContent}
        >
          {suggestedLesson && (
            <SettingsRow
              label={t("tasks.editor.link_suggested_class", lang)}
              value={[suggestedLesson.group.label, suggestedLesson.type,
                formatTaskLessonRefLabel(suggestedLesson.fields.lessonRef, lang, clock)].filter(Boolean).join(" · ")}
              valuePosition="below"
              icon={Clock}
              themeColors={themeColors}
              onPress={() => {
                const { subjectId, lessonRef, links } = suggestedLesson.fields;
                applyLessonDraft(targetSchedule, { subjectId, lessonRef, linkIds: links });
              }}
            />
          )}
          {renderLessonLinkControl()}
        </SettingsGroup>

        {!isPremium && !!details.subtasks?.length && (
          <SettingsGroup title={t("study.checklist", lang)} themeColors={themeColors}>
            {details.subtasks.map(item => <SettingsRow key={item.id} label={item.title}
              icon={item.completed ? CheckCircle : CircleIcon} themeColors={themeColors} />)}
          </SettingsGroup>
        )}
        {TaskDetailsEditor && <TaskDetailsEditor key={editorSessionKey} task={task} scheduleId={sourceSchedule?.id}
          lessonRef={activeLessonRef} themeColors={themeColors} lang={lang} details={details} onChange={setDetails} />}

        <SettingsGroup themeColors={themeColors} title={t("attachments.title", lang)}>
          <AttachmentManager
            attachments={attachments}
            onChange={handleAttachmentsChange}
            onRemoveStoredAttachment={handleRemoveStoredAttachment}
            onUploadStateChange={setAttachmentUploadState}
            fileLibrary={fileLibrary}
            onFileLibraryChange={handleFileLibraryChange}
            userId={user?.uid}
            disabled={attachmentUploadState.uploading}
            uploadState={attachmentUploadState}
            themeColors={themeColors}
            lang={lang}
            enableFileDrop={Platform.OS === "web"}
          />
        </SettingsGroup>

        <SettingsGroup themeColors={themeColors} title={t("common.links", lang)}>
          <SettingsRow
            label={t("tasks.editor.attach_links", lang)}
            value={renderLinksValue()}
            onPress={() => setCurrentScreen("linkPicker")}
            themeColors={themeColors}
            icon={LinkIcon}
          />

          {selectedLinkObjects.map((link) => (
            <SettingsRow
              key={link.id}
              label={link.name || t("common.link", lang)}
              desc={link.url}
              onPress={() => {
                setEditingLinkId(link.id);
                setCurrentScreen("linkEditor");
              }}
              themeColors={themeColors}
              icon={LinkIcon}
            />
          ))}
        </SettingsGroup>

        {!panel && task?.id && (
          <SettingsActionRow
            icon={Trash}
            label={t("tasks.editor.delete_task", lang)}
            onPress={handleDelete}
            danger
            themeColors={themeColors}
          />
        )}
      </SheetScrollView>
    </KeyboardAvoidingView>
  );

  const minimizedTitle = task?.id ? t("tasks.editor.edit_task", lang) : t("tasks.editor.new_task", lang);
  const minimizedSubtitle = selectedSubject?.name || linkedLessonLabel || text.trim() || t("tasks.editor.no_subject", lang);
  const calendarCurrentDate = lessonDateFilter || getLessonRefDate(activeLessonRef) || new Date();

  const closeCalendar = () => {
    setLessonCalendarVisible(false);
    setLessonCalendarPurpose(null);
  };

  const handleEditorKeyDown = (event) => {
    if (event.defaultPrevented || !event.currentTarget.contains(event.target)) return;
    if (event.key === "Escape" && panel) {
      event.preventDefault();
      event.stopPropagation();
      if (lessonCalendarVisible) closeCalendar();
      else if (currentScreen !== "main") goBack();
      else handleCancel();
    } else if (event.key === "Enter" && event.ctrlKey && !event.altKey && !event.metaKey
      && !event.shiftKey && !event.nativeEvent.isComposing && currentScreen === "main"
      && !lessonCalendarVisible && canSave) {
      event.preventDefault();
      if (!event.repeat) handleSave();
    }
  };

  const content = (
    <View style={{ flex: 1 }}>
      {currentScreen === "main" && renderMain()}

      {currentScreen === "lessonPicker" && (
        <LessonCatalogueScreen
          schedules={allSchedules}
          selectedScheduleIds={selectedScheduleIds}
          selectedLessonRef={activeLessonRef}
          onOpenLessonGroup={handleOpenLessonGroup}
          onDetachLessonOccurrence={detachLessonOccurrence}
          themeColors={themeColors}
          lang={lang}
        />
      )}

      {currentScreen === "lessonOccurrence" && (
        <LessonOccurrenceScreen
          schedule={selectedOccurrenceSchedule}
          lessonGroup={selectedLessonGroup?.lessonGroup}
          selectedLessonRef={activeLessonRef}
          dateFilter={lessonDateFilter}
          onSelectOccurrence={handleSelectLessonOccurrence}
          onChooseDate={openLessonGroupDateCalendar}
          showQuickActions={lessonOccurrenceQuickActionsVisible}
          themeColors={themeColors}
          lang={lang}
        />
      )}

      {currentScreen === "linkPicker" && (
        <LessonEditorPickerScreen
          options={localLinks.map((link) => ({ key: link.id, label: link.name || t("common.link", lang) }))}
          selectedValues={selectedLinks}
          multiSelect
          onSave={(keys) => {
            triggerHaptic("success");
            setSelectedLinks(sanitizeIdArray(keys));
            setCurrentScreen("main");
          }}
          onEdit={(id) => {
            triggerHaptic("open");
            setEditingLinkId(id);
            setCurrentScreen("linkEditor");
          }}
          onAdd={() => {
            triggerHaptic("open");
            setEditingLinkId(generateId());
            setCurrentScreen("linkEditor");
          }}
          themeColors={themeColors}
        />
      )}

      {currentScreen === "linkEditor" && (
        <LinkEditor
          linkId={editingLinkId}
          localLinkData={localLinks.find((link) => link.id === editingLinkId) || {}}
          onSaveLocal={handleSaveLink}
          onBack={goBack}
          themeColors={themeColors}
        />
      )}
    </View>
  );
  const calendar = lessonCalendarVisible ? (
    <CalendarSheet
      embedded={panel}
      visible={visible && lessonCalendarVisible}
      onClose={closeCalendar}
      onSkip={lessonCalendarPurpose ? handleCalendarSkip : undefined}
      skipLabel={t("common.skip", lang)}
      currentDate={calendarCurrentDate}
      customSchedule={selectedOccurrenceSchedule || targetSchedule}
      onDateSelect={handleDateSelect}
    />
  ) : null;

  if (panel) {
    // The calendar brings its own header, so the panel draws none while it is open.
    const showPanelHeader = !lessonCalendarVisible;
    const uploading = attachmentUploadState.uploading;
    const panelTaskKey = `${sourceSchedule?.id}:${task?.id ?? "new"}`;
    const panelFocusKey = task?.id || currentScreen !== "main" || lessonCalendarVisible
      ? `${panelTaskKey}:${currentScreen}:${lessonCalendarVisible}`
      : null;
    return (
      <SidePanel
        kind="editor"
        mode={panelMode}
        windowClass={windowClass}
        visible={visible}
        appear={appear}
        onExited={onExited}
        themeColors={themeColors}
        title={showPanelHeader ? getScreenTitle() : undefined}
        accessibilityLabel={getScreenTitle()}
        headerLeft={showPanelHeader && !showCancel ? (
          <IconButton
            icon={CaretLeft}
            iconWeight="bold"
            themeColors={themeColors}
            accessibilityLabel={t("common.back", lang)}
            onPress={goBack}
          />
        ) : undefined}
        onClose={showPanelHeader && showCancel ? handleCancel : undefined}
        closeShortcut="Esc"
        footer={currentScreen === "main" && !lessonCalendarVisible && (
          <>
            {!!task?.id && (
              <AppButton
                variant="dangerSoft"
                themeColors={themeColors}
                label={t("common.delete", lang)}
                accessibilityLabel={t("tasks.editor.delete_task", lang)}
                onPress={handleDelete}
              />
            )}
            <View style={styles.panelFooterSpacer} />
            <AppButton
              themeColors={themeColors}
              label={t(uploading ? "attachments.uploading" : "common.save", lang)}
              disabled={!canSave}
              loading={uploading}
              shortcut="Ctrl+Enter"
              style={isSaveMuted && styles.mutedSaveButton}
              onPress={handleSave}
            />
          </>
        )}
        bottomInset={insets.bottom}
        contentKey={`${panelTaskKey}:${lessonCalendarVisible ? "calendar" : currentScreen}`}
        focusKey={panelFocusKey}
        canFocus={canFocus}
        onKeyDown={handleEditorKeyDown}
        testID="task-editor-panel"
      >
        {lessonCalendarVisible ? <SheetScrollView>{calendar}</SheetScrollView> : content}
      </SidePanel>
    );
  }

  const canMinimize = allowMinimize && !usesDialogs && !hasUnsavedChanges && !attachmentUploadState.uploading;

  return (
    <>
      {visible && isMinimized && (
        <MinimizedEditorBar
          ref={minimizedBarRef}
          title={minimizedTitle}
          subtitle={minimizedSubtitle}
          icon={NotePencil}
          themeColors={themeColors}
          reduceMotion={reduceMotion}
          spring
          bottomInset={minimizedBottomInset}
          tabBarAccessory={minimizedInTabBar}
          onExpand={handleExpand}
          onClose={handleCloseMinimized}
          closeLabel={t("common.close", lang)}
          onSave={canSave ? handleSave : undefined}
          saveLabel={t("common.save", lang)}
        />
      )}

      <BottomSheet
        ref={sheetRef}
        visible={visible && !isMinimized}
        onClose={closeEditor}
        onRequestClose={canMinimize ? undefined : handleCancel}
        onKeyDown={handleEditorKeyDown}
        onMinimize={canMinimize ? () => {
          triggerHaptic("minimize");
          setIsMinimized(true);
        } : undefined}
        snapPoints={["62%", usesDialogs ? "92%" : "100%"]}
        maxWidth={800}
        backgroundColor={themeColors.backgroundColor}
        handleColor={themeColors.borderColor}
        header={renderHeader()}
        floatingHeader={Platform.OS === "ios"}
        enableContentPanningGesture={false}
        accessibilityLabel={getScreenTitle()}
        closeAccessibilityLabel={t("common.close", lang)}
        testID="task-editor-sheet"
      >
        {content}
      </BottomSheet>
      {calendar}
    </>
  );
}

const styles = StyleSheet.create({
  panelFooterSpacer: { flex: 1 },
  mutedSaveButton: { opacity: 0.45 },
  header: {
    gap: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 15,
    borderBottomWidth: Platform.OS === "ios" ? 0 : StyleSheet.hairlineWidth,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "600",
    flex: 1,
    textAlign: "center",
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: -8,
  },
  headerRight: {
    minWidth: 60,
    alignItems: "flex-end",
  },
  iosHeaderRight: { width: 44 },
  iosSave: { borderRadius: 22 },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 120,
  },
  lessonLinkGroupContent: {
    backgroundColor: "transparent",
    borderRadius: 0,
    overflow: "visible",
  },
  lessonLinkPanel: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    overflow: "hidden",
  },
  lessonLinkHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  lessonLinkIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 11,
  },
  lessonLinkText: {
    flex: 1,
    minWidth: 0,
  },
  lessonLinkStatus: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  lessonLinkTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "900",
    marginTop: 2,
  },
  lessonLinkMeta: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600",
    marginTop: 3,
  },
  lessonLinkMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    marginTop: 5,
  },
  lessonScheduleBadge: {
    minHeight: 23,
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  lessonScheduleDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginRight: 6,
  },
  lessonScheduleBadgeText: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "800",
  },
  lessonLinkMetaText: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
  },
  lessonQuickActions: {
    width: "100%",
    alignItems: "stretch",
    gap: 8,
    marginTop: 13,
  },
  lessonQuickSecondaryRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "stretch",
    gap: 8,
  },
  lessonQuickButtonFull: {
    width: "100%",
  },
  lessonQuickButtonHalf: {
    flex: 1,
    minWidth: 0,
  },
  textAreaWrap: {
    minHeight: 132,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
  },
  textAreaIcon: {
    marginRight: 10,
    marginTop: 2,
  },
  textArea: {
    flex: 1,
    minHeight: 108,
    fontSize: 16,
    lineHeight: 22,
    paddingTop: 0,
    paddingBottom: 0,
  },
  lessonPickerContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 120,
  },
  lessonSearchBox: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    justifyContent: "center",
    marginBottom: 12,
  },
  lessonSearchInput: {
    fontSize: 16,
    fontWeight: "600",
    paddingVertical: 0,
  },
  lessonActionsStack: {
    gap: 8,
    marginBottom: 18,
  },
  lessonActionRow: {
    minHeight: 62,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  lessonActionText: {
    flex: 1,
    marginLeft: 10,
    minWidth: 0,
  },
  lessonActionTitle: {
    fontSize: 14,
    fontWeight: "800",
  },
  lessonActionSubtitle: {
    fontSize: 12,
    fontWeight: "600",
    marginTop: 3,
  },
  catalogueSection: {
    marginTop: 4,
    marginBottom: 18,
  },
  catalogueSectionTitle: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0,
    textTransform: "uppercase",
    marginLeft: 4,
    marginBottom: 8,
  },
  catalogueSchedule: {
    marginBottom: 16,
  },
  catalogueScheduleHeader: {
    minHeight: 28,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 7,
    paddingHorizontal: 4,
  },
  scheduleDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 7,
  },
  catalogueScheduleTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: "800",
  },
  lessonGroupRow: {
    minHeight: 66,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  lessonGroupIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  lessonGroupBody: {
    flex: 1,
    minWidth: 0,
  },
  lessonGroupTitle: {
    fontSize: 15,
    fontWeight: "800",
  },
  lessonGroupSubtitle: {
    fontSize: 12,
    fontWeight: "600",
    marginTop: 3,
  },
  lessonPickerSection: {
    marginBottom: 18,
  },
  lessonPickerSectionTitle: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0,
    textTransform: "uppercase",
    marginLeft: 4,
    marginBottom: 8,
  },
  dayGroup: {
    marginBottom: 12,
  },
  dayGroupTitle: {
    fontSize: 14,
    fontWeight: "800",
    marginLeft: 4,
    marginBottom: 8,
  },
  lessonOptionCard: {
    minHeight: 70,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  lessonOptionNumber: {
    width: 54,
    height: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  lessonOptionNumberText: {
    fontSize: 19,
    lineHeight: 21,
    fontWeight: "900",
  },
  lessonOptionNumberLabel: {
    fontSize: 9,
    lineHeight: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    marginTop: 1,
  },
  lessonOptionTimeRow: {
    minHeight: 26,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  lessonOptionTimeTitle: {
    flexShrink: 1,
    fontSize: 18,
    lineHeight: 23,
    fontWeight: "900",
  },
  lessonOptionMeta: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "800",
    marginTop: 3,
  },
  lessonOptionBody: {
    flex: 1,
    minWidth: 0,
  },
  lessonPickerEmpty: {
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 42,
  },
  lessonPickerEmptyTitle: {
    fontSize: 17,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 6,
  },
  lessonPickerEmptyText: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
});
