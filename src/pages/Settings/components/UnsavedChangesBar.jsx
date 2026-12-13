import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing, interpolateColor, runOnJS, useAnimatedStyle, useSharedValue, withSequence, withTiming,
} from 'react-native-reanimated';
import AppButton from '../../../components/ui/AppButton';
import EdgeGradientScrim from '../../../components/ui/EdgeGradientScrim';
import ScrollEdgeBackground from '../../../components/ui/ScrollEdgeBackground';
import { getSafeBottomPadding } from '../../../config/layoutMetrics';
import { RADIUS } from '../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../context/ScheduleProvider';
import useAppTheme from '../../../hooks/useAppTheme';
import { t } from '../../../utils/i18n';

const SHAKE_OFFSETS = [-12, 10, -8, 6, -3, 0];
const WARNING_HOLD_MS = 1800;

export default function UnsavedChangesBar({ changes, alertCount, themeColors, reduceMotion, inline, pinned, scrollBehind, bottomOffset, compact, summary, saveLabel, saveShortcut }) {
  const { lang } = useScheduleData();
  const { keyboardOpen } = useBottomSheetSurface();
  const effectiveBottomOffset = keyboardOpen ? 0 : (bottomOffset || 0);
  const { colorScheme } = useAppTheme();
  const dark = colorScheme === 'dark';
  const [mounted, setMounted] = useState(!!changes);
  const [warning, setWarning] = useState(false);
  const actions = useRef(changes);
  if (changes) actions.current = changes;
  // A bar that is needed as soon as its screen opens is already in place instead of sliding under the first tap.
  const presence = useSharedValue(changes ? 1 : 0);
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

  const surface = pinned ? themeColors.backgroundColor : (dark ? themeColors.backgroundColor3 : themeColors.backgroundColor2);
  const warningSurface = dark ? '#5A1218' : '#FDECEC';
  const barStyle = useAnimatedStyle(() => ({
    opacity: presence.value,
    transform: [{ translateY: pinned ? (1 - presence.value) * 16 : (1 - presence.value) * 28 }, { translateX: shake.value }],
    backgroundColor: scrollBehind ? 'transparent' : interpolateColor(danger.value, [0, 1], [surface, warningSurface]),
    borderColor: interpolateColor(danger.value, [0, 1], [themeColors.borderColor, themeColors.dangerFill]),
  }));
  const warningStyle = useAnimatedStyle(() => ({ opacity: danger.value }));

  if (!mounted) return null;
  const textColor = warning ? (dark ? '#FFFFFF' : '#7F1D1D') : themeColors.textColor;
  if (pinned) {
    return (
      <Animated.View
        accessibilityLiveRegion="polite"
        role="status"
        style={[
          styles.pinnedBar,
          compact && styles.pinnedBarCompact,
          { paddingBottom: getSafeBottomPadding(effectiveBottomOffset, compact ? 8 : 12, 10) },
          barStyle,
          { pointerEvents: changes ? 'auto' : 'none' },
        ]}
      >
        {scrollBehind ? (
          <>
            <ScrollEdgeBackground edge="bottom" color={surface} />
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: warningSurface }, warningStyle]} />
          </>
        ) : <EdgeGradientScrim edge="bottom" color={surface} height={32} intensity="medium" style={styles.pinnedShade} />}
        <Text numberOfLines={compact ? 1 : 2} style={[styles.message, styles.pinnedMessage, { color: textColor }]}>
          {warning ? t('settings.layer.unsaved_changes_blocked', lang) : summary || t('settings.layer.unsaved_changes', lang)}
        </Text>
        <View style={[styles.pinnedActions, scrollBehind && styles.wrappingActions]}>
          {!!actions.current?.reset && (
            <AppButton variant="ghost" label={t('common.reset', lang)} themeColors={themeColors} onPress={() => actions.current.reset()} />
          )}
          <AppButton label={saveLabel || t('settings.layer.save_changes', lang)} themeColors={themeColors} shortcut={saveShortcut}
            style={scrollBehind && styles.pillAction}
            onPress={() => actions.current?.save()} />
        </View>
      </Animated.View>
    );
  }
  return (
    <View style={[styles.dock, inline ? { marginBottom: effectiveBottomOffset } : styles.overlay, compact && styles.compactDock,
      { pointerEvents: changes ? 'box-none' : 'none' }]}>
      <Animated.View accessibilityLiveRegion="polite" role="status" style={[styles.bar, inline && styles.inlineBar, compact && styles.compactBar, barStyle]}>
        <Text numberOfLines={compact ? 1 : 3} style={[styles.message, { color: textColor }]}>
          {warning ? t('settings.layer.unsaved_changes_blocked', lang) : summary || t('settings.layer.unsaved_changes', lang)}
        </Text>
        <View style={styles.actions}>
          {!!actions.current?.reset && (
            <AppButton variant="ghost" label={t('common.reset', lang)} themeColors={themeColors} onPress={() => actions.current.reset()} />
          )}
          <AppButton label={saveLabel || t('settings.layer.save_changes', lang)} themeColors={themeColors} shortcut={saveShortcut}
            onPress={() => actions.current?.save()} />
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
  compactDock: { paddingHorizontal: 12, paddingBottom: 8 },
  compactBar: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, minHeight: 52, gap: 8 },
  message: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: 14, fontWeight: '600' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  pinnedBar: {
    width: '100%',
    minHeight: 60,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    rowGap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
    // On iOS the content above fades into the bar instead of ending at a line.
    borderTopWidth: Platform.OS === 'ios' ? 0 : StyleSheet.hairlineWidth,
  },
  pinnedShade: { bottom: '100%' },
  pinnedBarCompact: { minHeight: 52, paddingTop: 8, columnGap: 8, rowGap: 6 },
  pinnedMessage: { flexBasis: 140 },
  pinnedActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', marginLeft: 'auto', flexShrink: 0, gap: 6 },
  wrappingActions: { flexWrap: 'wrap', maxWidth: '100%' },
  pillAction: { borderRadius: RADIUS.pill, maxWidth: '100%' },
});
