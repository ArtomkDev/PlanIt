import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowCounterClockwise, X } from 'phosphor-react-native';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import AppButton, { getInteractionStyle, WEB_TRANSITION } from '../../../../components/ui/AppButton';
import IconButton from '../../../../components/ui/IconButton';
import { KeyCaps } from '../../../../components/ui/HoverTip';
import { useAppDialog } from '../../../../context/AppDialogContext';
import { useKeyBindings } from '../../../../context/KeyBindingsContext';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import { KEY_BINDING_ACTIONS, KEY_BINDING_SCOPES } from '../../../../config/keyBindings';
import themes from '../../../../config/themes';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import {
  findKeyBindingConflicts, getEventChord, isReservedShortcut, SEQUENCE_TIMEOUT,
} from '../../../../utils/keyShortcuts';
import { t } from '../../../../utils/i18n';

// Saved with the account's settings; only keys that differ from the defaults are kept.
const toOverrides = (bindings) => Object.fromEntries(KEY_BINDING_ACTIONS
  .filter(({ id, defaultKeys, fixed }) => !fixed && bindings[id] !== defaultKeys)
  .map(({ id }) => [id, bindings[id]]));

export default function KeyboardShortcutsSettings() {
  const { global, lang } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const bindings = useKeyBindings();
  const dialog = useAppDialog();
  const themeColors = themes.getColors(...(global?.theme || ['light', 'blue']));
  const [recording, setRecording] = useState(null);
  const [captured, setCaptured] = useState('');
  const [error, setError] = useState(null);
  const actionLabel = (id) => t(`settings.keyboard.actions.${id}`, lang);

  const save = (changes) => {
    const next = { ...bindings, ...changes };
    setGlobalDraft(previous => ({ ...previous, keyBindings: toOverrides(next) }));
  };

  const assign = async (id, keys) => {
    setError(null);
    if (isReservedShortcut(keys)) {
      setError({ id, message: t('settings.keyboard.reserved', lang, { keys }) });
      return;
    }
    const conflicts = findKeyBindingConflicts(bindings, id, keys);
    const fixed = conflicts.find(action => action.fixed);
    if (fixed) {
      setError({ id, message: t('settings.keyboard.taken_fixed', lang, { keys, action: actionLabel(fixed.id) }) });
      return;
    }
    const changes = { [id]: keys };
    if (conflicts.length) {
      const labels = conflicts.map(action => actionLabel(action.id));
      const confirmed = await dialog.confirm({
        title: t('settings.keyboard.reassign_title', lang, { keys }),
        message: labels.length === 1
          ? t('settings.keyboard.reassign_message', lang, { action: labels[0] })
          : t('settings.keyboard.reassign_multiple', lang, { actions: labels.join('\n') }),
        confirmLabel: t('settings.keyboard.reassign', lang),
      });
      if (!confirmed) return;
      for (const conflict of conflicts) changes[conflict.id] = null;
    }
    save(changes);
  };
  const assignRef = useRef(assign);
  useLayoutEffect(() => {
    assignRef.current = assign;
  });

  // While a row listens, every key goes to it, even Escape, which would otherwise close the settings; Escape alone
  // cancels. A second key pressed soon after the first makes a sequence, as the shortcut itself is read.
  useEffect(() => {
    if (!recording) return undefined;
    let steps = [];
    let timer = null;
    const finish = (keys) => {
      clearTimeout(timer);
      setRecording(null);
      setCaptured('');
      if (keys) assignRef.current(recording, keys);
    };
    const onKeyDown = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const chord = event.repeat ? null : getEventChord(event);
      if (!chord) return;
      if (chord === 'Esc') {
        finish(null);
        return;
      }
      steps = [...steps, chord];
      const keys = steps.join(' ');
      setCaptured(keys);
      clearTimeout(timer);
      if (steps.length === 2) finish(keys);
      else timer = setTimeout(() => finish(keys), SEQUENCE_TIMEOUT);
    };
    const cancel = () => finish(null);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', cancel);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', cancel);
    };
  }, [recording]);

  const startRecording = (id) => {
    setError(null);
    setCaptured('');
    setRecording(current => (current === id ? null : id));
  };

  const customized = Object.keys(toOverrides(bindings)).length > 0;
  const resetAll = async () => {
    const confirmed = await dialog.confirm({
      title: t('settings.keyboard.reset_all_title', lang),
      confirmLabel: t('settings.keyboard.reset_all', lang),
    });
    if (confirmed) {
      setError(null);
      setGlobalDraft(previous => ({ ...previous, keyBindings: {} }));
    }
  };

  return (
    <SettingsScreenLayout contentContainerStyle={styles.content}>
      <Text style={[styles.intro, { color: themeColors.textColor2 }]}>{t('settings.keyboard.hint', lang)}</Text>
      {KEY_BINDING_SCOPES.map(scope => (
        <SettingsGroup key={scope} title={t(`settings.keyboard.scopes.${scope}`, lang)} themeColors={themeColors}
          headerRight={scope === KEY_BINDING_SCOPES[0] && customized ? (
            <AppButton label={t('settings.keyboard.reset_all', lang)} variant="ghost" themeColors={themeColors}
              onPress={resetAll} style={styles.resetAll} />
          ) : undefined}>
          {KEY_BINDING_ACTIONS.filter(action => action.scope === scope).map(action => (
            <BindingRow key={action.id} action={action} label={actionLabel(action.id)} keys={bindings[action.id]}
              recording={recording === action.id} captured={captured} lang={lang} themeColors={themeColors}
              error={error?.id === action.id ? error.message : null}
              onRecord={() => startRecording(action.id)} onCancel={() => setRecording(current => (current === action.id ? null : current))}
              onClear={() => {
                setError(null);
                save({ [action.id]: null });
              }}
              onReset={() => assign(action.id, action.defaultKeys)} />
          ))}
        </SettingsGroup>
      ))}
    </SettingsScreenLayout>
  );
}

function BindingRow({
  action, label, keys, recording, captured, error, lang, themeColors, onRecord, onCancel, onClear, onReset,
}) {
  const shown = recording ? captured : keys;
  const keyCaps = shown
    ? <KeyCaps shortcut={shown} themeColors={themeColors} />
    : (
      <Text style={[styles.placeholder, { color: recording ? themeColors.accentTextColor : themeColors.textColor3 }]}>
        {t(recording ? 'settings.keyboard.press_keys' : 'settings.keyboard.none', lang)}
      </Text>
    );

  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text style={[styles.label, { color: themeColors.textColor }]}>{label}</Text>
        {!!error && <Text accessibilityLiveRegion="polite" style={[styles.error, { color: themeColors.dangerColor }]}>{error}</Text>}
      </View>
      {action.fixed ? (
        <View style={styles.keys}>{keyCaps}</View>
      ) : (
        <>
          {keys !== action.defaultKeys && !recording && (
            <IconButton icon={ArrowCounterClockwise} iconSize={18} themeColors={themeColors} iconColor={themeColors.textColor2}
              size={CONTROL_HEIGHT.compact} accessibilityLabel={t('settings.keyboard.reset', lang, { action: label })}
              tooltip={t('settings.keyboard.reset_short', lang)} onPress={onReset} />
          )}
          {!!keys && !recording && (
            <IconButton icon={X} iconSize={18} themeColors={themeColors} iconColor={themeColors.textColor2}
              size={CONTROL_HEIGHT.compact} accessibilityLabel={t('settings.keyboard.clear', lang, { action: label })}
              tooltip={t('settings.keyboard.clear_short', lang)} onPress={onClear} />
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={recording
              ? t('settings.keyboard.press_keys', lang)
              : t('settings.keyboard.change', lang, { action: label, keys: keys || t('settings.keyboard.none', lang) })}
            aria-pressed={recording}
            onPress={onRecord}
            onBlur={onCancel}
            style={({ hovered, pressed }) => [
              styles.keys, styles.keysButton,
              { borderColor: recording ? themeColors.accentColor : themeColors.borderColor },
              recording && { backgroundColor: themeColors.accentSoft },
              WEB_TRANSITION,
              getInteractionStyle({ hovered, pressed, hoverColor: themeColors.hoverColor }),
            ]}
          >
            {keyCaps}
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SPACE.lg },
  intro: { ...TYPE.caption, paddingHorizontal: SPACE.lg, marginBottom: SPACE.lg },
  resetAll: { minHeight: CONTROL_HEIGHT.compact, paddingHorizontal: SPACE.sm },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: 56,
    paddingVertical: SPACE.sm, paddingLeft: SPACE.lg, paddingRight: SPACE.md,
  },
  text: { flex: 1, minWidth: 0, marginRight: SPACE.sm },
  label: { fontSize: 16, fontWeight: '500' },
  error: { ...TYPE.caption, marginTop: 2 },
  keys: { minWidth: 132, minHeight: CONTROL_HEIGHT.compact, alignItems: 'flex-end', justifyContent: 'center' },
  keysButton: {
    alignItems: 'center', paddingHorizontal: SPACE.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.control,
  },
  placeholder: { ...TYPE.caption },
});
