import React, { useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import ColorGrid from "../ui/ColorGrid";
import GradientGrid from "../ui/GradientGrid";
import TabSwitcher from "../../../../../components/ui/TabSwitcher";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";

export default function LessonEditorSubjectColorScreen({
  themeColors,
  currentSubject,
  gradients,
  onSelect,
  onOpenColorPicker,
  onEditGradient,
  onAddGradient,
}) {
  const { lang} = useScheduleData();

  const [activeTab, setActiveTab] = useState(
    currentSubject?.typeColor === "gradient" ? "gradient" : "color"
  );

  const handleSelectColor = (colorKey) => {
    onSelect({ color: colorKey, typeColor: "color" });
  };

  const handleSelectGradient = (gradientId) => {
    onSelect({ colorGradient: gradientId, typeColor: "gradient" });
  };

  const tabs = [
    { id: "color", label: t('schedule.lesson_editor.color_tab', lang) },
    { id: "gradient", label: t('schedule.lesson_editor.gradient_tab', lang) },
  ];

  return (
    <View style={styles.container}>
      <View style={styles.switcherWrapper}>
        <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{t("schedule.lesson_editor.appearance_hint", lang)}</Text>
        <TabSwitcher
          tabs={tabs}
          activeTab={activeTab}
          onTabPress={setActiveTab}
          themeColors={themeColors}
          containerBackgroundColor={themeColors.backgroundColor2}
        />
      </View>

      <View style={styles.content}>
        {activeTab === "color" ? (
          <ColorGrid
            themeColors={themeColors}
            color={currentSubject?.color}
            isColorSelected={currentSubject?.typeColor !== "gradient"}
            onSelect={handleSelectColor}
            onOpenColorPicker={(color) => onOpenColorPicker(color, handleSelectColor)}
          />
        ) : (
          <GradientGrid
            themeColors={themeColors}
            gradients={gradients}
            selected={currentSubject?.typeColor === "gradient" ? currentSubject?.colorGradient : null}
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
  content: { flex: 1, paddingHorizontal: 12 },
  hint: { fontSize: 14, lineHeight: 21, marginBottom: 16 },
});
