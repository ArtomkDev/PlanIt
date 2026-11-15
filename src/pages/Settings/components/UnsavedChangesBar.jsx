import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing, interpolateColor, runOnJS, useAnimatedStyle, useSharedValue, withSequence, withTiming,
} from 'react-native-reanimated';
import AppButton from '../../../components/ui/AppButton';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { t } from '../../../utils/i18n';

const SHAKE_OFFSETS = [-12, 10, -8, 6, -3, 0];
const WARNING_HOLD_MS = 1800;

export default function UnsavedChangesBar({ changes, alertCount, themeColors, reduceMotion, inline, bottomOffset }) {
  const { global: globalSettings, lang } = useScheduleData();
  const dark = (globalSettings?.theme?.[0] || 'light') !== 'light';
  const [mounted, setMounted] = useState(!!changes);
  const [warning, setWarning] = useState(false);
  const actions = useRef(changes);
  if (changes) actions.current = changes;
  const presence = useSharedValue(0);
  const shake = useSharedValue(0);
  const danger = useSharedValue(0);
  const warningTimer = useRef(null);
  const seenAlerts = useRef(alertCount);

  useEffect(() => () => clearTimeout(warningTimer.current), []);

  useEffect(() => {
    if (changes) {
      setMounted(true);
      presence.value = reduceMotion ? 1 : withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
      return;
    }
    clearTimeout(warningTimer.current);
    setWarning(false);
    danger.value = 0;
    if (reduceMotion) {
      presence.value = 0;
      setMounted(false);
    } else {
      presence.value = withTiming(0, { duration: 160, easing: Easing.in(Easing.cubic) }, finished => {
        if (finished) runOnJS(setMounted)(false);
      });
    }
  }, [changes, danger, presence, reduceMotion]);

  useEffect(() => {
    if (alertCount === seenAlerts.current) return;
    seenAlerts.current = alertCount;
    if (!changes) return;
    setWarning(true);
    danger.value = withTiming(1, { duration: 120 });
    if (!reduceMotion) shake.value = withSequence(...SHAKE_OFFSETS.map(offset => withTiming(offset, { duration: 55 })));
    clearTimeout(warningTimer.current);
    warningTimer.current = setTimeout(() => {
      setWarning(false);
      danger.value = withTiming(0, { duration: 400 });
    }, WARNING_HOLD_MS);
  }, [alertCount, changes, danger, reduceMotion, shake]);

  const surface = dark ? themeColors.backgroundColor3 : themeColors.backgroundColor2;
  const warningSurface = dark ? '#5A1218' : '#FDECEC';
  const barStyle = useAnimatedStyle(() => ({
    opacity: presence.value,
    transform: [{ translateY: (1 - presence.value) * 28 }, { translateX: shake.value }],
    backgroundColor: interpolateColor(danger.value, [0, 1], [surface, warningSurface]),
    borderColor: interpolateColor(danger.value, [0, 1], [themeColors.borderColor, themeColors.dangerFill]),
  }));

  if (!mounted) return null;
  const textColor = warning ? (dark ? '#FFFFFF' : '#7F1D1D') : themeColors.textColor;
  return (
    <View style={[styles.dock, inline ? { marginBottom: bottomOffset } : styles.overlay,
      { pointerEvents: changes ? 'box-none' : 'none' }]}>
      <Animated.View accessibilityLiveRegion="polite" role="status" style={[styles.bar, inline && styles.inlineBar, barStyle]}>
        <Text numberOfLines={2} style={[styles.message, { color: textColor }]}>
          {t(warning ? 'settings.layer.unsaved_changes_blocked' : 'settings.layer.unsaved_changes', lang)}
        </Text>
        <View style={styles.actions}>
          <AppButton variant="ghost" label={t('common.reset', lang)} themeColors={themeColors} onPress={() => actions.current?.reset()} />
          <AppButton label={t('settings.layer.save_changes', lang)} themeColors={themeColors} onPress={() => actions.current?.save()} />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { paddingHorizontal: 20, paddingBottom: 20, alignItems: 'center' },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  bar: {
    width: '100%', maxWidth: 720, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingLeft: 18, paddingRight: 10, paddingVertical: 10, borderRadius: 12, borderWidth: 1,
    boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
  },
  inlineBar: { flexDirection: 'column', alignItems: 'stretch' },
  message: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: 14, fontWeight: '600' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
});
