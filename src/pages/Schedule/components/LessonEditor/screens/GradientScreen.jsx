import React, { useState, useEffect, useRef, useCallback } from "react";
import { View, Text, StyleSheet } from "react-native";
import { Check, Trash } from "phosphor-react-native";
import AppButton from "../../../../../components/ui/AppButton";
import AppSlider from "../../../../../components/ui/AppSlider";
import { SheetScrollView } from "../../../../../components/ui/BottomSheet";
import ColorSpectrumPicker from "../../../../../components/ui/ColorSpectrumPicker";
import GradientBackground from "../../../../../components/ui/GradientBackground";
import TabSwitcher from "../../../../../components/ui/TabSwitcher";
import { getSafeBottomPadding } from "../../../../../config/layoutMetrics";
import { SPACE } from "../../../../../config/uiTokens";
import { useBottomSheetSurface } from "../../../../../context/BottomSheetSurfaceContext";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";
import { triggerHaptic } from "../../../../../utils/haptics";
import {
  applySoftCardinalMagnet,
  CARDINAL_GRADIENT_ANGLES,
  clampGradientSliderAngle,
  getCardinalSnapTarget,
  GRADIENT_ANGLE_MAX,
  GRADIENT_ANGLE_RELEASE_RADIUS,
  snapGradientAngleOnRelease,
} from "../../../../../utils/gradientAngles";

const ANGLE_ACCESSIBILITY_STEP = 5;

const formatAngleTick = (angle) => `${angle}°`;

const AngleSlider = ({ value, onChange, onInteractionChange, themeColors, accessibilityLabel }) => {
  const snappedTargetRef = useRef(null);

  const resolveAngle = useCallback((rawAngle) => {
    const clamped = clampGradientSliderAngle(rawAngle);
    const snapTarget = getCardinalSnapTarget(clamped);

    if (snapTarget !== null && snappedTargetRef.current !== snapTarget) {
      snappedTargetRef.current = snapTarget;
      triggerHaptic("selection", { key: `gradient-angle-${snapTarget}` });
    } else if (snapTarget === null) {
      snappedTargetRef.current = null;
    }

    return applySoftCardinalMagnet(clamped);
  }, []);

  const resolveReleaseAngle = useCallback((rawAngle) => {
    const clamped = clampGradientSliderAngle(rawAngle);
    const releasedAngle = snapGradientAngleOnRelease(clamped);
    const releaseTarget = getCardinalSnapTarget(clamped, GRADIENT_ANGLE_RELEASE_RADIUS);

    if (releaseTarget !== null && snappedTargetRef.current !== releaseTarget) {
      triggerHaptic("selection", { key: `gradient-angle-${releaseTarget}` });
    }
    snappedTargetRef.current = null;
    return releasedAngle;
  }, []);

  return (
    <AppSlider
      testID="gradient-angle-slider"
      value={clampGradientSliderAngle(value)}
      min={0}
      max={GRADIENT_ANGLE_MAX}
      scaleMax={360}
      step={ANGLE_ACCESSIBILITY_STEP}
      onValueChange={onChange}
      onInteractionChange={onInteractionChange}
      resolveValue={resolveAngle}
      resolveReleaseValue={resolveReleaseAngle}
      ticks={CARDINAL_GRADIENT_ANGLES}
      formatTickLabel={formatAngleTick}
      themeColors={themeColors}
      accessibilityLabel={accessibilityLabel}
      hapticKey="gradient-angle-slider"
    />
  );
};

export default function LessonEditorGradientEditScreen({ themeColors, gradientToEdit, onSave, onDelete, onDirtyChange }) {
  const { lang } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();

  const getInitialColor = (index, fallback) => {
    if (gradientToEdit && gradientToEdit.colors && gradientToEdit.colors[index]) {
      const c = gradientToEdit.colors[index];
      return typeof c === 'string' ? c : c.color || fallback;
    }
    return fallback;
  };

  const initialColor1 = getInitialColor(0, "#4facfe");
  const initialColor2 = getInitialColor(1, "#00f2fe");
  const initialAngle = clampGradientSliderAngle(gradientToEdit?.angle ?? 90);
  const [color1, setColor1] = useState(initialColor1);
  const [color2, setColor2] = useState(initialColor2);
  const [angle, setAngle] = useState(initialAngle);
  const [activeTab, setActiveTab] = useState(0);
  const [isDraggingColor, setIsDraggingColor] = useState(false); 

  useEffect(() => {
    setColor1(initialColor1);
    setColor2(initialColor2);
    setAngle(initialAngle);
  }, [initialAngle, initialColor1, initialColor2]);

  useEffect(() => {
    onDirtyChange?.(color1 !== initialColor1 || color2 !== initialColor2 || angle !== initialAngle);
  }, [angle, color1, color2, initialAngle, initialColor1, initialColor2, onDirtyChange]);

  const handleSave = () => {
    const newGradient = {
      id: gradientToEdit?.id ?? Date.now(),
      type: "linear",
      angle: Math.round(clampGradientSliderAngle(angle)),
      colors: [ { color: color1, position: 0 }, { color: color2, position: 1 } ],
    };
    onSave(newGradient);
  };

  const tabs = [
    { id: 0, label: `${t('schedule.lesson_editor.color_tab', lang)} 1`, colorDot: color1 },
    { id: 1, label: `${t('schedule.lesson_editor.color_tab', lang)} 2`, colorDot: color2 },
  ];

  return <>
    <SheetScrollView
      underHeader
      style={styles.scrollView}
      contentContainerStyle={styles.container}
      scrollEnabled={!isDraggingColor}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.previewContainer}>
        <GradientBackground
          gradient={{
            type: "linear",
            angle,
            colors: [
              { color: color1, position: 0 },
              { color: color2, position: 1 },
            ],
          }}
          style={styles.preview}
        />
      </View>
      <View style={styles.sliderContainer}>
        <View style={styles.sliderHeader}>
          <Text style={[styles.label, { color: themeColors.textColor }]}>
            {t('schedule.lesson_editor.gradient_angle', lang)}
          </Text>
          <Text style={[styles.value, { color: themeColors.accentTextColor }]}>
            {Math.round(clampGradientSliderAngle(angle))}°
          </Text>
        </View>
        <View style={styles.sliderTrackWrapper}>
          <AngleSlider
            value={angle}
            onChange={setAngle}
            onInteractionChange={setIsDraggingColor}
            themeColors={themeColors}
            accessibilityLabel={t('schedule.lesson_editor.gradient_angle', lang)}
          />
        </View>
      </View>

      <TabSwitcher
        tabs={tabs}
        activeTab={activeTab}
        onTabPress={setActiveTab}
        themeColors={themeColors}
        containerBackgroundColor={themeColors.backgroundColor3}
        activeTabBackgroundColor={themeColors.backgroundColor2}
        withShadow={true}
      />

      <ColorSpectrumPicker
        color={activeTab === 0 ? color1 : color2}
        onChange={activeTab === 0 ? setColor1 : setColor2}
        onInteractionChange={setIsDraggingColor}
        themeColors={themeColors}
        lang={lang}
        accessibilityLabelPrefix={tabs[activeTab].label}
        style={styles.colorPicker}
        spectrumStyle={styles.flexibleSpectrum}
      />
      {onDelete && (
        <AppButton
          variant="dangerSoft"
          icon={Trash}
          label={t('schedule.lesson_editor.delete_entity', lang)}
          onPress={onDelete}
          themeColors={themeColors}
          fullWidth
        />
      )}
    </SheetScrollView>
    <View style={[styles.footer, { paddingBottom: getSafeBottomPadding(bottomInset, SPACE.lg, 10) }]}>
      <AppButton
        size="lg"
        icon={Check}
        label={t('schedule.lesson_editor.save_gradient', lang)}
        onPress={handleSave}
        themeColors={themeColors}
        fullWidth
      />
    </View>
  </>;
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  container: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  previewContainer: {
    height: 120,
    borderRadius: 18,
    marginBottom: 18,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 5,
  },
  preview: { flex: 1 },
  sliderContainer: { marginBottom: 18 },
  sliderHeader: {
    minHeight: 24,
    paddingHorizontal: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  label: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "800",
  },
  value: {
    marginLeft: 12,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  sliderTrackWrapper: { paddingHorizontal: 5 },
  colorPicker: {
    flex: 1,
    minHeight: 260,
    marginBottom: 16,
  },
  flexibleSpectrum: {
    flex: 1,
    minHeight: 150,
  },
  footer: { paddingTop: SPACE.md, paddingHorizontal: SPACE.lg },
});
