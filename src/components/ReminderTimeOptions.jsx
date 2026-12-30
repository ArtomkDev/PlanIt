import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import SelectionButton from './ui/SelectionButton';
import TextInput from './ui/AppTextInput';
import { t } from '../utils/i18n';
import { triggerHaptic } from '../utils/haptics';
import {
  CUSTOM_REMINDER_FALLBACK_MINUTES,
  REMINDER_PRESET_MINUTES,
  clampReminderMinutes,
  getReminderSelectionId,
} from '../utils/reminderSettings';

export default function ReminderTimeOptions({ reminder, autoLabel, onChange, requestAccess, active = true, themeColors, lang }) {
  const [pending, setPending] = useState(false);
  const requestId = useRef(0);
  useEffect(() => {
    if (!active) setPending(false);
    return () => { requestId.current += 1; };
  }, [active]);

  const selection = getReminderSelectionId(reminder, 'auto');
  const [customInput, setCustomInput] = useState(null);
  // Keep the field open while typing a value that passes through a preset, e.g. 5 → 55.
  const editingCustom = customInput !== null && reminder?.minutesBefore === Number(customInput);
  const selectedId = editingCustom ? 'custom' : selection;
  const options = [
    ...(autoLabel ? [{ id: 'auto', label: autoLabel }, { id: 'off', label: t('schedule.reminders.off', lang) }] : []),
    ...REMINDER_PRESET_MINUTES.map(minutes => ({
      id: String(minutes),
      label: String(minutes) + ' ' + t('schedule.main_screen.minutes', lang),
      accessibilityLabel: t('schedule.reminders.before_minutes', lang, { minutes }),
    })),
    { id: 'custom', label: t('common.custom', lang) },
  ];

  const select = async (id) => {
    const request = ++requestId.current;
    if (id === 'off') {
      setPending(false);
      setCustomInput(null);
      triggerHaptic('toggleOff');
      onChange({ enabled: false });
      return;
    }
    if (requestAccess) {
      setPending(true);
      try {
        const allowed = await requestAccess();
        if (request !== requestId.current || !allowed) return;
      } finally {
        if (request === requestId.current) setPending(false);
      }
    }
    triggerHaptic('selection');
    if (id === 'custom' && reminder?.enabled) {
      setCustomInput(String(reminder.minutesBefore));
      return;
    }
    setCustomInput(null);
    if (id === 'auto') {
      onChange(undefined);
      return;
    }
    const minutesBefore = id === 'custom' ? CUSTOM_REMINDER_FALLBACK_MINUTES : Number(id);
    onChange({ enabled: true, minutesBefore });
  };

  const changeMinutes = (text) => {
    const numeric = text.replace(/[^0-9]/g, '').slice(0, 4);
    const minutesBefore = clampReminderMinutes(numeric, 0);
    setCustomInput(numeric === '' ? '' : String(minutesBefore));
    onChange({ enabled: true, minutesBefore });
  };

  return (
    <View style={styles.options}>
      <View style={styles.choices}>
        {options.map(option => {
          const selected = selectedId === option.id;
          const disabled = pending && option.id !== 'off';
          return (
            <SelectionButton key={option.id} accessibilityRole="radio" disabled={disabled}
              accessibilityState={{ checked: selected, disabled, busy: pending }} aria-checked={selected} aria-disabled={disabled} aria-busy={pending}
              accessibilityLabel={option.accessibilityLabel || option.label}
              onPress={() => select(option.id)}
              style={[styles.choice, { opacity: disabled ? 0.5 : 1, backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor, borderColor: selected ? themeColors.accentColor : themeColors.borderColor }]}>
              <Text style={[styles.choiceText, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>{option.label}</Text>
            </SelectionButton>
          );
        })}
      </View>
      {selectedId === 'custom' && (
        <View style={[styles.customField, { backgroundColor: themeColors.backgroundColor, borderColor: themeColors.accentColor }]}>
          <TextInput accessibilityLabel={t('schedule.reminders.custom_placeholder', lang)}
            value={editingCustom ? customInput : String(reminder.minutesBefore)}
            placeholder={t('schedule.reminders.custom_placeholder', lang)} placeholderTextColor={themeColors.textColor2}
            onChangeText={changeMinutes} editable={!pending} selectTextOnFocus keyboardType="number-pad" inputMode="numeric" maxLength={4} returnKeyType="done"
            style={[styles.input, { color: themeColors.textColor }]} />
          <Text style={{ color: themeColors.textColor2 }}>{t('schedule.main_screen.minutes', lang)}</Text>
        </View>
      )}
      {autoLabel && <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{t('schedule.reminders.auto_hint', lang)}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  options: { padding: 16 },
  hint: { fontSize: 13, lineHeight: 18, marginTop: 12 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minWidth: 58, maxWidth: '100%', minHeight: 44, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 12, alignItems: 'center', justifyContent: 'center' },
  choiceText: { fontSize: 14, fontWeight: '600', flexShrink: 1, textAlign: 'center' },
  customField: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, marginTop: 12 },
  input: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 12, fontSize: 16 },
});
