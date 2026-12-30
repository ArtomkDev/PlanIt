import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { StyleSheet, Text, View } from 'react-native';
import { cssTransition } from '../../config/motion';
import { RADIUS, SPACE } from '../../config/uiTokens';
import { colorWithAlpha } from '../../utils/gradientColors';
import { splitShortcut } from '../../utils/keyShortcuts';

const SHOW_DELAY = 400;
// Moving from one control to the next shows the next tooltip at once, as along a toolbar.
const WARM_WINDOW = 500;
const ANCHOR_GAP = 6;
const WINDOW_MARGIN = 8;
const NO_TIP = { hoverProps: {}, tip: null };
let lastHiddenAt = 0;

// Centered under the anchor and kept inside the window; above it when there is no room below.
export const getTipPosition = (anchor, size, windowSize) => {
  const centered = anchor.left + anchor.width / 2 - size.width / 2;
  const left = Math.max(WINDOW_MARGIN, Math.min(centered, windowSize.width - size.width - WINDOW_MARGIN));
  const below = anchor.bottom + ANCHOR_GAP;
  const top = below + size.height + WINDOW_MARGIN <= windowSize.height ? below : anchor.top - ANCHOR_GAP - size.height;
  return { left, top };
};

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// "Ctrl+Enter" draws two keys side by side; "G S" draws a sequence with a little more room between its steps.
// `inverted` is for keys inside a tooltip, which takes the text color as its background.
export function KeyCaps({ shortcut, themeColors, inverted = false }) {
  const steps = splitShortcut(shortcut);
  if (!steps.length) return null;
  const color = inverted ? themeColors.backgroundColor : themeColors.textColor2;
  const borderColor = colorWithAlpha(color, 0.4);
  return (
    <View aria-hidden style={styles.caps}>
      {steps.flatMap((keys, stepIndex) => keys.map((key, keyIndex) => (
        <View key={`${stepIndex}:${keyIndex}`} style={[styles.cap, stepIndex > 0 && keyIndex === 0 && styles.nextStep, { borderColor }]}>
          <Text style={[styles.capText, { color }]}>{key}</Text>
        </View>
      )))}
    </View>
  );
}

// A tooltip under a control, shown after a short hover with a mouse. Spread `hoverProps` on the control and
// render `tip` anywhere: it goes to the document body, so no toolbar or panel clips it. `label` names an icon-only
// control, `description` adds a second line, and `shortcut` draws the keys that do the same.
export function useHoverTip({ label, description, shortcut, themeColors, disabled = false }) {
  const [anchor, setAnchor] = useState(null);
  const [position, setPosition] = useState(null);
  const [revealed, setRevealed] = useState(false);
  const timer = useRef(null);
  const tipRef = useRef(null);
  const hasContent = !!(label || description || shortcut);

  const hide = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    setAnchor((current) => {
      if (current) lastHiddenAt = Date.now();
      return null;
    });
    setPosition(null);
    setRevealed(false);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (disabled || !hasContent) hide();
  }, [disabled, hasContent, hide]);

  useLayoutEffect(() => {
    if (!anchor || !tipRef.current) return;
    const { width, height } = tipRef.current.getBoundingClientRect();
    setPosition(getTipPosition(anchor, { width, height }, { width: window.innerWidth, height: window.innerHeight }));
  }, [anchor]);

  useEffect(() => {
    if (!position) return undefined;
    const frame = requestAnimationFrame(() => setRevealed(true));
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, [hide, position]);

  if (!hasContent) return NO_TIP;

  const hoverProps = {
    onPointerEnter: (event) => {
      if (disabled || event.pointerType !== 'mouse') return;
      const target = event.currentTarget;
      const show = () => {
        timer.current = null;
        setAnchor(target.getBoundingClientRect());
      };
      clearTimeout(timer.current);
      if (Date.now() - lastHiddenAt < WARM_WINDOW) show();
      else timer.current = setTimeout(show, SHOW_DELAY);
    },
    onPointerLeave: hide,
    onPointerDown: hide,
  };

  const tip = anchor && createPortal(
    <View
      ref={tipRef}
      aria-hidden
      style={[styles.tip, {
        backgroundColor: themeColors.textColor,
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        opacity: revealed ? 1 : 0,
        transform: [{ translateY: revealed ? 0 : -2 }],
      }, !prefersReducedMotion() && styles.motion]}
    >
      {(!!label || !!shortcut) && (
        <View style={styles.row}>
          {!!label && <Text style={[styles.label, { color: themeColors.backgroundColor }]}>{label}</Text>}
          <KeyCaps shortcut={shortcut} themeColors={themeColors} inverted />
        </View>
      )}
      {!!description && (
        <Text style={[styles.description, { color: colorWithAlpha(themeColors.backgroundColor, 0.75) }]}>{description}</Text>
      )}
    </View>,
    document.body,
  );

  return { hoverProps, tip };
}

const styles = StyleSheet.create({
  tip: {
    position: 'fixed',
    // React Native Web draws dialogs at 9999; a control inside one needs its tooltip above that.
    zIndex: 10001,
    maxWidth: 280,
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.small,
    pointerEvents: 'none',
  },
  motion: { transition: cssTransition(['opacity', 'transform']) },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  label: { fontSize: 13, fontWeight: '600', lineHeight: 18 },
  description: { fontSize: 12, lineHeight: 16 },
  caps: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  nextStep: { marginLeft: 3 },
  cap: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 5,
  },
  capText: { fontSize: 11, fontWeight: '700', lineHeight: 14 },
});
