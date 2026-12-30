import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import CloseButton from './CloseButton';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import { BAR_HEIGHT, EDITOR_PANEL_WIDTH, INSPECTOR_WIDTH } from '../../config/layoutMetrics';
import { CURVES, DURATION, EXIT_DURATION, motionDuration } from '../../config/motion';
import { CONTROL_HEIGHT, RADIUS, SHADOW, SPACE, TYPE } from '../../config/uiTokens';

const PANEL_WIDTHS = { view: INSPECTOR_WIDTH, editor: EDITOR_PANEL_WIDTH };
const FLOATING_INSET = SPACE.md;
const FLOATING_SHIFT = SPACE.xl;
const FLOATING_SHADOW = Platform.OS === 'web' ? { boxShadow: SHADOW.popover.web } : SHADOW.popover.native;
// AppButton aligns itself to the start of the cross axis, so the footer cannot center it with `alignItems`. It sets
// its 44 px controls as far below the line above as above the panel edge instead.
const FOOTER_PADDING_TOP = (BAR_HEIGHT - CONTROL_HEIGHT.md) / 2 - StyleSheet.hairlineWidth;
// The header's 44 px controls sit this far from its top edge, as in a one-line 60 px header.
const HEADER_PADDING = (BAR_HEIGHT - CONTROL_HEIGHT.md) / 2;
// A docked panel is fully opaque after the first third of its push, so the edge it brings in reads as a surface.
const DOCKED_FADE_SHARE = 1 / 3;

export const getSidePanelWidth = (kind = 'view', windowClass) => (
  (PANEL_WIDTHS[kind] || INSPECTOR_WIDTH)[windowClass === 'xlarge' ? 'xlarge' : 'large']
);

// A panel beside the canvas of a wide window: docked in the row (the canvas gives up its width) or floating over it.
// A docked panel that comes and goes pushes the canvas: one progress value widens its column while its content,
// laid out once at full width and pinned to the column's leading edge, slides in with it, so the panel and the
// canvas move as one. Nothing re-renders on the way; the browser or the UI thread only lays the row out again.
// A floating panel fades in with a short shift over a canvas that keeps its size.
// It stays mounted until its exit ends, so the caller keeps passing the last content while `visible` is false and
// may unmount it in `onExited`. Part of a view, it is simply there; `appear` slides it in when it mounts open, and
// `appear="content"` keeps the frame in place and only fades the content in, for a panel that takes another's place.
// A colored header passes `headerBackground` and `headerForeground`; `focusKey` moves focus into the panel
// whenever it changes (on the web) and the opener gets it back when the panel closes. Focus lands on the panel
// itself, so its shortcuts go to `onKeyDown`; `closeShortcut` names the key that closes it, for the close button's tooltip.
export default function SidePanel({
  visible = true, appear = false, onExited, mode = 'docked', kind = 'view', windowClass, themeColors, title, subtitle,
  headerLeft, headerBackground, headerForeground, onClose, closeAccessibilityLabel, closeShortcut, footer, bottomInset = 0, contentKey,
  focusKey, canFocus = true, onKeyDown, role = 'region', accessibilityLabel, testID, children,
}) {
  const reduceMotion = useReducedMotionPreference();
  const width = getSidePanelWidth(kind, windowClass);
  const floating = mode === 'floating';
  const [present, setPresent] = useState(visible);
  const progress = useSharedValue(visible && appear !== true ? 1 : 0);
  const contentOpacity = useSharedValue(visible && appear === 'content' ? 0 : 1);
  const contentKeyRef = useRef(contentKey);
  const panelRef = useRef(null);
  const openerRef = useRef(null);
  const focusedKeyRef = useRef(null);
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;
  const mountedRef = useRef(true);
  // A panel that mounts closed has nothing to report when its first (empty) exit ends.
  const shownRef = useRef(visible);
  const finishExit = useCallback(() => {
    if (!mountedRef.current) return;
    setPresent(false);
    if (shownRef.current) onExitedRef.current?.();
    shownRef.current = false;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelAnimation?.(progress);
      cancelAnimation?.(contentOpacity);
    };
  }, [contentOpacity, progress]);

  useEffect(() => {
    if (visible) {
      shownRef.current = true;
      setPresent(true);
    }
    // The push moves within the screen, so both ways use the standard curve; a floating panel enters and exits.
    const exitDuration = floating ? EXIT_DURATION.slow : DURATION.base;
    const curve = floating ? (visible ? CURVES.enter : CURVES.exit) : CURVES.standard;
    progress.value = withTiming(visible ? 1 : 0, {
      duration: motionDuration(visible ? DURATION.slow : exitDuration, reduceMotion),
      easing: Easing.bezier(...curve),
    }, (finished) => {
      if (finished && !visible) runOnJS(finishExit)();
    });
  }, [finishExit, floating, progress, reduceMotion, visible]);

  // Other content in an open panel fades in place instead of sliding the panel in again.
  const fadeContentIn = useCallback(() => {
    contentOpacity.value = 0;
    contentOpacity.value = withTiming(1, {
      duration: motionDuration(DURATION.fast, reduceMotion), easing: Easing.bezier(...CURVES.standard),
    });
  }, [contentOpacity, reduceMotion]);
  // `appear="content"` mounts the content hidden; later content follows `contentKey`.
  useEffect(() => {
    if (contentOpacity.value < 1) fadeContentIn();
  }, [contentOpacity, fadeContentIn]);
  useLayoutEffect(() => {
    if (contentKeyRef.current === contentKey) return;
    contentKeyRef.current = contentKey;
    if (visible && !reduceMotion) fadeContentIn();
  }, [contentKey, fadeContentIn, reduceMotion, visible]);

  // The panel is not modal: it takes focus for each item it shows and gives it back as it closes.
  useEffect(() => {
    if (Platform.OS !== 'web' || focusKey == null || !visible || !canFocus || focusedKeyRef.current === focusKey) return;
    const panel = panelRef.current;
    if (!panel?.contains(document.activeElement)) openerRef.current = document.activeElement;
    panel?.focus({ preventScroll: true });
    focusedKeyRef.current = focusKey;
  }, [canFocus, focusKey, visible]);
  useEffect(() => {
    if (Platform.OS !== 'web' || visible) return undefined;
    focusedKeyRef.current = null;
    const opener = openerRef.current;
    openerRef.current = null;
    const active = document.activeElement;
    if (opener?.isConnected && (active === document.body || panelRef.current?.contains(active))) {
      opener.focus({ preventScroll: true });
    }
    return undefined;
  }, [visible]);

  const frameStyle = useAnimatedStyle(() => (floating
    ? { opacity: progress.value, transform: [{ translateX: (1 - progress.value) * FLOATING_SHIFT }] }
    : { width: progress.value * width, opacity: Math.min(1, progress.value / DOCKED_FADE_SHARE) }));
  const contentStyle = useAnimatedStyle(() => ({ opacity: contentOpacity.value }));

  if (!visible && !present) return null;

  const colored = !!headerBackground;
  const foreground = headerForeground || themeColors.textColor;
  const hasHeader = !!(title || headerLeft || onClose);
  return (
    <Animated.View
      ref={panelRef}
      tabIndex={-1}
      role={role}
      aria-label={accessibilityLabel || title}
      testID={testID}
      onKeyDown={onKeyDown}
      pointerEvents={visible ? 'auto' : 'none'}
      style={[
        floating ? [styles.floating, FLOATING_SHADOW, { width }] : styles.docked,
        styles.focusTarget,
        { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor },
        frameStyle,
      ]}
    >
      {/* Docked, the content keeps its full width while the column widens, so it slides in without re-wrapping. */}
      <Animated.View style={[styles.content, floating ? styles.floatingContent : { width }, contentStyle]}>
        {hasHeader && (
          <View style={[styles.header, !colored && { borderBottomColor: themeColors.borderColor, borderBottomWidth: StyleSheet.hairlineWidth }]}>
            {headerBackground}
            {headerLeft}
            <View style={styles.titleBlock}>
              {!!subtitle && <Text numberOfLines={1} style={[styles.subtitle, { color: foreground }]}>{subtitle}</Text>}
              {!!title && <Text accessibilityRole="header" numberOfLines={3} style={[styles.title, { color: foreground }]}>{title}</Text>}
            </View>
            {!!onClose && (
              <CloseButton
                themeColors={themeColors}
                accessibilityLabel={closeAccessibilityLabel}
                shortcut={closeShortcut}
                onPress={onClose}
                {...(colored ? { variant: 'onColor', iconColor: foreground } : null)}
              />
            )}
          </View>
        )}
        {/* The body has the page colour, as a sheet does, so the cards and their icons keep their own two shades. */}
        <View style={[styles.body, { backgroundColor: themeColors.backgroundColor }]}>{children}</View>
        {!!footer && (
          <View style={[styles.footer, {
            height: BAR_HEIGHT + bottomInset, paddingBottom: bottomInset, borderTopColor: themeColors.borderColor,
          }]}>
            {footer}
          </View>
        )}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  focusTarget: Platform.select({ web: { outlineStyle: 'none' }, default: {} }),
  docked: { flexShrink: 0, alignSelf: 'stretch', overflow: 'hidden', borderLeftWidth: StyleSheet.hairlineWidth },
  floating: {
    position: 'absolute',
    top: FLOATING_INSET,
    right: FLOATING_INSET,
    bottom: FLOATING_INSET,
    zIndex: 20,
    borderRadius: RADIUS.surface,
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: { flex: 1, overflow: 'hidden' },
  // The frame keeps its shadow unclipped; the content clips to the same corners.
  floatingContent: { borderRadius: RADIUS.surface },
  // A long title takes up to three lines, as in the lesson sheet, and the header grows; its controls stay at the top.
  header: {
    minHeight: BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACE.md,
    paddingVertical: HEADER_PADDING,
    paddingLeft: SPACE.lg,
    paddingRight: SPACE.sm,
    overflow: 'hidden',
  },
  titleBlock: { flex: 1, minWidth: 0, minHeight: CONTROL_HEIGHT.md, justifyContent: 'center' },
  title: TYPE.title,
  subtitle: TYPE.caption,
  body: { flex: 1, minHeight: 0 },
  footer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACE.sm,
    paddingTop: FOOTER_PADDING_TOP,
    paddingHorizontal: SPACE.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
