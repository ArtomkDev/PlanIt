import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  Linking,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Clock,
  MapPin,
  User,
  Link as LinkIcon,
  ArrowUpRight,
  DownloadSimple,
  CheckSquare,
  Square,
  Plus,
  Paperclip,
  ShareNetwork,
  Trash,
  PencilSimple,
  ArrowsOutCardinal,
  CalendarDots
} from "phosphor-react-native";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { useOptionalDaySchedule } from "../../../context/DayScheduleProvider";
import useAttachmentOpening from "../../../hooks/useAttachmentOpening";
import useLessonDeletion from "../../../hooks/useLessonDeletion";
import themes from "../../../config/themes";
import { getSafeBottomPadding, getSheetUsableHeight, SHEET_HANDLE_HEIGHT } from "../../../config/layoutMetrics";
import CloseButton from "../../../components/ui/CloseButton";
import GradientBackground from "../../../components/ui/GradientBackground";
import { getClassArtwork } from "../../../config/classPictures";
import { ClassPictureBackground } from "../../../components/ClassPicture";
import { getIconComponent } from "../../../config/subjectIcons";
import {
  getContactIconComponent,
  getLinkIconComponent,
  getLinkTypeMeta,
  getTeacherContactTypeMeta,
} from "../../../config/contactTypes";
import { t } from "../../../utils/i18n";
import { resolveStudyBackground } from "../../../utils/studyBackground";
import { formatLessonLocation } from "../../../utils/scheduleDisplay";
import {
  getLinkOpenUrl,
  getTeacherAppearance,
  getTeacherContactOpenUrl,
  normalizeTeacherContacts,
} from "../../../utils/contactData";
import { buildScheduleSlots, getLessonSlotNumber, calculateScheduleWeek, getScheduleDayIndex } from "../../../utils/scheduleTime";
import BottomSheet, { SheetScrollView } from "../../../components/ui/BottomSheet";
import AppButton from "../../../components/ui/AppButton";
import IconButton from "../../../components/ui/IconButton";
import SelectionButton from "../../../components/ui/SelectionButton";
import MorphingLoader from "../../../components/ui/MorphingLoader";
import SidePanel from "../../../components/ui/SidePanel";
import { TYPE } from "../../../config/uiTokens";
import { useAttachmentImagePreview } from "../../../context/AttachmentImagePreviewContext";
import { useAppDialog } from "../../../context/AppDialogContext";
import { triggerHaptic } from "../../../utils/haptics";
import {
  formatAttachmentError,
  formatFileSize,
  getAttachmentShareLabel,
  isImageAttachment,
  openAttachment,
  resolveAttachmentList,
  shareAttachment,
} from "../../../services/attachmentService";
import { colorWithAlpha, getReadableForeground } from "../../../utils/gradientColors";

// Wide windows show the same details in a SidePanel beside the week instead of a sheet. The panel slides in when it
// mounts and keeps the last class while `visible` turns false; `onPanelExited` reports the end of its exit.
export default function LessonViewer(props) {
  const isPanel = props.presentation === "panel";
  const isActive = Boolean(isPanel || props.visible);
  const [stayMounted, setStayMounted] = useState(isActive);

  useEffect(() => {
    if (isActive) {
      setStayMounted(true);
      return undefined;
    }
    const timer = setTimeout(() => setStayMounted(false), 320);
    return () => clearTimeout(timer);
  }, [isActive]);

  if (!props.lesson || (!isActive && !stayMounted)) return null;
  return <LessonViewerContent {...props} />;
}

function LessonViewerContent({
  visible,
  lesson,
  relatedTasks = [],
  sourceSchedule = null,
  sourceDate = null,
  readOnly = false,
  presentation = "sheet",
  panelMode = "docked",
  panelCanFocus = true,
  onPanelExited,
  windowClass,
  onClose,
  onEdit,
  onDeleted,
  onMove,
  onAddTask,
  onToggleTask,
  onGoToLesson,
}) {
  const clock = useTimeFormat();
  const { schedule, global, lang, premiumAppearance } = useScheduleData();
  const daySchedule = useOptionalDaySchedule();
  const insets = useSafeAreaInsets();
  const { openImagePreview } = useAttachmentImagePreview();
  const { openingIds, trackOpening } = useAttachmentOpening();
  const dialog = useAppDialog();
  const deleteLesson = useLessonDeletion(onDeleted);
  const suppressedContactPressRef = useRef(null);
  const { height } = useWindowDimensions();
  const [headerHeight, setHeaderHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const isPanel = presentation === "panel";
  const panelLessonKey = isPanel && lesson ? `${daySchedule?.currentDate?.toDateString()}:${lesson.index}:${lesson.subjectId}` : null;

  if (!lesson) return null;

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const background = resolveStudyBackground(global?.appearance, 'schedule', themeColors.landscape);
  const Background = background ? require('../../../components/StudyBackground').default : null;
  const viewerSchedule = sourceSchedule || schedule;
  const currentDate = sourceDate || daySchedule?.currentDate || new Date();
  const getDayIndex = daySchedule?.getDayIndex || getScheduleDayIndex;
  const calculateCurrentWeek = daySchedule?.calculateCurrentWeek || ((targetDate) => (
    calculateScheduleWeek(viewerSchedule, targetDate)
  ));
  const subjects = Array.isArray(viewerSchedule?.subjects) ? viewerSchedule.subjects : [];
  const teachers = Array.isArray(viewerSchedule?.teachers) ? viewerSchedule.teachers : [];
  const links = Array.isArray(viewerSchedule?.links) ? viewerSchedule.links : [];
  const gradients = Array.isArray(viewerSchedule?.gradients) ? viewerSchedule.gradients : [];

  const subjectId = lesson.subjectId;
  const fullSubject = subjects.find(s => s.id === subjectId) || {};

  const instanceData = lesson.data || {};

  const displayType = String(instanceData.type ?? fullSubject.type ?? "").trim();

  const displayRoom = String(instanceData.room ?? fullSubject.room ?? "").trim();
  const displayBuilding = String(instanceData.building ?? fullSubject.building ?? "").trim();
  const location = formatLessonLocation(displayBuilding, displayRoom, lang);
  const slotNumber = getLessonSlotNumber(instanceData, lesson.timeInfo, buildScheduleSlots(viewerSchedule?.start_time || "08:30", Number(viewerSchedule?.duration) || 45, viewerSchedule?.breaks || [], viewerSchedule?.slotDurations));
  const time = [slotNumber ? t('schedule.lesson_editor.slot_number', lang, { number: slotNumber }) : null,
    clock.range(lesson.timeInfo?.start, lesson.timeInfo?.end),
  ].filter(Boolean).join(' · ');

  const hasLocalTeachers = instanceData.teachers !== undefined;
  const rawTeacherIds = hasLocalTeachers
      ? instanceData.teachers
      : (fullSubject.teachers || (fullSubject.teacher ? [fullSubject.teacher] : []));

  const validTeacherIds = Array.isArray(rawTeacherIds)
      ? rawTeacherIds.filter(id => id && id !== 0 && id !== "0")
      : [];
  const displayTeachers = teachers.filter(t => validTeacherIds.includes(t.id));

  const hasLocalLinks = instanceData.links !== undefined;
  const rawLinkIds = hasLocalLinks ? instanceData.links : (fullSubject.links || []);

  const validLinkIds = Array.isArray(rawLinkIds) ? rawLinkIds : [];
  const displayLinks = links.filter(l => validLinkIds.includes(l.id));
  const hasLocalAttachments = instanceData.attachments !== undefined;
  const rawAttachments = hasLocalAttachments ? instanceData.attachments : fullSubject.attachments;
  const displayAttachments = resolveAttachmentList(rawAttachments, global?.fileLibrary);
  const sharedFileKeys = instanceData.sharedFileKeys ?? fullSubject.sharedFileKeys;
  const SharedScheduleFiles = viewerSchedule?.sharedFileCode && sharedFileKeys?.length
    ? require('../../../components/attachments/SharedScheduleFiles').default : null;
  const headerGradient = fullSubject.typeColor === "gradient" && fullSubject.colorGradient
    ? gradients.find((gradient) => gradient.id === fullSubject.colorGradient) || null
    : null;
  const headerColor = themes.accentColors[fullSubject.color]
    || fullSubject.color
    || themeColors.accentColor;

  const picture = getClassArtwork(fullSubject, premiumAppearance);
  const headerForeground = picture ? picture.foreground || '#ffffff' : getReadableForeground(headerGradient || headerColor);
  const actionForeground = getReadableForeground(themeColors.accentColor);
  const headerControlColor = colorWithAlpha(headerForeground, 0.14);
  const hasPrimaryAction = !!(onAddTask || onGoToLesson);
  const hasFooter = hasPrimaryAction || !!onEdit || !readOnly;
  const maxSheetHeight = getSheetUsableHeight(height, insets.top);
  const measuredHeight = SHEET_HANDLE_HEIGHT + headerHeight + contentHeight + (hasFooter ? footerHeight : 0);
  const sheetHeight = headerHeight && contentHeight && (!hasFooter || footerHeight)
    ? Math.min(maxSheetHeight, Math.max(240, measuredHeight))
    : Math.min(maxSheetHeight, height * 0.72);

  const MainIcon = getIconComponent(fullSubject.icon);

  const handleLinkPress = async (url) => {
    if (!url) return;
    try {
      triggerHaptic("open");
      await Linking.openURL(url);
    } catch {
      triggerHaptic("error");
      dialog.alert({ title: t('common.error', lang), message: `${t('schedule.lesson_viewer.link_error', lang)}${url}` });
    }
  };

  const getContactInteractionKey = (teacher, contact) => (
    `${teacher?.id || ""}:${contact?.id || `${contact?.type || ""}:${contact?.value || ""}`}`
  );

  const handleContactPress = async (teacher, contact) => {
    const interactionKey = getContactInteractionKey(teacher, contact);
    if (suppressedContactPressRef.current === interactionKey) {
      suppressedContactPressRef.current = null;
      return;
    }
    const url = getTeacherContactOpenUrl(contact);
    if (!url) return;
    await handleLinkPress(url);
  };

  const handleTeacherEdit = (teacher, contact = null, suppressNextOpen = false) => {
    if (readOnly || !onEdit) return;
    if (contact && suppressNextOpen) {
      const interactionKey = getContactInteractionKey(teacher, contact);
      suppressedContactPressRef.current = interactionKey;
      setTimeout(() => {
        if (suppressedContactPressRef.current === interactionKey) {
          suppressedContactPressRef.current = null;
        }
      }, 800);
    }
    triggerHaptic("open");
    onClose?.();
    onEdit(
      { ...lesson, subject: fullSubject, data: instanceData },
      {
        type: "teacher",
        teacherId: teacher.id,
        contactId: contact?.id || null,
        contact: contact ? { type: contact.type, value: contact.value } : null,
      },
    );
  };

  const handleAttachmentPress = async (attachment, download = false) => {
    try {
      triggerHaptic("open");
      if (!download && isImageAttachment(attachment)) {
        openImagePreview({
          attachment,
          attachments: displayAttachments,
          themeColors,
          lang,
        });
        return;
      }
      await trackOpening(attachment.id, () => openAttachment(attachment, { download, lang }));
    } catch (error) {
      triggerHaptic("error");
      dialog.alert({ title: t('common.error', lang), message: t('attachments.errors.open_failed', lang) });
    }
  };

  const handleAttachmentShare = async (attachment) => {
    try {
      triggerHaptic("open");
      await trackOpening(attachment.id, () => shareAttachment(attachment));
    } catch (error) {
      triggerHaptic("error");
      dialog.alert({ title: t('common.error', lang), message: formatAttachmentError(error, lang) });
    }
  };

  const handleDelete = async () => {
    if (await deleteLesson(lesson, getDayIndex(currentDate), calculateCurrentWeek(currentDate), currentDate)) onClose();
  };

  const handleClose = () => {
    triggerHaptic("sheetClose");
    onClose?.();
  };

  const subjectName = fullSubject.name || t('common.untitled', lang);
  const subjectIcon = MainIcon && (
    <View style={[styles.subjectIcon, { backgroundColor: headerControlColor }]}>
      <MainIcon size={26} color={headerForeground} weight="regular" />
    </View>
  );
  const editLesson = () => {
    triggerHaptic("open");
    onClose();
    onEdit({ ...lesson, subject: fullSubject, data: instanceData });
  };
  const goToLesson = () => {
    triggerHaptic("open");
    onGoToLesson(lesson);
  };

  const Container = isPanel ? SidePanel : BottomSheet;
  const ContentScroll = isPanel ? ScrollView : SheetScrollView;
  const containerProps = isPanel
    ? {
      visible: visible !== false,
      appear: true,
      onExited: onPanelExited,
      mode: panelMode,
      windowClass,
      themeColors,
      title: subjectName,
      subtitle: displayType,
      headerLeft: subjectIcon,
      headerForeground,
      onClose: handleClose,
      closeAccessibilityLabel: t('common.close', lang),
      closeShortcut: readOnly && !onEdit ? undefined : 'Esc',
      footer: readOnly && !onEdit ? !!onGoToLesson && (
        <AppButton label={t('schedule.lesson_viewer.go_to_lesson', lang)} themeColors={themeColors} onPress={goToLesson}
          style={styles.panelAction} />
      ) : (
        <>
          {!!onEdit && (
            <AppButton label={t('common.edit', lang)} themeColors={themeColors} shortcut="E" onPress={editLesson}
              style={styles.panelAction} />
          )}
          {!readOnly && !!onMove && (
            <AppButton label={t('schedule.lesson_viewer.move', lang)} accessibilityLabel={t('schedule.week_grid.move', lang)}
              variant="secondary" themeColors={themeColors} onPress={onMove} style={styles.panelAction} />
          )}
          {!readOnly && <IconButton icon={Trash} iconWeight="bold" themeColors={themeColors} accessibilityLabel={t('common.delete', lang)}
            onPress={handleDelete} iconColor={themeColors.dangerColor} style={{ backgroundColor: themeColors.dangerSoft }} />}
        </>
      ),
      bottomInset: insets.bottom,
      contentKey: panelLessonKey,
      focusKey: panelLessonKey,
      canFocus: panelCanFocus,
      testID: "lesson-viewer-panel",
    }
    : {
      visible,
      onClose: handleClose,
      snapPoints: [sheetHeight],
      initialSnapIndex: 0,
      maxWidth: 640,
      backgroundColor: themeColors.backgroundColor,
      handleColor: headerForeground,
      closeAccessibilityLabel: t('common.close', lang),
      testID: "lesson-viewer-sheet",
      header: (
        <View
          style={styles.headerContent}
          onLayout={(event) => setHeaderHeight(Math.ceil(event.nativeEvent.layout.height))}
        >
          {subjectIcon}
          <View style={styles.headerTitle}>
            {!!displayType && (
              <Text style={[styles.typeText, { color: headerForeground }]}>{displayType}</Text>
            )}
            <Text
              accessibilityRole="header"
              style={[styles.subjectName, { color: headerForeground }]}
              numberOfLines={3}
            >
              {subjectName}
            </Text>
          </View>
          <CloseButton
            accessibilityLabel={t('common.close', lang)}
            themeColors={themeColors}
            iconSize={22}
            iconColor={Platform.OS === 'ios' ? themeColors.textColor : headerForeground}
            style={Platform.OS !== 'ios' && [styles.closeBtn, { backgroundColor: headerControlColor }]}
            onPress={handleClose}
          />
        </View>
      ),
    };

  return (
    <Container
      {...containerProps}
      headerBackground={(
        picture ? <ClassPictureBackground picture={picture} /> :
        <GradientBackground
          gradient={headerGradient}
          fallbackColor={headerColor}
          style={StyleSheet.absoluteFill}
        />
      )}
      accessibilityLabel={subjectName}
    >
          {Background && <Background {...background} />}
          <ContentScroll
            style={styles.contentScroll}
            contentContainerStyle={[
              styles.scrollContent,
              !hasFooter && { paddingBottom: getSafeBottomPadding(insets.bottom, 20, 16) },
            ]}
            // Only the sheet sizes itself to its content; a panel measuring it would re-render while it slides in.
            onContentSizeChange={isPanel ? undefined : (_, nextHeight) => setContentHeight(Math.ceil(nextHeight))}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {!!fullSubject.fullName && fullSubject.fullName !== fullSubject.name && (
              <Text style={[styles.subjectFullName, { color: themeColors.textColor2 }]}>
                {fullSubject.fullName}
              </Text>
            )}
            {!!(time || location) && (
              <View style={[styles.details, { borderBottomColor: themeColors.borderColor }]}>
                {!!time && (
                  <View style={styles.detailRow}>
                    <Clock size={19} color={themeColors.textColor2} />
                    <Text
                      accessibilityLabel={`${t('schedule.lesson_viewer.time', lang)}: ${time}`}
                      style={[styles.detailText, { color: themeColors.textColor }]}
                    >
                      {time}
                    </Text>
                  </View>
                )}
                {!!location && (
                  <View style={styles.detailRow}>
                    <MapPin size={19} color={themeColors.textColor2} />
                    <Text
                      accessibilityLabel={`${t('common.room', lang)}: ${location}`}
                      style={[styles.detailText, { color: themeColors.textColor }]}
                    >
                      {location}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {displayTeachers.length > 0 && (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
                  {t('schedule.lesson_viewer.teachers', lang)}
                </Text>
                {displayTeachers.map((teacher, index) => {
                  const contacts = normalizeTeacherContacts(teacher, () => "");
                  const appearance = getTeacherAppearance(teacher);
                  const TeacherIcon = getContactIconComponent(appearance.icon, "user") || User;

                  return (
                    <View key={teacher.id || index} style={[styles.rowCard, styles.teacherCard, { backgroundColor: themeColors.backgroundColor2 }]}>
                      <View style={[styles.rowIcon, { backgroundColor: appearance.color + "18", borderColor: themeColors.borderColor, borderWidth: StyleSheet.hairlineWidth }]}>
                        <TeacherIcon size={18} color={appearance.color} weight="bold" />
                      </View>
                      <View style={styles.rowContent}>
                        <Text style={[styles.rowTitle, { color: themeColors.textColor }]}>{teacher.name}</Text>
                        {contacts.length > 0 && (
                          <View style={styles.contactChipWrap}>
                            {contacts.map((contact) => {
                              const meta = getTeacherContactTypeMeta(contact.type);
                              const Icon = getContactIconComponent(contact.icon, contact.type);
                              const label = contact.label || contact.value;
                              const contactKey = contact.id || `${contact.type}-${contact.value}`;
                              const href = Platform.OS === "web" ? getTeacherContactOpenUrl(contact) || undefined : undefined;
                              const opensNewTab = href?.startsWith("http");
                              return (
                                <View
                                  key={contactKey}
                                  style={[styles.contactChip, { backgroundColor: (contact.color || meta.color) + "14", borderColor: (contact.color || meta.color) + "55" }]}
                                >
                                  <TouchableOpacity
                                    accessibilityRole={Platform.OS === "web" && !href ? "button" : "link"}
                                    accessibilityLabel={label}
                                    accessibilityHint={!readOnly && onEdit ? t("schedule.lesson_viewer.contact_long_press_hint", lang) : undefined}
                                    href={href}
                                    hrefAttrs={opensNewTab ? { target: "_blank", rel: "noopener noreferrer" } : undefined}
                                    onPress={href ? undefined : () => handleContactPress(teacher, contact)}
                                    onLongPress={!readOnly && onEdit ? () => handleTeacherEdit(teacher, contact, true) : undefined}
                                    delayLongPress={350}
                                    style={styles.contactOpenButton}
                                  >
                                    <Icon size={14} color={contact.color || meta.color} weight="bold" />
                                    <Text style={[styles.contactChipText, { color: themeColors.textColor }]} numberOfLines={1}>
                                      {label}
                                    </Text>
                                  </TouchableOpacity>
                                  {!readOnly && onEdit ? (
                                    <TouchableOpacity
                                      style={[styles.contactEditButton, { borderLeftColor: (contact.color || meta.color) + "55" }]}
                                      onPress={() => handleTeacherEdit(teacher, contact)}
                                      accessibilityRole="button"
                                      accessibilityLabel={`${t("common.edit", lang)}: ${label}`}
                                    >
                                      <PencilSimple size={15} color={contact.color || meta.color} weight="bold" />
                                    </TouchableOpacity>
                                  ) : null}
                                </View>
                              );
                            })}
                          </View>
                        )}
                      </View>
                      {!readOnly && onEdit ? (
                        <TouchableOpacity
                          style={styles.rowActionButton}
                          onPress={() => handleTeacherEdit(teacher)}
                          accessibilityRole="button"
                          accessibilityLabel={`${t("common.edit", lang)}: ${teacher.name}`}
                        >
                          <PencilSimple size={19} color={themeColors.accentTextColor} weight="bold" />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}

            {displayLinks.length > 0 && (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
                  {t('schedule.lesson_viewer.materials', lang)}
                </Text>
                {displayLinks.map((link, index) => {
                  const meta = getLinkTypeMeta(link.type, link.url);
                  const Icon = getLinkIconComponent(link) || LinkIcon;
                  const color = link.color || meta.color;
                  const openUrl = getLinkOpenUrl(link);
                  const href = Platform.OS === "web" && openUrl ? openUrl : undefined;
                  return (
                    <TouchableOpacity
                      key={link.id || index}
                      accessibilityRole={Platform.OS === "web" && !href ? "button" : "link"}
                      accessibilityLabel={`${link.name || t('common.link', lang)} ${openUrl}`}
                      style={[styles.rowCard, { backgroundColor: themeColors.backgroundColor2 }]}
                      href={href}
                      hrefAttrs={href ? { target: '_blank', rel: 'noopener noreferrer' } : undefined}
                      onPress={href ? undefined : () => handleLinkPress(openUrl)}
                    >
                      <View style={[styles.rowIcon, { backgroundColor: color + "18" }]}>
                        <Icon size={18} color={color} weight="bold" />
                      </View>
                      <View style={styles.rowContent}>
                        <Text style={[styles.rowTitle, { color: themeColors.textColor }]}>
                          {link.name || t('common.link', lang)}
                        </Text>
                        <Text style={[styles.rowSubtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
                          {t(meta.labelKey, lang)} · {link.url}
                        </Text>
                      </View>
                      <ArrowUpRight size={20} color={themeColors.textColor2} weight="regular" />
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {SharedScheduleFiles && <SharedScheduleFiles code={viewerSchedule.sharedFileCode} fileKeys={sharedFileKeys}
              themeColors={themeColors} lang={lang} />}
            {displayAttachments.length > 0 && (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
                  {t('attachments.title', lang)}
                </Text>
                {displayAttachments.map((attachment) => {
                  const opening = openingIds.includes(attachment.id);
                  return <View
                    key={attachment.id}
                    style={[styles.rowCard, { backgroundColor: themeColors.backgroundColor2 }]}
                  >
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityState={{ busy: opening }} aria-busy={opening}
                      accessibilityLabel={`${attachment.name || t('attachments.file', lang)} ${formatFileSize(attachment.size, lang)}`}
                      style={styles.attachmentRowMain}
                      onPress={() => handleAttachmentPress(attachment)}
                      activeOpacity={0.76}
                    >
                      <View style={[styles.rowIcon, { backgroundColor: themeColors.backgroundColor3 }]}>
                        {opening ? <MorphingLoader size={18} color={themeColors.accentTextColor} />
                          : <Paperclip size={18} color={themeColors.accentTextColor} weight="bold" />}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.rowTitle, { color: themeColors.textColor }]} numberOfLines={1}>
                          {attachment.name || t('attachments.file', lang)}
                        </Text>
                        <Text style={[styles.rowSubtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
                          {formatFileSize(attachment.size, lang)}
                        </Text>
                      </View>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleAttachmentPress(attachment, true)}
                      style={styles.rowActionButton}
                      accessibilityRole="button"
                      accessibilityLabel={t('attachments.download', lang)}
                    >
                      <DownloadSimple size={20} color={themeColors.textColor2} weight="bold" />
                    </TouchableOpacity>
                    {Platform.OS === "android" && (
                      <TouchableOpacity
                        onPress={() => handleAttachmentShare(attachment)}
                        style={styles.rowActionButton}
                        accessibilityRole="button"
                        accessibilityLabel={getAttachmentShareLabel(lang)}
                      >
                        <ShareNetwork size={20} color={themeColors.textColor2} weight="bold" />
                      </TouchableOpacity>
                    )}
                    <ArrowUpRight size={20} color={themeColors.textColor2} weight="regular" />
                  </View>;
                })}
              </View>
            )}

            {(relatedTasks.length > 0 || (isPanel && !!onAddTask)) && (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
                  {t('schedule.lesson_viewer.related_tasks', lang)}
                </Text>
                {relatedTasks.map((task, index) => {
                  const completed = !!task.completed;
                  const Icon = completed ? CheckSquare : Square;
                  const title = task.text || t('tasks.empty_text', lang);
                  const canToggle = !!onToggleTask && !!task.id;
                  return (
                    <SelectionButton
                      key={task.id || index}
                      accessibilityLabel={title}
                      accessibilityState={{ checked: completed, disabled: !canToggle }}
                      aria-checked={completed}
                      disabled={!canToggle}
                      onPress={canToggle ? () => onToggleTask(task) : undefined}
                      style={[styles.rowCard, { backgroundColor: themeColors.backgroundColor2 }]}
                    >
                      <View style={[styles.rowIcon, { backgroundColor: themeColors.backgroundColor3 }]}>
                        <Icon size={22} color={completed ? themeColors.accentTextColor : themeColors.textColor2}
                          weight={completed ? "fill" : "regular"} />
                      </View>
                      <Text style={[styles.rowContent, styles.rowTitle, {
                        color: completed ? themeColors.textColor2 : themeColors.textColor,
                        textDecorationLine: completed ? "line-through" : "none",
                      }]}>
                        {title}
                      </Text>
                    </SelectionButton>
                  );
                })}
                {isPanel && !!onAddTask && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t('tasks.add_task', lang)}
                    onPress={() => {
                      triggerHaptic("success");
                      onAddTask(lesson);
                    }}
                    style={[styles.rowCard, styles.addTaskRow, { borderColor: themeColors.borderColor }]}
                  >
                    <View style={[styles.rowIcon, { backgroundColor: themeColors.backgroundColor3 }]}>
                      <Plus size={18} color={themeColors.accentTextColor} weight="bold" />
                    </View>
                    <Text style={[styles.rowTitle, { color: themeColors.accentTextColor }]}>{t('tasks.add_task', lang)}</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

          </ContentScroll>

          {!isPanel && hasFooter && (
          <View
            onLayout={(event) => setFooterHeight(Math.ceil(event.nativeEvent.layout.height))}
            style={[
              styles.footer,
              {
                backgroundColor: themeColors.backgroundColor,
                borderTopColor: themeColors.borderColor,
                paddingBottom: getSafeBottomPadding(insets.bottom, 14, 10),
              },
            ]}
          >
            {!!onAddTask && (
              <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={t('tasks.add_task', lang)}
                  style={[styles.actionButton, styles.addTaskButton, { backgroundColor: themeColors.accentColor }]}
                  onPress={() => {
                    triggerHaptic("success");
                    onAddTask(lesson);
                  }}
              >
                  <Plus size={20} color={actionForeground} style={{marginRight: 8}} weight="bold" />
                  <Text style={[styles.actionButtonText, { color: actionForeground }]}>
                    {t('tasks.add_task', lang)}
                  </Text>
              </TouchableOpacity>
            )}

            {!!onGoToLesson && (
              <TouchableOpacity
                  style={[styles.actionButton, styles.goToLessonButton, { backgroundColor: themeColors.accentColor }]}
                  onPress={goToLesson}
                  accessibilityRole="button"
                  accessibilityLabel={t('schedule.lesson_viewer.go_to_lesson', lang)}
              >
                  <CalendarDots size={20} color={actionForeground} style={{marginRight: 8}} weight="bold" />
                  <Text style={[styles.actionButtonText, { color: actionForeground }]}>
                    {t('schedule.lesson_viewer.go_to_lesson', lang)}
                  </Text>
              </TouchableOpacity>
            )}

            {!!onEdit && (
            <TouchableOpacity
                style={[
                  styles.actionButton,
                  hasPrimaryAction ? styles.secondaryActionButton : null,
                  {
                    backgroundColor: hasPrimaryAction ? themeColors.backgroundColor2 : themeColors.accentColor,
                    borderColor: hasPrimaryAction ? themeColors.borderColor : "transparent",
                  },
                ]}
                onPress={editLesson}
                accessibilityRole="button"
                accessibilityLabel={t('common.edit', lang)}
            >
                <PencilSimple
                  size={20}
                  color={hasPrimaryAction ? themeColors.accentTextColor : actionForeground}
                  style={hasPrimaryAction ? null : { marginRight: 8 }}
                  weight="bold"
                />
                <Text numberOfLines={1} style={[styles.actionButtonText, hasPrimaryAction && styles.secondaryActionText, { color: hasPrimaryAction ? themeColors.textColor : actionForeground }]}>
                  {t('common.edit', lang)}
                </Text>
            </TouchableOpacity>
            )}
            {!readOnly && onMove && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('schedule.week_grid.move', lang)}
                onPress={onMove} style={[styles.actionButton, styles.secondaryActionButton,
                  { backgroundColor: themeColors.backgroundColor2 }]}>
                <ArrowsOutCardinal size={20} color={themeColors.accentTextColor} weight="bold" />
                <Text numberOfLines={1} style={[styles.actionButtonText, styles.secondaryActionText, { color: themeColors.textColor }]}>
                  {t('schedule.lesson_viewer.move', lang)}
                </Text>
              </TouchableOpacity>
            )}
            {/* Delete comes last, away from the main action. */}
            {!readOnly && (
            <TouchableOpacity
                style={[
                  styles.actionButton,
                  hasPrimaryAction ? styles.secondaryActionButton : null,
                  { backgroundColor: themeColors.dangerSoft },
                ]}
                onPress={handleDelete}
                accessibilityRole="button"
                accessibilityLabel={t('common.delete', lang)}
            >
                <Trash size={20} color={themeColors.dangerColor} style={hasPrimaryAction ? null : { marginRight: 8 }} weight="bold" />
                <Text numberOfLines={1} style={[styles.actionButtonText, hasPrimaryAction && styles.secondaryActionText, { color: themeColors.dangerColor }]}>{t('common.delete', lang)}</Text>
            </TouchableOpacity>
            )}
          </View>
          )}
    </Container>
  );
}

const styles = StyleSheet.create({
  headerContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  subjectIcon: {
    width: 44,
    height: 44,
    borderRadius: 13,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: { flex: 1, minWidth: 0, paddingTop: 2 },
  closeBtn: { borderRadius: 22 },
  contentScroll: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
  },
  typeText: {
    ...TYPE.section,
    marginBottom: 4,
  },
  subjectName: {
    fontSize: 23,
    fontWeight: '700',
    lineHeight: 29,
  },
  subjectFullName: {
    fontSize: 15,
    lineHeight: 21,
    marginBottom: 16,
  },
  details: {
    gap: 10,
    paddingBottom: 16,
    marginBottom: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  detailText: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: '500' },
  section: {
    marginBottom: 16,
  },
  sectionTitle: {
    ...TYPE.section,
    marginBottom: 8,
    marginLeft: 2,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    marginBottom: 8,
    gap: 12,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowContent: { flex: 1, minWidth: 0 },
  rowTitle: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
  },
  rowSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  teacherCard: { alignItems: "center" },
  contactChipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  contactChip: { maxWidth: "100%", minHeight: 44, borderRadius: 10, borderWidth: 1, flexDirection: "row", alignItems: "stretch", overflow: "hidden" },
  contactOpenButton: { minHeight: 44, minWidth: 0, flexShrink: 1, paddingLeft: 11, paddingRight: 9, flexDirection: "row", alignItems: "center", gap: 7 },
  contactEditButton: { width: 44, minHeight: 44, borderLeftWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  contactChipText: { flexShrink: 1, fontSize: 12, fontWeight: "700" },
  rowActionButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  attachmentRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  footer: {
    flexDirection: 'row',
    marginTop: 'auto',
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
    flexWrap: 'wrap',
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
  },
  panelAction: { flex: 1 },
  addTaskRow: {
    borderWidth: 1,
    borderStyle: 'dashed',
    backgroundColor: 'transparent',
  },
  // The main action takes its own row so the actions under it keep their names.
  addTaskButton: {
    flexBasis: '100%',
  },
  goToLessonButton: {
    flexBasis: '100%',
  },
  secondaryActionButton: {
    minWidth: 0,
    flexDirection: 'column',
    gap: 2,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  secondaryActionText: {
    fontSize: 13,
  },
  actionButtonText: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '600',
  }
});
