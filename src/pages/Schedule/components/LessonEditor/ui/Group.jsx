import React, { useState } from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Plus, ArrowsCounterClockwise, CaretDown } from "phosphor-react-native";
import IconButton from "../../../../../components/ui/IconButton";
import SettingsGroup from "../../../../../components/ui/SettingsKit/SettingsGroup";
import TabSwitcher from "../../../../../components/ui/TabSwitcher";
import { CONTROL_HEIGHT, RADIUS } from "../../../../../config/uiTokens";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";

export default function Group({ title, children, onAdd, onReset, actionLabel, onAction, themeColors, showScopeToggle, scope, onScopeChange }) {
  const { lang } = useScheduleData();
  const [scopeOpen, setScopeOpen] = useState(false);
  return (
    <SettingsGroup title={title} themeColors={themeColors} headerRight={
        <View style={styles.actions}>
          {showScopeToggle && <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${title}: ${t(scope === 'local' ? 'schedule.lesson_editor.scope_local' : 'schedule.lesson_editor.scope_global', lang)}`}
            accessibilityState={{ expanded: scopeOpen }} aria-expanded={scopeOpen}
            onPress={() => setScopeOpen(value => !value)}
            style={({ pressed }) => [styles.scopeButton, { backgroundColor: pressed || scopeOpen ? themeColors.backgroundColor2 : 'transparent' }]}
          >
            <Text style={[styles.scopeText, { color: themeColors.accentTextColor }]}>{t(scope === 'local' ? 'schedule.lesson_editor.scope_local' : 'schedule.lesson_editor.scope_global', lang)}</Text>
            <CaretDown size={14} color={themeColors.accentTextColor} />
          </Pressable>}
          {onAction && actionLabel && <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${actionLabel}: ${title}`}
            onPress={onAction}
            style={({ pressed }) => [styles.scopeButton, { backgroundColor: pressed ? themeColors.backgroundColor2 : 'transparent' }]}
          >
            <Text style={[styles.scopeText, { color: themeColors.accentTextColor }]}>{actionLabel}</Text>
          </Pressable>}
          {onAdd && <IconButton
            icon={Plus}
            variant="tinted"
            themeColors={themeColors}
            accessibilityLabel={`${t('common.add', lang)}: ${title}`}
            onPress={onAdd}
          />}
          {!onAdd && onReset && <IconButton
            icon={ArrowsCounterClockwise}
            iconColor={themeColors.textColor2}
            themeColors={themeColors}
            accessibilityLabel={`${t('common.reset', lang)}: ${title}`}
            onPress={onReset}
          />}
        </View>
      }>
      {showScopeToggle && scopeOpen && <View style={styles.scopePanel}>
        <TabSwitcher
          tabs={[{ id: 'global', label: t('schedule.lesson_editor.scope_global', lang) }, { id: 'local', label: t('schedule.lesson_editor.scope_local', lang) }]}
          activeTab={scope}
          onTabPress={onScopeChange}
          themeColors={themeColors}
        />
        <Text style={[styles.help, { color: themeColors.textColor2 }]}>{t(scope === 'local' ? 'schedule.lesson_editor.scope_local_help' : 'schedule.lesson_editor.scope_global_help', lang)}</Text>
      </View>}
      {children}
    </SettingsGroup>
  );
}
const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  scopeButton: { minHeight: CONTROL_HEIGHT.md, paddingHorizontal: 8, borderRadius: RADIUS.control, flexDirection: 'row', alignItems: 'center', gap: 6 },
  scopeText: { fontSize: 12, fontWeight: '600' },
  scopePanel: { padding: 16 },
  help: { fontSize: 13, lineHeight: 19 },
});
