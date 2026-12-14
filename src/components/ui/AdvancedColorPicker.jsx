import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import TextInput from './AppTextInput';
import { Check, Palette } from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import tinycolor from "tinycolor2";

import BottomSheet, { SheetScrollView } from "./BottomSheet";
import AppButton from "./AppButton";
import CloseButton from "./CloseButton";
import { IOS_SHEET_HEADER } from "../../config/uiTokens";
import ColorSpectrumPicker from "./ColorSpectrumPicker";
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from "../../config/layoutMetrics";
import { getTextOnAccent } from "../../config/themes";
import useAppTheme from "../../hooks/useAppTheme";
import { useScheduleData } from "../../context/ScheduleProvider";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { useBottomSheetSurface } from "../../context/BottomSheetSurfaceContext";
import { t } from "../../utils/i18n";
import { triggerHaptic } from "../../utils/haptics";

const COLOR_POPOVER_WIDTH = 340;
// A popover's gap to its anchor plus the margin it keeps from the window edge.
const POPOVER_CLEARANCE = 20;
const LIVE_UPDATE_MS = 120;
const LEAVE_CLOSE_MS = 2000;

const normalizeColor = (color) => {
  const parsedColor = tinycolor(color);
  return parsedColor.isValid() ? parsedColor.toHexString() : "#000000";
};

function AdvancedColorPickerContent({
  visible,
  initialColor,
  onSave,
  onChange,
  onClose,
  themeColors,
  lang,
  bottomInset,
  usesDialogs,
  popover,
}) {
  const live = !!onChange;
  const livePopover = popover && live;
  const [currentColor, setCurrentColor] = useState(() => normalizeColor(initialColor));
  const [hexInput, setHexInput] = useState(() => (
    normalizeColor(initialColor).toUpperCase()
  ));
  const initialColorRef = useRef(initialColor);
  initialColorRef.current = initialColor;
  // A live picker hears its own colors back through initialColor (some of them late), so it resyncs only on opening.
  const resyncColor = live ? null : initialColor;

  useEffect(() => {
    if (!visible) return;
    const normalizedColor = normalizeColor(initialColorRef.current);
    const nextHex = normalizedColor.toUpperCase();
    setCurrentColor((previous) => (
      previous === normalizedColor ? previous : normalizedColor
    ));
    setHexInput((previous) => (previous === nextHex ? previous : nextHex));
  }, [visible, resyncColor]);

  const handleHexInputChange = (text) => {
    setHexInput(text);
    if (/^#?[\da-f]{6}$/i.test(text)) {
      const color = normalizeColor(text);
      setCurrentColor(color);
      if (live) onChange(color);
    }
  };

  const handleHexInputBlur = () => {
    const newColor = tinycolor(hexInput);
    if (newColor.isValid()) {
      triggerHaptic("selection");
      const normalizedColor = newColor.toHexString();
      setCurrentColor(normalizedColor);
      setHexInput(normalizedColor.toUpperCase());
      onChange?.(normalizedColor);
    } else {
      triggerHaptic("error");
      setHexInput(currentColor.toUpperCase());
    }
  };
  const contentColor = getTextOnAccent(currentColor);
  const title = t("color_picker.title", lang);

  const handleColorChange = useCallback((nextColor) => {
    setCurrentColor(nextColor);
    setHexInput(nextColor.toUpperCase());
    onChange?.(nextColor);
  }, [onChange]);

  const handleClose = () => {
    triggerHaptic("sheetClose");
    onClose?.();
  };
  const closeRef = useRef(handleClose);
  closeRef.current = handleClose;

  const rootRef = useRef(null);
  const leaveTimer = useRef(null);
  const pointerDown = useRef(false);
  useEffect(() => {
    if (!visible) clearTimeout(leaveTimer.current);
  }, [visible]);

  useEffect(() => {
    if (!livePopover || Platform.OS !== "web" || typeof document === "undefined") return undefined;
    const press = () => { pointerDown.current = true; };
    const release = () => { pointerDown.current = false; };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    if (typeof window !== "undefined") window.addEventListener("blur", release);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
      if (typeof window !== "undefined") window.removeEventListener("blur", release);
      clearTimeout(leaveTimer.current);
    };
  }, [livePopover]);
  const cancelLeaveClose = () => clearTimeout(leaveTimer.current);
  // A pointer that stays away closes the picker, unless it is still dragging a handle or typing a HEX code.
  const scheduleLeaveClose = () => {
    clearTimeout(leaveTimer.current);
    const closeIfIdle = () => {
      const active = document.activeElement;
      const typing = active?.tagName === "INPUT" && rootRef.current?.contains?.(active);
      if (pointerDown.current || typing) leaveTimer.current = setTimeout(closeIfIdle, 500);
      else closeRef.current();
    };
    leaveTimer.current = setTimeout(closeIfIdle, LEAVE_CLOSE_MS);
  };

  const handleSave = () => {
    triggerHaptic("success");
    const parsedInput = tinycolor(hexInput);
    onSave?.(parsedInput.isValid() ? parsedInput.toHexString() : currentColor);
  };

  const header = (
    <View style={styles.header}>
      <View style={[styles.headerIcon, { backgroundColor: themeColors.accentColorLight }]}>
        <Palette size={23} color={themeColors.accentTextColor} weight="bold" />
      </View>
      <View style={styles.headerCopy}>
        <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>{title}</Text>
        <Text style={[styles.subtitle, { color: themeColors.textColor2 }]}>
          {t("color_picker.subtitle", lang)}
        </Text>
      </View>
      <CloseButton
        onPress={handleClose}
        themeColors={themeColors}
        accessibilityLabel={t("common.close", lang)}
        iconSize={20}
        style={Platform.OS !== "ios" && [styles.closeButton, { backgroundColor: themeColors.backgroundColor3 }]}
      />
    </View>
  );

  const actionLabel = t(live ? "common.done" : "color_picker.save", lang);
  const saveButton = (
    <AppButton
      label={actionLabel}
      themeColors={themeColors}
      color={currentColor}
      icon={Check}
      size="lg"
      fullWidth
      style={[styles.saveButton, !usesDialogs && styles.sheetSaveButton]}
      onPress={live ? handleClose : handleSave}
    />
  );

  const { keyboardOpen } = useBottomSheetSurface();
  const [isDraggingColor, setIsDraggingColor] = useState(false);
  useEffect(() => {
    if (!visible) setIsDraggingColor(false);
  }, [visible]);
  const body = (
    <>
      {!popover && <View style={styles.pickerContainer}>{header}</View>}
      <SheetScrollView
        style={usesDialogs ? styles.dialogScrollView : styles.scrollView}
        contentContainerStyle={[
          popover ? styles.popoverContent : styles.pickerContainer,
          livePopover && styles.liveContent,
          !usesDialogs && styles.phoneScrollContent,
        ]}
        scrollEnabled={!isDraggingColor}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={usesDialogs}
      >

        <View
          style={[
            styles.valueCard,
            {
              backgroundColor: themeColors.backgroundColor4,
              borderColor: themeColors.borderColor,
            },
          ]}
        >
          <View style={[styles.colorPreview, { backgroundColor: currentColor }]}>
            <Check size={23} color={contentColor} weight="bold" />
          </View>
          <View style={styles.valueCopy}>
            <Text style={[styles.valueLabel, { color: themeColors.textColor2 }]}>
              {t("color_picker.current_color", lang)}
            </Text>
            <TextInput
              accessibilityLabel={t("color_picker.hex_label", lang)}
              accessibilityHint={t("color_picker.hex_hint", lang)}
              style={[
                styles.hexInput,
                {
                  backgroundColor: themeColors.backgroundColor3,
                  color: themeColors.textColor,
                  borderColor: themeColors.borderColor,
                },
              ]}
              value={hexInput}
              onChangeText={handleHexInputChange}
              onBlur={handleHexInputBlur}
              onSubmitEditing={() => {
                handleHexInputBlur();
                Keyboard.dismiss();
              }}
              maxLength={7}
              selectTextOnFocus
              returnKeyType="done"
              autoCapitalize="characters"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
            />
          </View>
        </View>

        <ColorSpectrumPicker
          color={currentColor}
          onChange={handleColorChange}
          onInteractionChange={setIsDraggingColor}
          themeColors={themeColors}
          lang={lang}
        />
      </SheetScrollView>
      {!livePopover && (
        <View
          style={[
            popover ? styles.popoverFooter : styles.dialogFooter,
            !usesDialogs && {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: themeColors.borderColor,
              paddingTop: 12,
              paddingBottom: keyboardOpen ? 12 : getSafeBottomPadding(bottomInset, 16, 10),
            },
          ]}
        >
          {saveButton}
        </View>
      )}
    </>
  );
  return livePopover ? (
    <View ref={rootRef} style={styles.liveRoot} onMouseEnter={cancelLeaveClose} onMouseLeave={scheduleLeaveClose}>
      {body}
    </View>
  ) : body;
}

// Picker gestures update repeatedly while dragging. Keeping that state below the
// modal shell prevents @gorhom/portal from re-registering the sheet each time.
const AdvancedColorPickerSheet = React.memo(function AdvancedColorPickerSheet({
  visible,
  initialColor,
  onSave,
  onChange,
  onClose,
  themeColors,
  lang,
  bottomInset,
  snapPoints,
  anchorRef,
  popoverPlacement,
}) {
  const title = t("color_picker.title", lang);
  const { usesDialogs } = useBottomSheetPresentation();
  const popover = usesDialogs && !!anchorRef;
  const liveTimer = useRef(null);
  const pendingLiveColor = useRef(null);
  const lastLiveUpdate = useRef(0);
  const flushLiveColor = useCallback(() => {
    clearTimeout(liveTimer.current);
    liveTimer.current = null;
    const color = pendingLiveColor.current;
    if (!color) return;
    pendingLiveColor.current = null;
    lastLiveUpdate.current = Date.now();
    onChange?.(color);
  }, [onChange]);
  // Dragging yields a color per frame; the caller can re-theme the whole app.
  const applyLiveColor = useCallback((color) => {
    pendingLiveColor.current = color;
    const wait = LIVE_UPDATE_MS - (Date.now() - lastLiveUpdate.current);
    if (wait <= 0) flushLiveColor();
    else if (!liveTimer.current) liveTimer.current = setTimeout(flushLiveColor, wait);
  }, [flushLiveColor]);
  const close = useCallback(() => {
    flushLiveColor();
    onClose?.();
  }, [flushLiveColor, onClose]);
  useEffect(() => () => {
    clearTimeout(liveTimer.current);
    liveTimer.current = null;
    pendingLiveColor.current = null;
    lastLiveUpdate.current = 0;
  }, [visible]);

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      snapPoints={snapPoints}
      initialSnapIndex={0}
      maxWidth={620}
      anchorRef={anchorRef}
      // Opened from a settings row, the picker sits before it, so the row, its column and any preview stay in view.
      popoverWidth={COLOR_POPOVER_WIDTH}
      popoverPlacement={popoverPlacement}
      backgroundColor={themeColors.backgroundColor2}
      handleColor={themeColors.textColor3}
      enableContentPanningGesture={false}
      contentStyle={usesDialogs && styles.dialogContent}
      accessibilityLabel={title}
      closeAccessibilityLabel={t("common.close", lang)}
      testID="advanced-color-picker-sheet"
    >
      <AdvancedColorPickerContent
        visible={visible}
        initialColor={initialColor}
        onSave={onSave}
        onChange={onChange ? applyLiveColor : undefined}
        onClose={close}
        themeColors={themeColors}
        lang={lang}
        bottomInset={bottomInset}
        usesDialogs={usesDialogs}
        popover={popover}
      />
    </BottomSheet>
  );
});

// `onChange` previews colors as they change. Without it, the picker calls `onSave` when the user confirms.
export default function AdvancedColorPicker({ visible, initialColor, onSave, onChange, onClose, anchorRef }) {
  const [popoverPlacement, setPopoverPlacement] = useState("start");
  // Opened from a row inside a dialog on the web, the picker takes the free space to the right of the dialog, at the
  // dialog's top edge wherever the row is, so every screen shows it in the same place and it covers neither the dialog
  // nor what the color changes. Without room there it opens before the row.
  const placedAnchorRef = useMemo(() => anchorRef && ({
    current: {
      measureInWindow: (callback) => {
        const node = anchorRef.current;
        if (!node?.measureInWindow) {
          callback(0, 0, 0, 0);
          return;
        }
        node.measureInWindow((x, y, width, height) => {
          const dialog = Platform.OS === "web"
            ? anchorRef.current?.closest?.('[data-planit-settings="true"], [role="dialog"]')?.getBoundingClientRect()
            : null;
          const beside = !!dialog && window.innerWidth - dialog.right >= COLOR_POPOVER_WIDTH + POPOVER_CLEARANCE;
          setPopoverPlacement(beside ? "beside" : "start");
          callback(...(beside ? [dialog.left, dialog.top, dialog.width, 0] : [x, y, width, height]));
        });
      },
    },
  }), [anchorRef]);
  const { lang } = useScheduleData();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors: themeColors } = useAppTheme();
  const { usesDialogs } = useBottomSheetPresentation();
  const snapPoints = useMemo(() => {
    if (usesDialogs) return [Math.min(height * 0.82, 700), Math.min(height * 0.94, 840)];
    return getFittedSheetSnapPoints({
      contentHeight: SHEET_HANDLE_HEIGHT + 616 + getSafeBottomPadding(insets.bottom, 16, 10),
      windowHeight: height,
      topInset: insets.top,
      minHeight: 480,
      initialMaxRatio: 1,
    }).snapPoints;
  }, [height, insets.bottom, insets.top, usesDialogs]);
  const onSaveRef = useRef(onSave);
  const onChangeRef = useRef(onChange);
  const onCloseRef = useRef(onClose);
  onSaveRef.current = onSave;
  onChangeRef.current = onChange;
  onCloseRef.current = onClose;

  const handleSave = useCallback((color) => onSaveRef.current?.(color), []);
  const handleChange = useCallback((color) => onChangeRef.current?.(color), []);
  const handleClose = useCallback(() => onCloseRef.current?.(), []);

  return (
    <AdvancedColorPickerSheet
      visible={visible}
      initialColor={initialColor}
      onSave={handleSave}
      onChange={onChange ? handleChange : undefined}
      onClose={handleClose}
      themeColors={themeColors}
      lang={lang}
      bottomInset={insets.bottom}
      snapPoints={snapPoints}
      anchorRef={placedAnchorRef}
      popoverPlacement={popoverPlacement}
    />
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  phoneScrollContent: { paddingBottom: 16 },
  dialogContent: { flexBasis: "auto", flexShrink: 1, minHeight: 0 },
  dialogScrollView: { flexGrow: 1, flexShrink: 1, minHeight: 0 },
  dialogFooter: { padding: 16 },
  popoverContent: { paddingHorizontal: 6 },
  liveContent: { paddingBottom: 12 },
  liveRoot: { flexShrink: 1, minHeight: 0 },
  popoverFooter: { padding: 6 },
  pickerContainer: {
    paddingHorizontal: 16,
  },
  header: {
    ...(Platform.OS === "ios" ? IOS_SHEET_HEADER.row : { flexDirection: "row" }),
    alignItems: "center",
    marginBottom: 16,
  },
  headerIcon: {
    display: Platform.OS === "ios" ? "none" : "flex",
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 11,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    lineHeight: 27,
    ...(Platform.OS === "ios" ? IOS_SHEET_HEADER.title : { fontSize: 22, fontWeight: "800" }),
  },
  subtitle: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },
  closeButton: { borderRadius: 22, marginLeft: 12 },
  valueCard: {
    minHeight: 78,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 18,
  },
  colorPreview: {
    width: 56,
    height: 56,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  valueCopy: {
    flex: 1,
    minWidth: 0,
  },
  valueLabel: {
    marginBottom: 5,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "700",
  },
  hexInput: {
    width: "100%",
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  saveButton: { minHeight: 52, borderRadius: 16 },
  sheetSaveButton: { marginTop: 16 },
});
