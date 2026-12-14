import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  View, Text, TouchableOpacity, StyleSheet,
  Keyboard, Platform, useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { CaretRight, DownloadSimple, FileArrowUp } from "phosphor-react-native";
import { useScheduleActions, useScheduleData } from "../../context/ScheduleProvider";
import useCoarsePointer from "../../hooks/useCoarsePointer";
import { fetchSharedSchedule, getSharedScheduleErrorKey, MIN_SHARE_CODE_LENGTH } from "../../services/shareService";
import { sanitizeImportedSchedule } from "../../utils/scheduleValidation";
import { getScheduleCopyName } from "../../utils/scheduleDisplay";
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from "../../config/layoutMetrics";
import useAppTheme from "../../hooks/useAppTheme";
import { t } from "../../utils/i18n";
import BottomSheet, { SheetScrollView } from "../ui/BottomSheet";
import AppButton from "../ui/AppButton";
import CloseButton from "../ui/CloseButton";
import AppTextInput from "../ui/AppTextInput";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { triggerHaptic } from "../../utils/haptics";
import SharedSchedulePreview from "../schedule/SharedSchedulePreview";
import ScheduleCodeReveal from "../schedule/ScheduleCodeReveal";

const MAX_IMPORT_FILE_BYTES = 8 * 1024 * 1024;
const FORM_DIALOG_HEIGHT = 470;

export default function ImportScheduleModal({ visible, onClose, initialCode = "" }) {
  const { lang, schedules = [] } = useScheduleData();
  const { addSchedule } = useScheduleActions();
  const { usesDialogs } = useBottomSheetPresentation();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors: themeColors } = useAppTheme();

  const [code, setCode] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [fileError, setFileError] = useState(null);
  const [previewData, setPreviewData] = useState(null);
  const [fileOver, setFileOver] = useState(false);
  const coarsePointer = useCoarsePointer();
  const canDropFile = Platform.OS === "web" && !coarsePointer;
  const importFileLabel = t(canDropFile ? "share.import_file_drop" : "share.import_file", lang);
  const codeInput = useRef(null);
  const codeErrorId = useId();
  const lastAutoFetchedCodeRef = useRef("");
  const requestIdRef = useRef(0);
  const importingRef = useRef(false);
  const importCopyRef = useRef(null);
  const importName = previewData && (importCopyRef.current?.preview === previewData
    ? importCopyRef.current.schedule.name
    : getScheduleCopyName({ name: previewData.scheduleName }, schedules, lang, { keepOriginalName: true }));

  useEffect(() => {
    importingRef.current = false;
    importCopyRef.current = null;
    if (!visible) {
      requestIdRef.current += 1;
      setLoading(false);
      setCode('');
      setError(null);
      setFileError(null);
      setPreviewData(null);
      setFileOver(false);
    }
    return () => { requestIdRef.current += 1; };
  }, [visible]);

  const fetchSchedulePreview = useCallback(async (rawCode, options = {}) => {
    const nextCode = String(rawCode || "").trim();
    if (!nextCode) {
      triggerHaptic("warning");
      return;
    }
    setLoading(true);
    const requestId = ++requestIdRef.current;
    setError(null);
    try {
      const data = await fetchSharedSchedule(nextCode);
      if (requestId !== requestIdRef.current) return;
      // The keyboard goes only once there is a preview; after a failed search the code stays ready to fix.
      if (options.dismissKeyboard !== false) Keyboard.dismiss();
      setPreviewData(data);
      triggerHaptic("success");
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      triggerHaptic("error");
      setError(t(getSharedScheduleErrorKey(err), lang));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [lang]);
  useEffect(() => {
    if (visible && initialCode) {
      const normalizedInitialCode = initialCode.toUpperCase();
      setCode(normalizedInitialCode);
      if (lastAutoFetchedCodeRef.current !== normalizedInitialCode) {
        setError(null);
        setPreviewData(null);
        lastAutoFetchedCodeRef.current = normalizedInitialCode;
        fetchSchedulePreview(normalizedInitialCode, { dismissKeyboard: false });
      }
    } else if (!visible) {
      lastAutoFetchedCodeRef.current = "";
    }
  }, [visible, initialCode, fetchSchedulePreview]);

  // A failed search hands the field back, so the code can be corrected right away.
  useEffect(() => {
    if (visible && error && !previewData) codeInput.current?.focus();
  }, [visible, error, previewData]);

  const handleFetch = () => {
    if (loading) return;
    if (code.trim().length < MIN_SHARE_CODE_LENGTH) {
      triggerHaptic("warning");
      setError(t("share.code_too_short", lang, { count: MIN_SHARE_CODE_LENGTH }));
      return;
    }
    fetchSchedulePreview(code);
  };

  const readFile = async (file) => {
    if (!file) return;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    setFileError(null);
    try {
      const fileSize = typeof file.size === "number" ? file.size : Number.NaN;
      if (!Number.isFinite(fileSize) || fileSize < 0) throw new Error("file_invalid");
      if (fileSize > MAX_IMPORT_FILE_BYTES) throw new Error("file_size");
      const input = JSON.parse(await file.text());
      const scheduleData = sanitizeImportedSchedule(input);
      if (requestId !== requestIdRef.current) return;
      setPreviewData({ scheduleName: scheduleData.name, scheduleData, fromFile: true, isBackup: input.planitBackupVersion === 1 });
      triggerHaptic("success");
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      triggerHaptic("error");
      setFileError(t(err.message === "file_size" ? "share.import_file_size" : "share.import_file_invalid", lang));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  };

  const handleImport = async () => {
    if (!previewData || importingRef.current) return;
    importingRef.current = true;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      if (importCopyRef.current?.preview !== previewData) {
        const schedule = previewData.fromFile ? previewData.scheduleData : sanitizeImportedSchedule(previewData.scheduleData);
        importCopyRef.current = { preview: previewData, schedule: { ...schedule, name: importName } };
      }
      await addSchedule(importCopyRef.current.schedule, { persistLocally: true, select: true });
      if (requestId !== requestIdRef.current) return;
      triggerHaptic("success");
      resetAndClose(false);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      triggerHaptic("error");
      setError(t(err.message === "invalid_shared_schedule" ? "share.error_invalid_schedule" : "share.import_save_failed", lang));
    } finally {
      if (requestId === requestIdRef.current) {
        importingRef.current = false;
        setLoading(false);
      }
    }
  };

  const pickingFileRef = useRef(false);

  const pickFile = async () => {
    if (pickingFileRef.current) return;
    pickingFileRef.current = true;
    const requestId = requestIdRef.current;
    let copiedUri = null;
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain'], copyToCacheDirectory: true });
      const file = !result?.canceled ? result?.assets?.[0] : null;
      copiedUri = typeof file?.uri === 'string' && file.uri ? file.uri : null;
      if (requestId !== requestIdRef.current || !file) return;
      const resolvedSize = typeof file.size === 'number'
        ? file.size
        : (await FileSystem.getInfoAsync(file.uri))?.size;
      await readFile({
        size: resolvedSize,
        text: () => FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.UTF8 }),
      });
    } catch {
      if (requestId === requestIdRef.current) setFileError(t('share.import_file_invalid', lang));
    } finally {
      if (copiedUri) {
        await Promise.resolve(FileSystem.deleteAsync?.(copiedUri, { idempotent: true })).catch(() => {});
      }
      pickingFileRef.current = false;
    }
  };

  const resetAndClose = (withHaptic = true) => {
    requestIdRef.current += 1;
    importingRef.current = false;
    importCopyRef.current = null;
    setLoading(false);
    Keyboard.dismiss();
    if (withHaptic) triggerHaptic("sheetClose");
    setCode("");
    setError(null);
    setFileError(null);
    setPreviewData(null);
    onClose();
  };

  const errorText = (message, id) => message && (
    <Text nativeID={id} accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.errorText, { color: themeColors.dangerColor }]}>{message}</Text>
  );
  const compactDialog = usesDialogs && !previewData;
  const scrollBottomPadding = usesDialogs ? 24 : getSafeBottomPadding(insets.bottom, 24, 16);
  const phoneEntrySizing = getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + 292 + (initialCode ? 0 : 108) + (error || fileError ? 32 : 0) + scrollBottomPadding,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 320,
    initialMaxRatio: 1,
    alwaysExpandable: true,
  });
  const snapPoints = previewData
    ? ["72%", usesDialogs ? "94%" : "100%"]
    : compactDialog
      ? [FORM_DIALOG_HEIGHT]
      : phoneEntrySizing.snapPoints;
  const initialSnapIndex = previewData ? 1 : compactDialog ? 0 : phoneEntrySizing.initialSnapIndex;
  const importing = loading && !!previewData;

  const header = (
    <View style={[styles.header, { borderBottomColor: themeColors.borderColor }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>
        {initialCode ? t("share.open_title", lang) : t("share.import_title", lang)}
      </Text>
      <CloseButton onPress={resetAndClose} disabled={importing} themeColors={themeColors} accessibilityLabel={t('common.close', lang)} />
    </View>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={resetAndClose}
      onRequestClose={importing ? () => {} : undefined}
      closeOnBackdropPress={!importing}
      enablePanDownToClose={!importing}
      snapPoints={snapPoints}
      initialSnapIndex={initialSnapIndex}
      maxWidth={600}
      keyboardBehavior="interactive"
      backgroundColor={themeColors.backgroundColor}
      handleColor={themeColors.textColor3}
      accessibilityLabel={initialCode ? t("share.open_title", lang) : t("share.import_title", lang)}
      closeAccessibilityLabel={t("common.close", lang)}
      testID="import-schedule-sheet"
      header={header}
      floatingHeader={Platform.OS === "ios"}
      // A dialog opens ready for typing; a phone sheet waits for a tap before raising the keyboard.
      initialFocusRef={initialCode ? undefined : codeInput}
    >
            <SheetScrollView
              underHeader
              style={styles.scrollView}
              contentContainerStyle={[styles.content, { paddingBottom: scrollBottomPadding }]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {!previewData ? (
                <>
                  <Text style={[styles.label, { color: themeColors.textColor2 }]}>
                    {t("share.enter_code", lang)}
                  </Text>
                  
                  <View style={styles.inputWrapper}>
                    <AppTextInput
                      ref={codeInput}
                      accessibilityLabel={t('share.enter_code', lang)}
                      aria-invalid={!!error || undefined}
                      aria-describedby={error ? codeErrorId : undefined}
                      editable={!loading}
                      style={[styles.input, { backgroundColor: themeColors.backgroundColor2, color: themeColors.textColor, borderColor: error ? themeColors.dangerColor : themeColors.borderColor }]}
                      value={code}
                      onChangeText={(text) => { setCode(text.toUpperCase()); setError(null); }}
                      autoCapitalize="characters"
                      maxLength={256}
                      autoCorrect={false}
                      spellCheck={false}
                      returnKeyType="search"
                      submitBehavior="submit"
                      blurOnSubmit={false}
                      onSubmitEditing={handleFetch}
                    />
                    {!code && (
                      <View style={styles.codeExample}>
                        <ScheduleCodeReveal decorative color={themeColors.textColor2} fontSize={22} letterSpacing={3} />
                      </View>
                    )}
                  </View>
                  {errorText(error, codeErrorId)}

                  <AppButton
                    variant="primary" size="lg" fullWidth themeColors={themeColors}
                    label={t("share.find_btn", lang)}
                    accessibilityLabel={t('share.find_btn', lang)}
                    loading={loading}
                    disabled={loading}
                    onPress={handleFetch}
                    style={styles.buttonSpacing}
                  />
                  {!initialCode && (
                    <View style={styles.dividerRow}>
                      <View style={[styles.dividerLine, { backgroundColor: themeColors.borderColor }]} />
                      <Text style={[styles.dividerText, { color: themeColors.textColor2 }]}>{t("common.or", lang)}</Text>
                      <View style={[styles.dividerLine, { backgroundColor: themeColors.borderColor }]} />
                    </View>
                  )}
                  {Platform.OS === "web" && !initialCode && React.createElement("div", {
                    "data-planit-field": "true",
                    onDragOver: event => {
                      if (!Array.from(event.dataTransfer.types).includes("Files")) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "copy";
                      setFileOver(true);
                    },
                    onDragLeave: event => {
                      if (!event.currentTarget.contains(event.relatedTarget)) setFileOver(false);
                    },
                    onDrop: event => {
                      event.preventDefault();
                      setFileOver(false);
                      if (!loading) readFile(event.dataTransfer.files[0]);
                    },
                    style: {
                      position: "relative", borderRadius: 16,
                      border: `1px ${canDropFile ? "dashed" : "solid"} ${fileOver ? themeColors.accentColor : themeColors.borderColor}`,
                      backgroundColor: fileOver ? themeColors.accentColorLight : themeColors.backgroundColor2,
                      opacity: loading ? 0.5 : 1,
                    },
                  },
                  React.createElement("input", {
                    type: "file", accept: ".json,application/json", disabled: loading,
                    "aria-label": importFileLabel,
                    style: { position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", zIndex: 1 },
                    onChange: event => {
                      readFile(event.currentTarget.files[0]);
                      event.currentTarget.value = "";
                    },
                  }),
                  <View aria-hidden="true" pointerEvents="none" style={styles.fileButton}>
                    <View style={[styles.fileIcon, { backgroundColor: themeColors.accentSoft }]}>
                      <FileArrowUp size={20} color={themeColors.accentTextColor} weight="bold" />
                    </View>
                    <Text style={[styles.fileText, { color: themeColors.textColor }]}>{importFileLabel}</Text>
                    {!canDropFile && <CaretRight size={18} color={themeColors.textColor2} weight="bold" />}
                  </View>)}
                  {Platform.OS !== 'web' && !initialCode && (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={importFileLabel}
                      onPress={pickFile}
                      disabled={loading}
                      activeOpacity={0.75}
                      style={[
                        styles.fileButton,
                        styles.fileCard,
                        {
                          backgroundColor: themeColors.backgroundColor2,
                          borderColor: themeColors.borderColor,
                          opacity: loading ? 0.5 : 1,
                        },
                      ]}
                    >
                      <View style={[styles.fileIcon, { backgroundColor: themeColors.accentSoft }]}>
                        <FileArrowUp size={20} color={themeColors.accentTextColor} weight="bold" />
                      </View>
                      <Text style={[styles.fileText, { color: themeColors.textColor }]}>{importFileLabel}</Text>
                      <CaretRight size={18} color={themeColors.textColor2} weight="bold" />
                    </TouchableOpacity>
                  )}
                  {errorText(fileError)}
                </>
              ) : (
                <View style={styles.previewContainer}>
                  <View style={[styles.previewCard, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}>
                    <Text style={[styles.previewLabel, { color: themeColors.textColor2 }]}>{t("common.schedule_name", lang)}</Text>
                    <Text style={[styles.previewValue, { color: themeColors.textColor }]}>{importName}</Text>
                    
                    {previewData.ownerName && <>
                      <Text style={[styles.previewLabel, { color: themeColors.textColor2, marginTop: 16 }]}>{t("share.author", lang)}</Text>
                      <Text style={[styles.previewValue, { color: themeColors.textColor }]}>{previewData.ownerName}</Text>
                    </>}
                  </View>

                  <Text style={[styles.previewHint, { color: themeColors.textColor2 }]}>
                    {t(previewData.isBackup ? 'share.format_json_desc' : 'share.preview_hint', lang)}
                    {previewData.isBackup ? ` · ${t('tasks.count', lang, { count: previewData.scheduleData.tasks.length })}` : ''}
                  </Text>
                  <SharedSchedulePreview key={previewData.id || code} schedule={previewData.scheduleData} lang={lang} themeColors={themeColors} />
                  {errorText(error)}
                  <AppButton
                    variant="primary" size="lg" fullWidth themeColors={themeColors}
                    icon={DownloadSimple}
                    label={t("share.add_to_account_btn", lang)}
                    accessibilityLabel={t('share.add_to_account_btn', lang)}
                    loading={importing}
                    onPress={handleImport}
                    style={styles.buttonSpacing}
                  />
                </View>
              )}
            </SheetScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  header: { flexDirection: Platform.OS === "ios" ? "row-reverse" : "row", gap: Platform.OS === "ios" ? 12 : 0,
    justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingBottom: 16, borderBottomWidth: Platform.OS === "ios" ? 0 : StyleSheet.hairlineWidth },
  title: { flex: 1, fontSize: 20, fontWeight: "700" },
  content: { padding: 20, paddingBottom: 40 },
  label: { fontSize: 14, fontWeight: "600", marginBottom: 12, textTransform: "uppercase", letterSpacing: 0.5 },
  inputWrapper: { position: "relative", justifyContent: "center", marginBottom: 8 },
  codeExample: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", pointerEvents: "none" },
  input: { height: 64, borderRadius: 16, borderWidth: 1, paddingHorizontal: 20, fontSize: 22, fontWeight: "800", letterSpacing: 3, textAlign: "center" },
  dividerRow: { flexDirection: "row", alignItems: "center", marginVertical: 20 },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
  dividerText: { marginHorizontal: 14, fontSize: 13, fontWeight: "500" },
  fileButton: { minHeight: 60, paddingHorizontal: 14, paddingVertical: 12, gap: 12, flexDirection: "row", alignItems: "center" },
  fileCard: { borderRadius: 16, borderWidth: 1 },
  fileIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  fileText: { flex: 1, fontSize: 15, fontWeight: "600" },
  errorText: { fontSize: 14, textAlign: "center", marginTop: 8, fontWeight: "600" },
  buttonSpacing: { marginTop: 24 },
  previewContainer: { alignItems: "center" },
  previewHint: { fontSize: 14, lineHeight: 21, marginVertical: 12 },
  previewCard: { width: "100%", padding: 24, borderRadius: 16, borderWidth: 1, marginBottom: 10 },
  previewLabel: { fontSize: 12, textTransform: "uppercase", fontWeight: "700", marginBottom: 6, letterSpacing: 0.5 },
  previewValue: { fontSize: 20, fontWeight: "700" },
});
