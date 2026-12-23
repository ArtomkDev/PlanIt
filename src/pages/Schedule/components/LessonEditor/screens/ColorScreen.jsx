import React, { useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import { getClassPicture } from "../../../../../config/classPictures";
import { cleanPattern, DEFAULT_PATTERN } from "../../../../../config/classPatterns";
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
  onOpenColorPicker,
  onEditGradient,
  onAddGradient,
  onToggleSavedPattern,
}) {
  const { lang } = useScheduleData();

  const savedPattern = cleanPattern(currentSubject?.pattern);
  const [pattern, setPattern] = useState(savedPattern || DEFAULT_PATTERN);
  const savedPicture = getClassPicture(currentSubject?.picture, true);
  const [activeTab, setActiveTab] = useState(
    savedPattern ? "pattern" : savedPicture ? "picture" : currentSubject?.typeColor === "gradient" ? "gradient" : "color"
  );

  const selectBackground = patch => onSelect(currentSubject?.pattern ? { ...patch, pattern: null } : patch);

  const handleSelectColor = (colorKey) => {
    selectBackground({ color: colorKey, typeColor: "color", ...(currentSubject?.picture && { picture: null }) });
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
      <View style={[styles.switcherWrapper, split && styles.compactWrapper]}>
        <Text style={[styles.hint, split && styles.compactHint, { color: themeColors.textColor2 }]}>{t("schedule.lesson_editor.appearance_hint", lang)}</Text>
        <TabSwitcher
          size={split ? "toolbar" : "default"}
          tabs={tabs}
          activeTab={activeTab}
          onTabPress={setActiveTab}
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
    marginTop: 20,
  },
  compactWrapper: { marginTop: 8, marginBottom: 8 },
  compactHint: { marginBottom: 8 },
  content: { flex: 1, paddingHorizontal: 12 },
  hint: { fontSize: 14, lineHeight: 21, marginBottom: 16 },
});
