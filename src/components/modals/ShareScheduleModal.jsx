import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, Share, Platform, Linking, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ShareNetwork, Copy, CheckCircle, FilePdf, FileDoc, Table, ChatText, Check, CalendarBlank,
  Stack, SquaresFour, ListBullets, ListChecks, Translate, SlidersHorizontal, CaretDown, CaretUp, FileArrowDown, ArrowCounterClockwise } from "phosphor-react-native";
import * as Clipboard from "expo-clipboard";
import { useTimeFormat } from "../../context/TimeFormatContext";
import { useScheduleActions, useScheduleData } from "../../context/ScheduleProvider";
import { createSharedSchedule, createSharedScheduleLink, createSharedSchedulePath } from "../../services/shareService";
import { exportSchedule } from "../../services/scheduleExportService";
import { getScheduleExportPreferenceKey, loadScheduleExportPreferences, saveScheduleExportPreferences } from "../../services/scheduleExportPreferences";
import { scheduleFileSharing, createSharedFileProjection, MAX_SHARED_FILES, projectedFileKeys, sharedFileLibrary } from "../../../shared/sharedFileRefs.cjs";
import { generateId } from "../../utils/idGenerator";
import { sanitizeSharedSchedule } from "../../utils/scheduleValidation";
import TabSwitcher from "../ui/TabSwitcher";
import ScheduleAccessSettings from "../schedule/ScheduleAccessSettings";
import AppSwitch from "../ui/AppSwitch";
import SettingsGroup from "../ui/SettingsKit/SettingsGroup";
import SettingsRow from "../ui/SettingsKit/SettingsRow";
import CalendarSheet from "../CalendarSheet/CalendarSheet";
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from "../../config/layoutMetrics";
import useAppTheme from "../../hooks/useAppTheme";
import useAccountProfile from "../../hooks/useAccountProfile";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { SUPPORTED_LANGUAGES, getLocale, t } from "../../utils/i18n";
import { getScheduleWeekNumbers } from "../../utils/scheduleTime";
import { SCHEDULE_EXPORT_DEFAULTS, SCHEDULE_EXPORT_CHOICES, SCHEDULE_EXPORT_CALENDAR_PRESETS,
  getSavedScheduleExportOptions, getScheduleExportCalendarRange, parseScheduleExportRange, buildScheduleWeekCalendar } from "../../utils/scheduleExport";
import BottomSheet, { SheetScrollView } from "../ui/BottomSheet";
import AppButton from "../ui/AppButton";
import { SHEET_HEADER } from "../../config/uiTokens";
import CloseButton from "../ui/CloseButton";
import { CurrentAccountIcon } from "../ui/AccountAvatar";
import SelectionButton from "../ui/SelectionButton";
import { triggerHaptic } from "../../utils/haptics";
import { logCrashlyticsError } from "../../utils/analytics/crashlytics";
import useGuestSignIn from "../../hooks/useGuestSignIn";

const FORMATS = [{ id: "pdf", icon: FilePdf }, { id: "docx", icon: FileDoc }, { id: "xlsx", icon: Table }, { id: "csv", icon: Table }, { id: "ics", icon: CalendarBlank }, { id: "text", icon: ChatText }, { id: 'json', icon: FileArrowDown }];
const LAYOUT_ICONS = { combined: Stack, grid: SquaresFour, agenda: ListBullets };

function ExportChoice({ label, choices, value, onChange, disabled, themeColors, tiles = false, showLabel = true }) {
  return <View style={styles.choiceGroup}>
    {showLabel && <Text style={[styles.label, { color: themeColors.textColor2 }]}>{label}</Text>}
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.choices}>
      {choices.map(({ icon: Icon, ...choice }) => <SelectionButton key={choice.id} accessibilityRole="radio"
        accessibilityLabel={choice.label} accessibilityHint={choice.hint} accessibilityState={{ checked: value === choice.id, disabled }} disabled={disabled}
        aria-checked={value === choice.id} aria-disabled={disabled}
        onPress={() => { onChange(choice.id); triggerHaptic("selection"); }}
        style={[styles.choice, tiles && styles.choiceTile, { backgroundColor: value === choice.id ? themeColors.accentColor : themeColors.backgroundColor2,
          borderColor: value === choice.id ? themeColors.accentColor : themeColors.borderColor, opacity: disabled ? 0.5 : 1 }]}>
        {Icon && <Icon size={28} color={value === choice.id ? themeColors.textOnAccent : themeColors.textColor2} />}
        <Text style={[styles.choiceText, tiles && styles.tileText, { color: value === choice.id ? themeColors.textOnAccent : themeColors.textColor }]}>{choice.label}</Text>
      </SelectionButton>)}
    </View>
  </View>;
}

function ExportSection({ title, icon, value, desc, expanded, onPress, disabled, themeColors, children, rowRef }) {
  const Caret = expanded ? CaretUp : CaretDown;
  return <SettingsGroup themeColors={themeColors}>
    <SettingsRow ref={rowRef} icon={icon} label={title} value={value} valuePosition="below" desc={desc}
      accessibilityState={{ expanded, disabled }} aria-expanded={expanded} aria-disabled={disabled} disabled={disabled} onPress={onPress} themeColors={themeColors} showCaret={false}
      rightContent={<Caret size={18} color={themeColors.textColor2} />} />
    {expanded && <View style={styles.sectionContent}>{children}</View>}
  </SettingsGroup>;
}

export default function ShareScheduleModal({ visible, onClose, scheduleToShare, initialMethod = 'document' }) {
  const signIn = useGuestSignIn();
  const clock = useTimeFormat();
  const { user, lang, schedules, global } = useScheduleData();
  const profile = useAccountProfile();
  const accountName = profile?.uid === user?.uid ? profile?.name : user?.displayName;
  const { saveNow } = useScheduleActions();
  const [allowTasks, setAllowTasks] = useState(false);
  const [fileSharing, setFileSharing] = useState({});
  const [publishedFiles, setPublishedFiles] = useState(false);
  const [fileConsent, setFileConsent] = useState({});
  const [showLiveAuthor, setShowLiveAuthor] = useState(false);
  const [livePolicy, setLivePolicy] = useState({ requireSignIn: true, requireApproval: false });
  const [codePolicy, setCodePolicy] = useState({ requireSignIn: false, requireApproval: false });
  const [confirmStop, setConfirmStop] = useState(false);
  const { usesDialogs } = useBottomSheetPresentation();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors: themeColors } = useAppTheme();
  const [method, setMethod] = useState(initialMethod);
  const policy = method === 'live' ? livePolicy : codePolicy;
  const setPolicy = method === 'live' ? setLivePolicy : setCodePolicy;
  const sharingFiles = scheduleFileSharing.enabled && method !== 'document' && policy.requireApproval && !!fileSharing[method];
  const needsConsent = sharingFiles && !fileConsent[method];
  const toggleFiles = value => {
    setFileSharing(current => ({ ...current, [method]: value }));
    setFileConsent(current => ({ ...current, [method]: false }));
    if (value) setPolicy({ requireSignIn: true, requireApproval: true });
  };
  const canPublishLive = !scheduleToShare?.liveCode && (!user?.uid || schedules?.some(item => item.id === scheduleToShare?.id));
  const [duration, setDuration] = useState("7");
  const [loading, setLoading] = useState(false);
  const [generatedCode, setGeneratedCode] = useState(null);
  const [copied, setCopied] = useState(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [shareTeachers, setShareTeachers] = useState(true);
  const [shareGradients, setShareGradients] = useState(true);
  const [shareLinks, setShareLinks] = useState(true);
  const [shareNotes, setShareNotes] = useState(false);
  const [shareAuthorName, setShareAuthorName] = useState(false);
  const [documentSession, setDocumentSession] = useState(null);
  const [expandedSection, setExpandedSection] = useState(null);
  const [calendarField, setCalendarField] = useState(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const documentSessionRef = useRef(null);
  const formatRowRef = useRef(null);
  const busyRef = useRef(false);
  const sessionRef = useRef(0);
  const copyTimer = useRef(null);
  const shareUrl = generatedCode ? createSharedScheduleLink(generatedCode) : "";
  const preferenceScope = getScheduleExportPreferenceKey(user?.uid, scheduleToShare?.id);
  const preferencesReady = documentSession?.scope === preferenceScope;
  const preferences = preferencesReady ? documentSession.preferences : {};
  const preferencesError = preferencesReady ? documentSession.error : null;

  useEffect(() => {
    sessionRef.current += 1;
    if (!visible) return undefined;
    setGeneratedCode(null);
    setCopied(null);
    setErrorMessage("");
    setSuccessMessage("");
    setMethod(initialMethod);
    setAllowTasks(false);
    setFileSharing({});
    setPublishedFiles(false);
    setFileConsent({});
    setShowLiveAuthor(false);
    setLivePolicy({ requireSignIn: true, requireApproval: false });
    setCodePolicy({ requireSignIn: false, requireApproval: false });
    setConfirmStop(false);
    setDuration("7");
    setShareTeachers(true);
    setShareGradients(true);
    setShareLinks(true);
    setShareNotes(false);
    setShareAuthorName(false);
    setExpandedSection(null);
    setCalendarField(null);
    return () => { sessionRef.current += 1; };
  }, [visible, scheduleToShare?.id, initialMethod, user?.uid]);
  useEffect(() => {
    setDocumentSession(null);
    documentSessionRef.current = null;
    if (!visible) return;
    let active = true;
    const initialize = (preferences, error) => {
      if (!active) return;
      const session = { scope: preferenceScope, preferences, error };
      documentSessionRef.current = session;
      setDocumentSession(session);
    };
    loadScheduleExportPreferences(preferenceScope).then((saved) => {
      initialize({
        ...getSavedScheduleExportOptions(saved),
        ...(FORMATS.some(({ id }) => id === saved?.format) ? { format: saved.format } : {}),
        ...(SUPPORTED_LANGUAGES.some(({ code }) => code === saved?.language) ? { language: saved.language } : {}),
      });
    }).catch((error) => {
      if (!active) return;
      logCrashlyticsError(error, "schedule-export-preferences-load");
      initialize({}, "share.preferences_load_failed");
    });
    return () => { active = false; };
  }, [visible, preferenceScope]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const savePreferences = (preferences) => {
    const session = { scope: preferenceScope, preferences };
    documentSessionRef.current = session;
    setDocumentSession(session);
    saveScheduleExportPreferences(preferenceScope, preferences).catch((error) => {
      logCrashlyticsError(error, "schedule-export-preferences-save");
      setDocumentSession((current) => current === session ? { ...session, error: "share.preferences_save_failed" } : current);
    });
  };
  const updatePreferences = (patch) => {
    if (documentSessionRef.current?.scope !== preferenceScope) return;
    savePreferences({ ...documentSessionRef.current.preferences, ...patch });
  };

  const close = () => {
    if (busyRef.current) return;
    triggerHaptic("sheetClose");
    onClose();
  };

  const openLive = async () => {
    if (!user?.uid) return;
    const session = sessionRef.current;
    setLoading(true);
    busyRef.current = true;
    try {
      const { getLiveShare } = require('../../services/liveScheduleService');
      const existing = await getLiveShare(user.uid, scheduleToShare.id);
      if (session !== sessionRef.current) return;
      setGeneratedCode(existing?.code || null);
      setPublishedFiles(existing?.fileTermsVersion === 1);
      setAllowTasks(existing?.allowTasks === true);
      setShowLiveAuthor(existing?.showAuthor === true);
      if (existing) setLivePolicy({ requireSignIn: existing.requireSignIn !== false, requireApproval: !!existing.requireApproval });
    } catch {
      if (session === sessionRef.current) setErrorMessage(t('common.action_failed', lang));
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!scheduleToShare || busyRef.current || (!generatedCode && needsConsent) || (method === "document" ? !preferencesReady || !!calendarError : !user?.uid)) return;
    const session = sessionRef.current;
    busyRef.current = true;
    setLoading(true);
    setErrorMessage("");
    setSuccessMessage("");
    try {
      if (method === "document") {
        await exportSchedule(scheduleToShare, format, exportLanguage === "auto" ? lang : exportLanguage, {
          ...documentOptions, is24Hour: clock.is24Hour, includeWeekCalendar: calendarAvailable && documentOptions.includeWeekCalendar,
          selectedWeeks, authorName: accountName,
        });
        if (session !== sessionRef.current) return;
        if (Platform.OS === "web" && format === "pdf") setSuccessMessage(t("share.pdf_download_ready", lang));
      } else if (method === 'live') {
        const { changeLiveSchedule } = require('../../services/liveScheduleService');
        if (!generatedCode && !await saveNow()) throw new Error('sync_required');
        if (session !== sessionRef.current) return;
        const result = await changeLiveSchedule(user.uid, {
          action: generatedCode ? 'stop' : 'publish', scheduleId: scheduleToShare.id, code: generatedCode, allowTasks,
          showAuthor: showLiveAuthor && !!accountName, ...livePolicy,
          ...(sharingFiles && { fileTermsVersion: 1 }),
        });
        if (session !== sessionRef.current) return;
        setConfirmStop(false);
        setGeneratedCode(result.code || null);
        setPublishedFiles(result.fileTermsVersion === 1);
        setAllowTasks(result.allowTasks === true);
        setShowLiveAuthor(result.showAuthor === true);
        setLivePolicy({ requireSignIn: result.requireSignIn !== false, requireApproval: !!result.requireApproval });
      } else {
        if (sharingFiles && !await saveNow()) throw new Error('sync_required');
        if (session !== sessionRef.current) return;
        const projection = sharingFiles
          ? createSharedFileProjection(sharedFileLibrary(global, user.uid), generateId) : null;
        const snapshot = sanitizeSharedSchedule(scheduleToShare, {
          shareTeachers, shareGradients, shareLinks, shareNotes, shareAuthorName,
          projectFiles: projection?.projectFiles,
        });
        const fileRefs = projection && [...projectedFileKeys(snapshot)].map(key => ({
          key, storagePath: projection.selected.get(key).storagePath,
        }));
        if (projection && !fileRefs.length) throw new Error('no_shared_files');
        if (fileRefs?.length > MAX_SHARED_FILES) throw new Error('too_many_shared_files');
        const code = await createSharedSchedule(user, snapshot, Number(duration), {
          ...codePolicy, showAuthor: shareAuthorName && !!accountName,
          ...(fileRefs && { fileRefs, fileTermsVersion: 1 }),
        });
        if (session !== sessionRef.current) return;
        setGeneratedCode(code);
        setPublishedFiles(!!fileRefs?.length);
      }
      triggerHaptic("success");
    } catch (error) {
      if (session !== sessionRef.current) return;
      if (["no_shared_files", "too_many_shared_files", "sync_required"].includes(error.message)) {
        setErrorMessage(t("share." + error.message, lang));
        return;
      }
      const emptyCalendar = error.message === "no_calendar_classes";
      if (!emptyCalendar) logCrashlyticsError(error, method === "document" ? "schedule-export" : "schedule-share");
      if (session !== sessionRef.current) return;
      triggerHaptic("error");
      setErrorMessage(t(emptyCalendar ? "share.calendar_empty" : method === "document" ? "share.export_failed" : "common.action_failed", lang));
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  };

  const handleCopy = async value => {
    try {
      if (await Clipboard.setStringAsync(value) === false) throw new Error('clipboard_unavailable');
      setCopied(value);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 2000);
      triggerHaptic("success");
    } catch (error) { setErrorMessage(t("common.action_failed", lang)); }
  };
  const handleShare = async () => {
    try { await Share.share({ message: t("share.share_message", lang) + ": " + shareUrl, url: shareUrl }); }
    catch (error) { setErrorMessage(t("common.action_failed", lang)); }
  };

  const optionRow = (label, value, setter, details = {}) => {
    const toggle = () => { setter(!value); triggerHaptic(value ? "toggleOff" : "toggleOn"); };
    return (
      <SettingsRow key={label} label={t(label, lang)} {...details} themeColors={themeColors} showCaret={false}
        disabled={loading} accessibilityRole="switch" accessibilityState={{ checked: value, disabled: loading }} aria-checked={value} aria-disabled={loading} skipHaptic
        onPress={toggle} rightContentPointerEvents="none"
        rightContent={<AppSwitch interactive={false} value={value} onValueChange={toggle} disabled={loading} themeColors={themeColors} />}
      />
    );
  };
  const authorOption = { icon: CurrentAccountIcon, iconBgColor: "transparent" };
  const sectionProps = (id) => ({ expanded: expandedSection === id, onPress: () => setExpandedSection(previous => previous === id ? null : id),
    disabled: loading, themeColors });
  const updateDocumentOption = (key, value) => updatePreferences({ [key]: value });
  const choice = (key) => <ExportChoice label={t("share." + key, lang)} choices={SCHEDULE_EXPORT_CHOICES[key].map((id) => ({ id, label: t("share." + key + "_" + id, lang) }))}
    value={documentOptions[key]} onChange={(value) => updateDocumentOption(key, value)} disabled={loading} themeColors={themeColors} />;
  const documentOptionRow = (label, key, details) => optionRow("share." + label, documentOptions[key], (value) => updateDocumentOption(key, value), details);
  const weeks = getScheduleWeekNumbers(scheduleToShare?.repeat);
  const cycle = weeks.length > 1;
  const matchingWeeks = weeks.filter(week => preferences.selectedWeeks?.includes(week));
  const selectedWeeks = matchingWeeks.length && matchingWeeks.length < weeks.length ? matchingWeeks : undefined;
  const activeWeeks = selectedWeeks || weeks;
  const format = preferences.format || "pdf";
  const exportLanguage = preferences.language || "auto";
  const calendarPreset = preferences.calendarPreset || "16";
  const calendarFile = preferencesReady && method === "document" && format === "ics";
  const defaultRange = getScheduleExportCalendarRange(scheduleToShare, Number(calendarPreset) || 16, preferences.calendarFrom, calendarFile);
  const documentOptions = { ...SCHEDULE_EXPORT_DEFAULTS, includeWeekCalendar: cycle,
    ...preferences, calendarFrom: defaultRange.calendarFrom, calendarTo: preferences.calendarTo || defaultRange.calendarTo };
  if (!cycle && documentOptions.layout === "combined") documentOptions.layout = "grid";
  const styledDocument = format === "pdf" || format === "docx";
  const formattedFile = styledDocument || format === "xlsx";
  const spreadsheet = format === "xlsx" || format === "csv";
  const backup = method === 'document' && format === 'json';
  const textAction = Platform.OS === 'web' ? 'share.save_text' : 'share.send_text';
  const fileAction = backup ? 'share.save_backup' : format === 'text' ? textAction : 'share.create_file';
  const actionLabel = t(loading ? 'share.preparing' : method === 'live' ? 'share.publish_live' : method === 'code' ? 'share.generate_btn' : fileAction, lang, { format: format.toUpperCase() });
  const calendarAvailable = preferencesReady && cycle && method === "document" && formattedFile;
  let calendarPreview = null;
  let calendarError = "";
  if (calendarFile || (calendarAvailable && documentOptions.includeWeekCalendar)) {
    try {
      if (calendarFile) parseScheduleExportRange(scheduleToShare, documentOptions);
      else calendarPreview = buildScheduleWeekCalendar(scheduleToShare, lang, documentOptions);
    } catch (error) {
      calendarError = t(error.message !== "week_calendar_missing_anchor" ? "share.week_calendar_invalid_range"
        : calendarFile ? "share.calendar_missing_anchor" : "share.week_calendar_missing_anchor", lang);
    }
  }
  const calendarDateLabel = value => new Intl.DateTimeFormat(getLocale(lang), { dateStyle: "long" }).format(new Date(`${value}T12:00:00`));
  const selectedFormat = FORMATS.find(item => item.id === format);
  const calendarRangeLabel = calendarAvailable || calendarFile
    ? `${calendarDateLabel(documentOptions.calendarFrom)} — ${calendarDateLabel(documentOptions.calendarTo)}` : "";
  const handleCalendarDate = date => {
    const { calendarFrom } = getScheduleExportCalendarRange(scheduleToShare, undefined, date);
    if (calendarField === "from") updatePreferences({ calendarFrom });
    else updatePreferences({ calendarFrom: documentOptions.calendarFrom, calendarTo: calendarFrom, calendarPreset: "custom" });
    setCalendarField(null);
  };

  const footerBottomPadding = usesDialogs ? 16 : getSafeBottomPadding(insets.bottom, 16, 10);
  const LiveScheduleMembers = visible && generatedCode && user?.uid
    ? require('../schedule/LiveScheduleMembers').default : null;
  const LiveScheduleHistory = visible && canPublishLive && user?.uid && method === 'live' && !generatedCode && !loading
    ? require('../schedule/LiveScheduleHistory').default : null;
  const showShareAction = !generatedCode && (method === "document" || !!user?.uid);
  const showFooter = showShareAction || !!errorMessage || !!successMessage;
  const codeView = !!generatedCode || method !== "document";
  // A floating header lies over the content, whose measured height already leaves room for it.
  const floatHeader = Platform.OS === "ios";
  const measuredHeight = headerHeight && contentHeight && (!showFooter || footerHeight)
    ? (floatHeader ? 0 : SHEET_HANDLE_HEIGHT + headerHeight) + contentHeight + (showFooter ? footerHeight : 0)
    : 0;
  const estimatedHeight = codeView ? SHEET_HANDLE_HEIGHT + (generatedCode ? 450 : 350) + footerBottomPadding : height;
  const phoneShareSizing = getFittedSheetSnapPoints({
    contentHeight: measuredHeight || estimatedHeight,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 340,
    initialMaxRatio: 1,
    alwaysExpandable: codeView,
  });
  const snapPoints = usesDialogs ? ["58%", "92%"] : phoneShareSizing.snapPoints;
  const initialSnapIndex = usesDialogs ? 1 : phoneShareSizing.initialSnapIndex;

  const header = (
    <View style={[styles.header, { borderBottomColor: themeColors.borderColor }]}
      onLayout={usesDialogs ? undefined : event => setHeaderHeight(event.nativeEvent.layout.height)}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>{t("share.modal_title", lang)}</Text>
        <Text style={[styles.subtitle, { color: themeColors.textColor2 }]} numberOfLines={2}>{scheduleToShare?.name}</Text>
      </View>
      <CloseButton onPress={close} themeColors={themeColors} accessibilityLabel={t("common.close", lang)} disabled={loading} />
    </View>
  );

  return (
    <>
    <BottomSheet visible={visible} onClose={close} onRequestClose={loading ? () => {} : undefined}
      closeOnBackdropPress={!loading} enablePanDownToClose={!loading}
      snapPoints={snapPoints} initialSnapIndex={initialSnapIndex} maxWidth={680}
      backgroundColor={themeColors.backgroundColor} handleColor={themeColors.textColor3}
      accessibilityLabel={t("share.modal_title", lang)} closeAccessibilityLabel={t("common.close", lang)} testID="share-schedule-sheet"
      header={header} floatingHeader={floatHeader}>
      <SheetScrollView underHeader style={styles.scrollView}
        onContentSizeChange={usesDialogs ? undefined : (_, nextHeight) => setContentHeight(nextHeight)}
        contentContainerStyle={[
          styles.content,
          generatedCode && !usesDialogs && { paddingBottom: getSafeBottomPadding(insets.bottom, 24, 16) },
        ]}
        keyboardShouldPersistTaps="handled">
        {!generatedCode ? <>
          <View style={styles.methodTabs}>
            <TabSwitcher tabs={[{ id: "document", label: t("share.document_tab", lang) }, { id: "code", label: t("share.code_tab", lang) },
              ...(canPublishLive ? [{ id: 'live', label: t('share.live_tab', lang) }] : [])]}
              activeTab={method} onTabPress={(value) => {
                if (loading || method === value) return;
                setMethod(value);
                if (value === 'live') openLive();
                setExpandedSection(null);
                setCalendarField(null);
                setErrorMessage("");
                setSuccessMessage("");
              }} themeColors={themeColors} />
          </View>
          {method === "document" && preferencesError && <>
            <Text accessibilityRole="alert" style={[styles.error, { color: themeColors.dangerColor }]}>{t(preferencesError, lang)}</Text>
            {preferencesError === "share.preferences_save_failed" && <SettingsGroup themeColors={themeColors}>
              <SettingsRow label={t("share.preferences_retry", lang)} themeColors={themeColors} disabled={loading}
                onPress={() => savePreferences(preferences)} />
            </SettingsGroup>}
          </>}
          {method === "code" && <Text style={[styles.description, { color: themeColors.textColor2 }]}>{t("share.code_hint", lang)}</Text>}
          {method === "document" ? preferencesReady ? <>
            <ExportSection title={t("share.file_format", lang)} icon={selectedFormat.icon} value={t("share.format_" + format, lang)} rowRef={formatRowRef}
              desc={t("share.format_" + format + "_desc", lang)} {...sectionProps("format")}>
              <View accessibilityRole="radiogroup" accessibilityLabel={t("share.file_format", lang)}>
                {FORMATS.map(({ id, icon }) => <SettingsRow key={id} icon={icon} label={t("share.format_" + id, lang)}
                  desc={t("share.format_" + id + "_desc", lang)}
                  onPress={() => {
                    updatePreferences({ format: id });
                    if (Platform.OS === 'web') formatRowRef.current?.focus();
                    setExpandedSection(null);
                    setErrorMessage("");
                    setSuccessMessage("");
                  }}
                  themeColors={themeColors} disabled={loading} showCaret={false}
                  accessibilityRole="radio" accessibilityState={{ checked: format === id, disabled: loading }} aria-checked={format === id} aria-disabled={loading}
                  rightContent={format === id ? <Check size={22} color={themeColors.accentTextColor} weight="bold" /> : null} />)}
              </View>
            </ExportSection>
            {styledDocument && <ExportSection title={t("share.layout", lang)} icon={LAYOUT_ICONS[documentOptions.layout]}
              value={t("share.layout_" + documentOptions.layout, lang)} {...sectionProps("layout")}>
              <ExportChoice label={t("share.layout", lang)} tiles choices={SCHEDULE_EXPORT_CHOICES.layout
                .filter(id => cycle || id !== "combined").map(id => ({
                  id, icon: LAYOUT_ICONS[id], label: t("share.layout_" + id, lang), hint: t("share.layout_" + id + "_hint", lang),
                }))}
                value={documentOptions.layout} onChange={value => updateDocumentOption("layout", value)} disabled={loading} themeColors={themeColors} showLabel={false} />
              <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t("share.layout_" + documentOptions.layout + "_hint", lang)}</Text>
            </ExportSection>}
            {(calendarAvailable || calendarFile) && <>
              <SettingsGroup themeColors={themeColors}>
                {!calendarFile && documentOptionRow("week_calendar_title", "includeWeekCalendar",
                  { icon: CalendarBlank, desc: t("share.week_calendar_toggle_hint", lang) })}
                {(calendarFile || documentOptions.includeWeekCalendar) && <View style={styles.calendarDetails}>
                  <SettingsRow label={t(calendarFile ? "share.calendar_dates" : "share.week_calendar_length", lang)} value={calendarRangeLabel}
                    valuePosition="below" themeColors={themeColors} showCaret={false} disabled={loading} onPress={sectionProps("calendar").onPress}
                    accessibilityState={{ expanded: expandedSection === "calendar", disabled: loading }} aria-expanded={expandedSection === "calendar"} aria-disabled={loading}
                    rightContent={expandedSection === "calendar" ? <CaretUp size={18} color={themeColors.textColor2} /> : <CaretDown size={18} color={themeColors.textColor2} />} />
                  {expandedSection === "calendar" && <View style={styles.sectionContent}>
                    <ExportChoice label={t(calendarFile ? "share.calendar_preset" : "share.week_calendar_preset", lang)} choices={SCHEDULE_EXPORT_CALENDAR_PRESETS.map(id => ({
                      id, label: id === "custom" ? t("share.week_calendar_custom", lang) : t("share.week_calendar_weeks", lang, { count: Number(id) }),
                    }))} value={calendarPreset} onChange={value => updatePreferences({
                      calendarPreset: value, calendarTo: value === "custom" ? documentOptions.calendarTo : null,
                      ...(value === "custom" ? { calendarFrom: documentOptions.calendarFrom } : {}),
                    })} disabled={loading} themeColors={themeColors} />
                    {["from", "to"].map(field => <SettingsRow key={field} label={t("share.week_calendar_" + field, lang)}
                      value={calendarDateLabel(documentOptions[field === "from" ? "calendarFrom" : "calendarTo"])}
                      valuePosition="below" disabled={loading} themeColors={themeColors} onPress={() => setCalendarField(field)} />)}
                    <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t(calendarFile ? "share.calendar_hint" : "share.week_calendar_hint", lang)}</Text>
                    {calendarPreview && <View style={styles.calendarPreview}>
                      {calendarPreview.rows.slice(0, 3).map(row => <View key={row.from} style={[styles.previewRow, { borderBottomColor: themeColors.borderColor }]}>
                        <Text style={[styles.previewWeek, { color: themeColors.accentTextColor }]}>{row.weekTitle}</Text>
                        <Text style={[styles.previewDate, { color: themeColors.textColor2 }]}>{row.period}</Text>
                      </View>)}
                      <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t("share.week_calendar_preview", lang, { count: calendarPreview.rows.length })}</Text>
                    </View>}
                  </View>}
                  {!!calendarError && <Text accessibilityRole="alert" style={[styles.error, styles.calendarError, { color: themeColors.dangerColor }]}>{calendarError}</Text>}
                </View>}
              </SettingsGroup>
            </>}
            {!backup && weeks.length > 1 && <ExportSection title={t("share.export_weeks", lang)} icon={Stack}
              value={activeWeeks.length === weeks.length ? t("share.weeks_all_summary", lang, { count: weeks.length }) : activeWeeks.map(week => t("common.week", lang, { week })).join(", ")}
              {...sectionProps("weeks")}>
              <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t("share.weeks_hint", lang)}</Text>
              <View style={styles.choices}>
                <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: loading }} aria-disabled={loading} disabled={loading}
                  onPress={() => { updatePreferences({ selectedWeeks: null }); triggerHaptic("selection"); }} style={[styles.choice, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}>
                  <Text style={[styles.choiceText, { color: themeColors.textColor }]}>{t("share.all_weeks", lang)}</Text>
                </TouchableOpacity>
                {weeks.map((week) => <SelectionButton key={week}
                  accessibilityLabel={t("common.week", lang, { week })} accessibilityState={{ checked: activeWeeks.includes(week), disabled: loading }} disabled={loading}
                  aria-checked={activeWeeks.includes(week)} aria-disabled={loading}
                  onPress={() => {
                    if (activeWeeks.length === 1 && activeWeeks.includes(week)) return;
                    const next = activeWeeks.includes(week) ? activeWeeks.filter(item => item !== week) : [...activeWeeks, week];
                    updatePreferences({ selectedWeeks: next.length === weeks.length ? null : next });
                    triggerHaptic("selection");
                  }}
                  style={[styles.choice, styles.weekChoice, { backgroundColor: activeWeeks.includes(week) ? themeColors.accentColor : themeColors.backgroundColor2,
                    borderColor: activeWeeks.includes(week) ? themeColors.accentColor : themeColors.borderColor }]}>
                  {activeWeeks.includes(week) && <Check size={16} color={themeColors.textOnAccent} weight="bold" />}
                  <Text style={[styles.choiceText, { color: activeWeeks.includes(week) ? themeColors.textOnAccent : themeColors.textColor }]}>{t("common.week", lang, { week })}</Text>
                </SelectionButton>)}
              </View>
            </ExportSection>}
          </> : <Text accessibilityLiveRegion="polite" style={[styles.description, { color: themeColors.textColor2 }]}>{t("share.preferences_loading", lang)}</Text> : user?.uid && method === 'live' ? <>
            <Text style={[styles.description, { color: themeColors.textColor2 }]}>{t('share.live_publish_hint', lang)}</Text>
            <SettingsGroup themeColors={themeColors}>
              {optionRow('share.allow_tasks', allowTasks, setAllowTasks, { desc: t('share.allow_tasks_hint', lang) })}
              {!!accountName && optionRow('share.include_author_photo', showLiveAuthor, setShowLiveAuthor, authorOption)}
            </SettingsGroup>
          </> : user?.uid ? <>
            <Text style={[styles.label, { color: themeColors.textColor2 }]}>{t("share.select_duration", lang)}</Text>
            <TabSwitcher tabs={["1", "3", "7", "30"].map((id) => ({ id, label: t("share.duration_" + id + "d", lang) }))}
              activeTab={duration} onTabPress={(value) => { if (!loading) setDuration(value); }} themeColors={themeColors} />
          </> : <View style={{ gap: 12 }}>
            <Text style={[styles.description, { color: themeColors.textColor2 }]}>{t("share.code_auth_hint", lang)}</Text>
            <AppButton label={t('settings.layer.sign_in', lang)} themeColors={themeColors} fullWidth disabled={!signIn}
              onPress={() => signIn?.({ shareSchedule: scheduleToShare })} />
            <AppButton variant="ghost" label={t('share.document_tab', lang)} themeColors={themeColors}
              fullWidth onPress={() => setMethod('document')} />
          </View>}

          {user?.uid && method !== 'document' && <>
            <ScheduleAccessSettings {...policy} lang={lang} themeColors={themeColors} disabled={loading}
              onChange={next => {
                if (!next.requireApproval) toggleFiles(false);
                setPolicy(next);
              }} />
            {scheduleFileSharing.enabled && !scheduleToShare?.liveCode && <SettingsGroup themeColors={themeColors}>
              {optionRow('share.include_files', sharingFiles, toggleFiles, {
                desc: t(method === 'live' ? 'share.live_files_hint' : 'share.copy_files_hint', lang),
              })}
              {sharingFiles && optionRow('share.file_consent', !!fileConsent[method],
                value => setFileConsent(current => ({ ...current, [method]: value })),
                { desc: t('share.file_consent_hint', lang) })}
            </SettingsGroup>}
          </>}
          {LiveScheduleHistory && <LiveScheduleHistory key={user.uid + ':' + scheduleToShare.id} owner uid={user.uid}
            scheduleId={scheduleToShare.id} lang={lang} themeColors={themeColors} />}

          {((method === "document" && preferencesReady && !backup) || (method === "code" && user?.uid)) && <>
            <ExportSection title={t(method === "document" ? "share.document_content" : "share.privacy_settings", lang)} icon={ListChecks}
              value={t("share.content_summary", lang)} {...sectionProps("content")}>
              <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t("share.content_hint", lang)}</Text>
              {method === "document" ? <>
                {documentOptionRow("include_teachers", "shareTeachers")}
                {documentOptionRow("include_locations", "shareLocations")}
                {documentOptionRow("include_types", "shareTypes")}
                {documentOptionRow("include_links", "shareLinks")}
                {documentOptionRow("include_notes", "shareNotes")}
                {!calendarFile && documentOptionRow("show_numbers", "showNumbers")}
                {styledDocument && documentOptionRow("show_class_count", "showClassCount")}
                {!spreadsheet && !calendarFile && documentOptionRow("show_empty_days", "showEmptyDays")}
                {format !== "csv" && !calendarFile && documentOptionRow("show_cycle_start", "showCycleStart")}
                {!!accountName && format !== "csv" && !calendarFile && documentOptionRow("include_author", "shareAuthorName")}
              </> : <>
                {optionRow("share.include_teachers", shareTeachers, setShareTeachers)}
                {optionRow("share.include_links", shareLinks, setShareLinks)}
                {optionRow("share.include_notes", shareNotes, setShareNotes)}
                {optionRow("share.include_colors", shareGradients, setShareGradients)}
                {!!accountName && optionRow("share.include_author_photo", shareAuthorName, setShareAuthorName, authorOption)}
              </>}
            </ExportSection>
          </>}
          {method === "document" && preferencesReady && !backup && <>
            {formattedFile && <ExportSection title={t(styledDocument ? "share.appearance" : "share.spreadsheet_appearance", lang)} icon={SlidersHorizontal}
              value={[...(styledDocument ? [t("share.paper_" + documentOptions.paper, lang), t("share.orientation_" + documentOptions.orientation, lang)] : []),
                t("share.color_" + documentOptions.color, lang), t(documentOptions.showBranding ? "share.branding_on" : "share.branding_off", lang)].join(" · ")}
              {...sectionProps("appearance")}>
              {styledDocument && <>
                {choice("paper")}
                {choice("orientation")}
                {choice("margins")}
                {choice("density")}
              </>}
              {choice("color")}
              {documentOptions.shareLinks && choice("linkStyle")}
              {documentOptionRow("show_branding", "showBranding", { desc: t("share.show_branding_hint", lang) })}
            </ExportSection>}
            {format === "csv" && <ExportSection title={t("share.csvSeparator", lang)} icon={Table}
              value={t("share.csvSeparator_" + documentOptions.csvSeparator, lang)} {...sectionProps("csv")}>
              {choice("csvSeparator")}
              <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t("share.csv_hint", lang)}</Text>
            </ExportSection>}
            <ExportSection title={t("share.document_language", lang)} icon={Translate}
              value={SUPPORTED_LANGUAGES.find(item => item.code === (exportLanguage === "auto" ? lang : exportLanguage))?.label}
              {...sectionProps("language")}>
              <ExportChoice label={t("share.document_language", lang)}
                choices={[{ id: "auto", label: t("share.language_auto", lang, { language: SUPPORTED_LANGUAGES.find(item => item.code === lang)?.label || lang }) },
                  ...SUPPORTED_LANGUAGES.map(item => ({ id: item.code, label: item.label }))]}
                value={exportLanguage} onChange={language => updatePreferences({ language })} disabled={loading} themeColors={themeColors} showLabel={false} />
              <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t("share.language_hint", lang)}</Text>
            </ExportSection>
          </>}
          {method === "document" && preferencesReady && <>
            {!preferencesError && <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t("share.preferences_hint", lang)}</Text>}
            {Object.keys(preferences).length > 0 && <SettingsGroup themeColors={themeColors}>
              <SettingsRow label={t("share.preferences_reset", lang)} icon={ArrowCounterClockwise}
                themeColors={themeColors} showCaret={false} disabled={loading} onPress={() => {
                  savePreferences({});
                  setExpandedSection(null);
                  setErrorMessage("");
                  setSuccessMessage("");
                }} />
            </SettingsGroup>}
          </>}
        </> : <View>
          <Text style={[styles.title, { color: themeColors.textColor }]}>{t(method === 'live' ? 'share.live_tab' : 'share.success_title', lang)}</Text>
          <View style={[styles.codeBox, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}>
            <Text selectable style={[styles.sharedCode, { color: themeColors.accentTextColor }]}>{generatedCode}</Text>
            <Text selectable style={[styles.link, { color: themeColors.textColor2 }]}>{shareUrl}</Text>
          </View>
          <Text style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{t(method === 'live' ? (allowTasks ? 'share.live_with_tasks' : 'share.live_classes') : 'share.snapshot_hint', lang)}</Text>
          <TouchableOpacity accessibilityRole="link" accessibilityLabel={t("share.view_link", lang)}
            {...(Platform.OS === "web" ? { href: createSharedSchedulePath(generatedCode), hrefAttrs: { target: "_blank", rel: "noopener noreferrer" } } : {
              onPress: () => {
                close();
                Linking.openURL(`planit://share/${generatedCode}`).catch(() => setErrorMessage(t("common.action_failed", lang)));
              },
            })}
            style={[styles.actionBtn, { backgroundColor: themeColors.backgroundColor2, marginBottom: 12 }]}>
            <Text style={[styles.buttonText, { color: themeColors.accentTextColor }]}>{t("share.view_link", lang)}</Text>
          </TouchableOpacity>
          <View style={styles.actionRow}>
            <AppButton variant="secondary" size="lg" themeColors={themeColors} style={{ flex: 1 }}
              icon={copied === shareUrl ? CheckCircle : Copy} label={t(copied === shareUrl ? "common.copied" : "share.copy_link", lang)}
              onPress={() => handleCopy(shareUrl)} />
            <AppButton variant="primary" size="lg" themeColors={themeColors} style={{ flex: 1 }}
              icon={ShareNetwork} label={t("common.share", lang)} onPress={handleShare} />
          </View>
          {LiveScheduleMembers && <LiveScheduleMembers key={generatedCode} uid={user.uid} scheduleId={method === 'live' ? scheduleToShare.id : undefined}
            code={generatedCode} {...policy} filesEnabled={publishedFiles} lang={lang} themeColors={themeColors} />}
          {method === 'live' && <SettingsGroup themeColors={themeColors}>
            <SettingsRow themeColors={themeColors} showCaret={false} icon={copied === generatedCode ? CheckCircle : Copy}
              label={t(copied === generatedCode ? 'common.copied' : 'share.manager_copy_code', lang)}
              onPress={() => handleCopy(generatedCode)} />
            <SettingsRow themeColors={themeColors} danger showCaret={false} disabled={loading}
              label={t(confirmStop ? 'share.confirm_stop' : 'share.stop_live', lang)}
              desc={confirmStop ? t('share.stop_hint', lang) : undefined}
              onPress={() => confirmStop ? handleCreate() : setConfirmStop(true)} />
            {confirmStop && <SettingsRow themeColors={themeColors} label={t('common.cancel', lang)}
              showCaret={false} disabled={loading} onPress={() => setConfirmStop(false)} />}
          </SettingsGroup>}
        </View>}
      </SheetScrollView>
      {showFooter && <View style={[styles.footer, { borderColor: themeColors.borderColor, paddingBottom: footerBottomPadding }]}
        onLayout={usesDialogs ? undefined : event => setFooterHeight(event.nativeEvent.layout.height)}>
        {!!errorMessage && <Text accessibilityRole="alert" style={[styles.error, { color: themeColors.dangerColor }]}>{errorMessage}</Text>}
        {!!successMessage && <Text accessibilityLiveRegion="polite" style={[styles.fieldHint, { color: themeColors.textColor2 }]}>{successMessage}</Text>}
        {showShareAction && <AppButton variant="primary" size="lg" fullWidth themeColors={themeColors}
          icon={method === "document" ? FileArrowDown : ShareNetwork} loading={loading}
          disabled={loading || needsConsent || (method === "document" && (!preferencesReady || !!calendarError))} onPress={handleCreate}
          label={actionLabel} />}
      </View>}
    </BottomSheet>
    {calendarField && (calendarAvailable || calendarFile) && <CalendarSheet visible={visible} onClose={() => setCalendarField(null)}
      currentDate={new Date(`${documentOptions[calendarField === "from" ? "calendarFrom" : "calendarTo"]}T12:00:00`)}
      customSchedule={scheduleToShare} onDateSelect={handleCalendarDate} />}
    </>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  header: { ...SHEET_HEADER.row, paddingHorizontal: 20, paddingBottom: 12, borderBottomWidth: Platform.OS === "ios" ? 0 : StyleSheet.hairlineWidth },
  heading: { flex: 1 },
  title: { fontSize: 20, fontWeight: "700" },
  subtitle: { fontSize: 14, marginTop: 4 },
  content: { padding: 20, paddingBottom: 24 },
  footer: { borderTopWidth: Platform.OS === "ios" ? 0 : StyleSheet.hairlineWidth, padding: 16 },
  methodTabs: { marginBottom: 16 },
  description: { fontSize: 14, lineHeight: 21, marginBottom: 16 },
  label: { fontSize: 13, fontWeight: "600", marginBottom: 12 },
  choiceGroup: { marginBottom: 12 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderRadius: 12 },
  choiceText: { fontSize: 14, fontWeight: "600", flexShrink: 1 },
  choiceTile: { flex: 1, minWidth: 76, alignItems: "center", gap: 10, paddingHorizontal: 8, paddingVertical: 16, borderRadius: 16 },
  tileText: { textAlign: "center" },
  weekChoice: { flexDirection: "row", alignItems: "center", gap: 6 },
  sectionContent: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  calendarDetails: { paddingBottom: 4 },
  calendarError: { paddingHorizontal: 16 },
  calendarPreview: { gap: 4 },
  previewRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 12, rowGap: 2, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  previewWeek: { fontSize: 13, fontWeight: "600" },
  previewDate: { fontSize: 13, flexShrink: 1 },
  fieldHint: { fontSize: 13, lineHeight: 19, marginBottom: 12 },
  buttonText: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
  error: { fontSize: 14, lineHeight: 21, marginBottom: 12 },
  codeBox: { padding: 20, borderRadius: 16, borderWidth: 1, marginVertical: 20 },
  sharedCode: { fontSize: 17, lineHeight: 24, fontWeight: "700" },
  link: { fontSize: 14, lineHeight: 21, marginTop: 12 },
  actionRow: { flexDirection: "row", gap: 12 },
  actionBtn: { flex: 1, minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", padding: 12, borderRadius: 16, gap: 8 },
});
