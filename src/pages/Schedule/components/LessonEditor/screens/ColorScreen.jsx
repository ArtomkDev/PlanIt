import { orbitEnabled } from '../../../../../config/storeEdition.cjs';
import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import { getClassPicture } from "../../../../../config/classPictures";
import { cleanPattern, DEFAULT_PATTERN, patternKey } from "../../../../../config/classPatterns";
import { getSubjectColorPatch } from "../../../../../utils/scheduleColors";
import PatternEditor from "../ui/PatternEditor";
import PictureGrid from "../ui/PictureGrid";
import ColorGrid from "../ui/ColorGrid";
import GradientGrid from "../ui/GradientGrid";
import TabSwitcher from "../../../../../components/ui/TabSwitcher";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";

export default function LessonEditorSubjectColorScreen({
  split,
  themeColors,
  currentSubject,
  gradients,
  onSelect,
  onDirtyChange,
  onLeavePattern,
  onOpenColorPicker,
  onEditGradient,
  onAddGradient,
  onToggleSavedPattern,
}) {
  const { lang } = useScheduleData();

  const savedPattern = cleanPattern(currentSubject?.pattern);
  const [pattern, setPattern] = useState(savedPattern || DEFAULT_PATTERN);
  const savedPicture = getClassPicture(currentSubject?.picture, orbitEnabled);
  const [activeTab, setActiveTab] = useState(
    savedPattern ? "pattern" : savedPicture ? "picture" : currentSubject?.typeColor === "gradient" ? "gradient" : "color"
  );

  const editingPattern = activeTab === "pattern" && patternKey(pattern) !== patternKey(savedPattern || DEFAULT_PATTERN);
  useEffect(() => { onDirtyChange?.(editingPattern); }, [editingPattern, onDirtyChange]);

  const changeTab = tab => {
    if (tab === activeTab) return;
    if (!editingPattern || !onLeavePattern) return setActiveTab(tab);
    onLeavePattern(() => {
      setPattern(savedPattern || DEFAULT_PATTERN);
      setActiveTab(tab);
    });
  };

  const selectBackground = patch => onSelect(currentSubject?.pattern ? { ...patch, pattern: null } : patch);

  const handleSelectColor = (colorKey) => {
    onSelect(getSubjectColorPatch(currentSubject, colorKey));
  };

  const handleSelectGradient = (gradientId) => {
    selectBackground({ colorGradient: gradientId, typeColor: "gradient", ...(currentSubject?.picture && { picture: null }) });
  };

  const tabs = [
    { id: "color", label: t('schedule.lesson_editor.color_tab', lang) },
    { id: "gradient", label: t('schedule.lesson_editor.gradient_tab', lang) },
    { id: "picture", label: t('schedule.lesson_editor.picture_tab', lang) },
    { id: "pattern", label: t('schedule.lesson_editor.pattern_tab', lang) },
  ];

  return (
    <View style={styles.container}>
      <View style={styles.switcherWrapper}>
        {!split && <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{t("schedule.lesson_editor.appearance_hint", lang)}</Text>}
        <TabSwitcher
          size="toolbar"
          tabs={tabs}
          activeTab={activeTab}
          onTabPress={changeTab}
          themeColors={themeColors}
          containerBackgroundColor={themeColors.backgroundColor2}
        />
      </View>

      <View style={styles.content}>
        {activeTab === "pattern" ? (
          <PatternEditor {...{ pattern, setPattern, themeColors, onOpenColorPicker, onToggleSavedPattern }}
            title={currentSubject?.name} onApply={() => onSelect({ pattern, picture: null })} />
        ) : activeTab === "picture" ? (
          <PictureGrid {...{ split, themeColors, currentSubject }} onSelect={selectBackground} />
        ) : activeTab === "color" ? (
          <ColorGrid
            themeColors={themeColors}
            color={currentSubject?.color}
            isColorSelected={!savedPicture && !savedPattern && currentSubject?.typeColor !== "gradient"}
            onSelect={handleSelectColor}
            onOpenColorPicker={(color) => onOpenColorPicker(color, handleSelectColor)}
          />
        ) : (
          <GradientGrid
            themeColors={themeColors}
            gradients={gradients}
            selected={!savedPicture && !savedPattern && currentSubject?.typeColor === "gradient" ? currentSubject?.colorGradient : null}
            onSelect={handleSelectGradient} 
            onEdit={onEditGradient}
            onAddGradient={onAddGradient}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  switcherWrapper: {
    marginHorizontal: 16,
    marginVertical: 12,
  },
  content: { flex: 1, paddingHorizontal: 12 },
  hint: { fontSize: 14, lineHeight: 21, marginBottom: 8 },
});
