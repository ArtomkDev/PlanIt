import React, { useState, useEffect, useRef } from "react";
import { View, Text, StyleSheet } from "react-native";
import TextInput from '../../../../../components/ui/AppTextInput';
import { Trash, XCircle, ArrowsCounterClockwise } from "phosphor-react-native";
import AppButton from "../../../../../components/ui/AppButton";
import IconButton from "../../../../../components/ui/IconButton";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";
import { triggerHaptic } from "../../../../../utils/haptics";

import { SheetScrollView } from "../../../../../components/ui/BottomSheet";
import EditorFormActions from "../ui/EditorFormActions";

export default function LessonEditorInputScreen({
  title,
  initialValue,
  placeholder,
  inputPlaceholder,
  onSave,
  requiredMessage,
  onDirtyChange,
  onDelete,
  onReset,
  themeColors,
  saveLabel,
  autoFocusDelayMs = 0,
}) {
  const { lang } = useScheduleData();

  const inputRef = useRef(null);
  const [value, setValue] = useState(initialValue || "");
  const [error, setError] = useState(false);

  useEffect(() => {
    setValue(initialValue || "");
    setError(false);
  }, [initialValue]);

  useEffect(() => {
    onDirtyChange?.(value !== (initialValue || ""));
  }, [initialValue, onDirtyChange, value]);

  useEffect(() => {
    if (!autoFocusDelayMs) return undefined;
    const timer = setTimeout(() => {
      inputRef.current?.focus?.();
    }, autoFocusDelayMs);
    return () => clearTimeout(timer);
  }, [autoFocusDelayMs]);

  const isSubmitDisabled = Boolean(requiredMessage) && !value.trim();

  const handleSave = () => {
    if (requiredMessage && !value.trim()) {
      triggerHaptic("warning");
      setError(true);
      inputRef.current?.focus();
      return;
    }
    triggerHaptic("success");
    onSave?.(value);
  };

  const handleClear = () => {
    triggerHaptic("selection");
    setValue("");
  };

  return (
    <View style={{ flex: 1 }}>
      <SheetScrollView underHeader style={{ flex: 1 }} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {/* The sheet header already names the screen, so the field is labelled by what it holds. */}
      <Text style={[styles.label, { color: themeColors.textColor2 }]}>
        {placeholder || title}
      </Text>

      <View dataSet={{ planitField: "true" }} style={[styles.inputWrapper, { backgroundColor: themeColors.backgroundColor2 }]}>
        <TextInput
          ref={inputRef}
          style={[styles.input, { color: themeColors.textColor }]}
          value={value}
          placeholder={inputPlaceholder}
          placeholderTextColor={themeColors.textColor3 || themeColors.textColor2}
          onChangeText={next => {
            setValue(next);
            if (next.trim()) setError(false);
          }}
          autoFocus={!autoFocusDelayMs}
          returnKeyType="done"
          onSubmitEditing={handleSave}
          accessibilityLabel={placeholder || title}
          accessibilityHint={error ? requiredMessage : undefined}
          aria-invalid={error || undefined}
        />
        {value.length > 0 && (
          <IconButton
            icon={XCircle}
            iconSize={22}
            iconWeight="fill"
            iconColor={themeColors.textColor2}
            themeColors={themeColors}
            onPress={handleClear}
            hitSlop={15}
            accessibilityLabel={t('common.clear', lang)}
          />
        )}
      </View>
      {error && (
        <Text accessibilityRole="alert" style={[styles.error, { color: themeColors.dangerColor }]}>
          {requiredMessage}
        </Text>
      )}

      <View style={styles.footerContainer}>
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
        {onReset && (
          <AppButton
            variant="ghost"
            icon={ArrowsCounterClockwise}
            label={t('schedule.lesson_editor.restore_subject', lang)}
            onPress={onReset}
            themeColors={themeColors}
            fullWidth
          />
        )}
      </View>
      </SheetScrollView>
      {onSave && <EditorFormActions themeColors={themeColors} onSave={handleSave} saveLabel={saveLabel} disabled={isSubmitDisabled} />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 30,
  },
  label: {
    fontSize: 15,

    fontWeight: "600",
    marginBottom: 8,
    marginLeft: 4,
    lineHeight: 22
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    paddingHorizontal: 14,
    marginBottom: 24,
  },
  error: { fontSize: 14, marginLeft: 4, marginTop: -16, marginBottom: 16 },
  input: {
    flex: 1,
    paddingVertical: 14,
    fontSize: 17,
    fontWeight: '500'
  },
  footerContainer: {
    gap: 12
  },
});
