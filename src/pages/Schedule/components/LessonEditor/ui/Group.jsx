import React from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Plus, ArrowsCounterClockwise, CaretDown } from "phosphor-react-native";
import IconButton from "../../../../../components/ui/IconButton";
import SettingsGroup from "../../../../../components/ui/SettingsKit/SettingsGroup";
import { CONTROL_HEIGHT, PRESSED_OPACITY } from "../../../../../config/uiTokens";
import { useAppDialog } from "../../../../../context/AppDialogContext";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";

export default function Group({ title, children, onAdd, onReset, actionLabel, onAction, themeColors, showScopeToggle, scope, onScopeChange }) {
  const { lang } = useScheduleData();
  const dialog = useAppDialog();
  const scopeLabel = t(scope === 'local' ? 'schedule.lesson_editor.scope_local' : 'schedule.lesson_editor.scope_global', lang);
  const chooseScope = async () => {
    const choice = await dialog.choose({
      title,
      options: ['global', 'local'].map(value => ({
        value, primary: value === scope,
        label: t(value === 'local' ? 'schedule.lesson_editor.scope_local' : 'schedule.lesson_editor.scope_global', lang),
      })),
    });
    if (choice && choice !== scope) onScopeChange(choice);
  };
  return (
    <SettingsGroup title={title} themeColors={themeColors} headerRight={
        <View style={styles.actions}>
          {showScopeToggle && <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${title}: ${scopeLabel}`}
            aria-haspopup="dialog"
            onPress={chooseScope}
            style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
          >
            <Text style={[styles.textButtonLabel, { color: themeColors.accentTextColor }]}>{scopeLabel}</Text>
            <CaretDown size={14} weight="bold" color={themeColors.accentTextColor} />
          </Pressable>}
          {onAction && actionLabel && <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${actionLabel}: ${title}`}
            onPress={onAction}
            style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
          >
            <Text style={[styles.textButtonLabel, { color: themeColors.accentTextColor }]}>{actionLabel}</Text>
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
      {children}
    </SettingsGroup>
  );
}
const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  // The header aligns to its bottom edge; the overlap keeps the full touch target while the label lines up with the group title.
  textButton: { minHeight: CONTROL_HEIGHT.md, marginVertical: -12, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 4 },
  textButtonLabel: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: PRESSED_OPACITY },
});
