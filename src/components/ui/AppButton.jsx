import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import tinycolor from 'tinycolor2';
import MorphingLoader from './MorphingLoader';
import { useHoverTip } from './HoverTip';
import { CONTROL_HEIGHT, PRESSED_OPACITY, RADIUS, SPACE, TYPE } from '../../config/uiTokens';
import { cssTransition } from '../../config/motion';
import { colorWithAlpha } from '../../utils/gradientColors';
import { triggerHaptic } from '../../utils/haptics';
import { toAriaKeyShortcuts } from '../../utils/keyShortcuts';

const LOADER_SIZE = 22;
const DISABLED_OPACITY = 0.45;
const FILLED_HOVER_OPACITY = 0.9;
const READABLE_ON_COLOR = ['#FFFFFF', '#111827'];
export const TINT_FILL_ALPHA = 0.12;
export const TINT_BORDER_ALPHA = 0.24;
export const WEB_TRANSITION = Platform.OS === 'web'
  ? { transition: `var(--planit-button-transition, ${cssTransition(['background-color', 'opacity'])})` }
  : null;

// Shared with IconButton. Hover only exists on the web: a tint is laid over the surface as an image layer so the
// surface keeps its own color, while filled surfaces dim slightly because a tint hardly shows on them.
export const getInteractionStyle = ({ hovered = false, pressed = false, disabled = false, filled = false, hoverColor }) => {
  if (disabled) return { opacity: DISABLED_OPACITY };
  if (pressed) return { opacity: PRESSED_OPACITY };
  if (!hovered) return null;
  return filled ? { opacity: FILLED_HOVER_OPACITY } : { backgroundImage: `linear-gradient(${hoverColor}, ${hoverColor})` };
};

export const BUTTON_SIZES = Object.freeze({
  md: { minHeight: CONTROL_HEIGHT.md, paddingHorizontal: SPACE.lg, iconSize: 18, text: TYPE.label },
  lg: { minHeight: CONTROL_HEIGHT.lg, paddingHorizontal: 20, iconSize: 20, text: { fontSize: 16, fontWeight: '600', lineHeight: 22 } },
});

// The label color that reads best on a fill of any color.
export const getReadableTextColor = (fill) => (
  tinycolor.mostReadable(fill, READABLE_ON_COLOR, { includeFallbackColors: true }).toHexString()
);

// `color` is for buttons that belong to something with a color of its own (a subject, a schedule, a brand):
// `primary` fills with it and `tinted` washes the button with it. The theme can override the default primary fill.
export const getButtonColors = (variant, colors, color) => {
  switch (variant) {
    case 'glass':
    case 'secondary': return { background: colors.backgroundColor3, text: colors.textColor, filled: false };
    case 'ghost': return { background: 'transparent', text: colors.accentTextColor, filled: false };
    case 'danger': return { background: colors.dangerFill, text: colors.onDanger, filled: true };
    case 'dangerSoft': return { background: colors.dangerSoft, text: colors.dangerColor, filled: false };
    case 'tinted': {
      const tint = color || colors.accentColor;
      return {
        background: colorWithAlpha(tint, TINT_FILL_ALPHA, colors.backgroundColor2),
        border: colorWithAlpha(tint, TINT_BORDER_ALPHA, colors.borderColor),
        text: colors.textColor,
        icon: tint,
        filled: false,
      };
    }
    default: return color
      ? { background: color, text: getReadableTextColor(color), filled: true }
      : { background: colors.buttonColor ?? colors.accentColor, text: colors.textOnButton ?? colors.textOnAccent, filled: true };
  }
};

export function ButtonGlassBackground({ borderRadius, themeColors, solidColor, interactive }) {
  const AppGlass = require('./AppGlass').default;
  return <AppGlass variant="control" borderRadius={borderRadius} themeColors={themeColors} solidColor={solidColor}
    interactive={interactive} pointerEvents={interactive ? 'auto' : 'none'} style={styles.glassBackground}
    accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

// `shortcut` names the keys that do the same; on the web a hover shows them, with `tooltip` before them when given.
export default function AppButton({
  label, onPress, themeColors, variant = 'primary', color, size = 'md', icon: Icon, iconPosition = 'start', disabled = false,
  loading = false, fullWidth = false, accessibilityLabel, haptic, tooltip, shortcut, style, testID, ...rest
}) {
  const metrics = BUTTON_SIZES[size] || BUTTON_SIZES.md;
  const hoverTip = useHoverTip({ label: tooltip, shortcut, themeColors, disabled: disabled || loading });
  const colors = getButtonColors(variant, themeColors, color);
  const hasGlass = Platform.OS === 'ios' && variant === 'glass';
  const icon = Icon && <Icon size={metrics.iconSize} color={colors.icon || colors.text} weight="bold" style={styles.icon} />;
  const press = () => {
    if (haptic) triggerHaptic(haptic);
    onPress?.();
  };

  return (
    <Pressable
      {...rest}
      {...hoverTip.hoverProps}
      {...(shortcut && { 'aria-keyshortcuts': toAriaKeyShortcuts(shortcut) })}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={{ disabled: disabled || loading, busy: loading }} aria-disabled={disabled || loading} aria-busy={loading}
      disabled={disabled || loading}
      onPress={press}
      testID={testID}
      style={({ hovered, pressed }) => [
        styles.button,
        { minHeight: metrics.minHeight, paddingHorizontal: metrics.paddingHorizontal, backgroundColor: hasGlass ? 'transparent' : colors.background },
        (themeColors.buttonRadius ?? themeColors.radius) != null && { borderRadius: themeColors.buttonRadius ?? themeColors.radius },
        hasGlass && { borderRadius: RADIUS.pill },
        colors.border && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
        fullWidth ? styles.fullWidth : styles.inline,
        WEB_TRANSITION,
        !loading && (hasGlass
          ? pressed && !disabled && styles.glassPressed
          : getInteractionStyle({ hovered, pressed, disabled, filled: colors.filled, hoverColor: themeColors.hoverColor })),
        style,
      ]}
    >
      {hasGlass && <ButtonGlassBackground borderRadius={RADIUS.pill} themeColors={themeColors}
        solidColor={colors.background} interactive={!disabled && !loading} />}
      <View pointerEvents={hasGlass ? 'none' : undefined}
        style={[styles.content, hasGlass && disabled && { opacity: DISABLED_OPACITY }, loading && styles.hidden]}>
        {iconPosition !== 'end' && icon}
        <Text style={[styles.label, metrics.text, { color: colors.text }]}>{label}</Text>
        {iconPosition === 'end' && icon}
      </View>
      {loading && (
        <View pointerEvents="none" style={styles.loader}>
          <MorphingLoader size={LOADER_SIZE} color={colors.text} />
        </View>
      )}
      {hoverTip.tip}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: RADIUS.button,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'ios' && { borderCurve: 'continuous' }),
  },
  glassBackground: { ...StyleSheet.absoluteFill },
  glassPressed: { transform: [{ scale: 0.97 }] },
  inline: { alignSelf: 'flex-start' },
  fullWidth: { alignSelf: 'stretch' },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.sm },
  hidden: { opacity: 0 },
  icon: { flexShrink: 0 },
  label: { flexShrink: 1, textAlign: 'center' },
  loader: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
